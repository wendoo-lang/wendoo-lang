import type { ProjectManifest } from "@wendoo/app-host";
import { AppHostError, DEFAULT_PROJECT_COLLECTION_ID } from "@wendoo/app-host";
import type { Assistant, EditedBrainWorkspaces } from "@wendoo/assistant-panel";
import { createAssistant, createEditedBrainWorkspaces, createPersonActivity } from "@wendoo/assistant-panel";
import type { BrainDef } from "@wendoo/core/app";
import type { ITileCatalog } from "@wendoo/core/brain";
import { DocsSidebar, DocsSidebarProvider, useDocsSidebar } from "@wendoo/docs";
import {
  BrainEditorDialog,
  type BrainEditorDialogProps,
  BrainEditorProvider,
  downloadTextFile,
  ProjectPickerDialog,
  type ProjectPickerItem,
  pickFile,
  Toaster,
} from "@wendoo/ui";
import { Menu, X } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { ArchetypeScore, ScoreSnapshot } from "@/brain/score";
import type { Archetype } from "./brain/actor";
import { ARCHETYPES } from "./brain/archetypes";
import type { BrainLoadFailure } from "./brain/brain-load-failure";
import { buildBrainEditorConfig } from "./brain/editor/config";
import { dataTypeIconMap, dataTypeNameMap } from "./brain/editor/data-type-icons";
import { createVfsAwareVisualProvider } from "./brain/editor/visual-provider";
import { AssistantSidePanel } from "./components/AssistantSidePanel";
import { NewProjectDialog } from "./components/NewProjectDialog";
import { ProjectHeader } from "./components/ProjectHeader";
import { Sidebar } from "./components/Sidebar";
import { WendooLogotype } from "./components/WendooLogo";
import { useEcosimEnvironment } from "./contexts/ecosim-environment";
import { appTileDocContent, createDocsRegistry } from "./docs/docs-registry";
import type { Playground, SceneBrainState } from "./game/scenes/Playground";
import { useProjectList } from "./hooks/use-project-list";
import { PhaserGame } from "./PhaserGame";
import type { AssistantPanelStanding } from "./services/assistant-panel-standing";
import {
  initialPanelStanding,
  isPanelOpen,
  panelAtBrainChange,
  panelAtEditorOpening,
  panelToggledByPerson,
} from "./services/assistant-panel-standing";
import { createAssistantProviderStorage } from "./services/assistant-provider-persistence";
import { assistantProviders } from "./services/assistant-providers";
import { ecosimEmbeddedExtensions } from "./services/ecosim-embedded-extensions";
import {
  addEcosimLibrary,
  buildEcosimLibraryShelf,
  ecosimFeaturedNamespaces,
} from "./services/ecosim-extension-browser";
import { ecosimTargetFacts } from "./services/ecosim-target-facts";
import { isFolderHostMode } from "./services/folder-host-mode";
import { watchForLeaving } from "./services/identity";
import { ecosimLibraryOfferToasts } from "./services/library-offer-toasts";
import { pageIdentity } from "./services/page-identity";

/** Compare two snapshots by display-relevant fields to skip no-op re-renders. */
function statsEqual(
  a: ScoreSnapshot[keyof ScoreSnapshot & string],
  b: ScoreSnapshot[keyof ScoreSnapshot & string]
): boolean {
  if (typeof a === "number") return a === b;
  const sa = a as ArchetypeScore;
  const sb = b as ArchetypeScore;
  return (
    sa.aliveCount === sb.aliveCount &&
    sa.deaths === sb.deaths &&
    Math.round(sa.avgLifespan * 10) === Math.round(sb.avgLifespan * 10) &&
    Math.round(sa.totalEnergy) === Math.round(sb.totalEnergy) &&
    Math.round(sa.longestLife) === Math.round(sb.longestLife)
  );
}

function snapshotEqual(a: ScoreSnapshot, b: ScoreSnapshot): boolean {
  return (
    a.ecosystemScore === b.ecosystemScore &&
    Math.round(a.elapsed) === Math.round(b.elapsed) &&
    statsEqual(a.carnivore, b.carnivore) &&
    statsEqual(a.herbivore, b.herbivore) &&
    statsEqual(a.plant, b.plant)
  );
}

/** `projects` as the project picker shows them. */
function pickerItemsOf(projects: readonly ProjectManifest[] | undefined): ProjectPickerItem[] {
  return (projects ?? []).map(({ id, name, updatedAt }) => ({ id, title: name, updatedAt }));
}

/** Name to present the entity by while the editor stands no working copy of it. */
function archetypeBrainName(archetype: Archetype | null): string {
  return archetype ? ARCHETYPES[archetype].brainName : "Brain";
}

/**
 * Wrapper that injects docs integration from the docs context, and the
 * assistant's conversation surface, into the brain editor config.
 */
function DocsBrainEditorProvider({
  archetype,
  brainId,
  panelStanding,
  onPanelStandingChange,
  workspaces,
  assistant,
  children,
}: {
  archetype: Archetype | null;
  /** Document id of the brain the editor is opening on, absent while it opens on none. */
  brainId: string | undefined;
  /** Where the assistant's panel stands. */
  panelStanding: AssistantPanelStanding;
  onPanelStandingChange: Dispatch<SetStateAction<AssistantPanelStanding>>;
  workspaces: EditedBrainWorkspaces;
  assistant: Assistant;
  children: React.ReactNode;
}) {
  const {
    openDocsForTile,
    isOpen: isDocsOpen,
    toggle: toggleDocs,
    close: closeDocs,
    reportEditorMode,
  } = useDocsSidebar();
  const store = useEcosimEnvironment();
  const isAssistantOpen = isPanelOpen(panelStanding, brainId);
  const assistantOpensByPerson = panelStanding.opensByPerson;
  const toggleAssistant = useCallback(
    () => onPanelStandingChange((standing) => panelToggledByPerson(standing, brainId)),
    [brainId, onPanelStandingChange]
  );
  useEffect(() => {
    void brainId;
    onPanelStandingChange(panelAtBrainChange);
  }, [brainId, onPanelStandingChange]);
  // Each new count is one open the person made.
  useEffect(() => {
    if (assistantOpensByPerson !== undefined) store.track("assistant.open");
  }, [assistantOpensByPerson, store]);
  const vfsRevision = useSyncExternalStore(store.subscribeToVfsRevision, store.getVfsRevisionSnapshot);
  // Rebuild the config (and thus the isBrokenTile predicate identity) after each
  // workspace compile so broken-tile badges appear/disappear as tiles change
  // their compile status while the editor is open.
  const compileDiagnostics = useSyncExternalStore(
    store.subscribeToCompileDiagnostics,
    store.getCompileDiagnosticsSnapshot
  );
  const entityName = archetypeBrainName(archetype);
  const config = useMemo(() => {
    // A VFS revision bump re-creates the config so tiles re-resolve their
    // asset URLs against the new generation.
    void vfsRevision;
    void compileDiagnostics;
    return buildBrainEditorConfig({
      store,
      archetype: archetype ?? undefined,
      onTileDocs: openDocsForTile,
      docsIntegration: { isOpen: isDocsOpen, toggle: toggleDocs, close: closeDocs, reportMode: reportEditorMode },
      sidePanel: {
        isOpen: isAssistantOpen,
        toggle: toggleAssistant,
        label: entityName,
        content: (
          <AssistantSidePanel
            fallbackName={entityName}
            workspaces={workspaces}
            assistant={assistant}
            opensByPerson={assistantOpensByPerson}
          />
        ),
      },
      isBrokenTile: (tile) => store.host.getTileCompileDiagnostics(tile.action.key) !== undefined,
    });
  }, [
    store,
    archetype,
    entityName,
    workspaces,
    assistant,
    vfsRevision,
    compileDiagnostics,
    openDocsForTile,
    isDocsOpen,
    toggleDocs,
    closeDocs,
    reportEditorMode,
    isAssistantOpen,
    toggleAssistant,
    assistantOpensByPerson,
  ]);
  return <BrainEditorProvider config={config}>{children}</BrainEditorProvider>;
}

/**
 * The brain editor as this app stands it. Closing it -- by saving, by
 * discarding, or by the app closing it itself -- ends whatever the assistant is
 * still doing.
 */
function ClosingBrainEditor({
  assistant,
  isOpen,
  onOpenChange,
  srcBrainDef,
  onSubmit,
}: BrainEditorDialogProps & { assistant: Assistant }) {
  useEffect(() => {
    if (!isOpen) return;
    return () => assistant.stopAll();
  }, [isOpen, assistant]);
  return (
    <BrainEditorDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      srcBrainDef={srcBrainDef}
      onSubmit={(newBrainDef) => {
        assistant.stopAll();
        onSubmit(newBrainDef);
      }}
    />
  );
}

function App() {
  const store = useEcosimEnvironment();
  const { assistant, assistantWorkspaces } = useMemo(() => {
    const target = ecosimTargetFacts(appTileDocContent);
    const activity = createPersonActivity();
    const workspaces = createEditedBrainWorkspaces({
      environment: store.env,
      tileDocs: target.tileDocs(),
      activity,
      featuring: () => ({
        featured: ecosimFeaturedNamespaces,
        ...(store.activeProjectManifest ? { hostNamespace: store.activeProjectManifest.id } : {}),
      }),
      libraryShelf: () => buildEcosimLibraryShelf(store.activeProjectManifest?.extensions, ecosimEmbeddedExtensions),
      installLibrary: (coordinate) =>
        addEcosimLibrary(
          store.host,
          store.activeProjectManifest?.extensions,
          ecosimEmbeddedExtensions,
          coordinate,
          ecosimLibraryOfferToasts
        ),
    });
    return {
      assistantWorkspaces: workspaces,
      assistant: createAssistant({
        providers: assistantProviders(isFolderHostMode(), pageIdentity),
        storage: createAssistantProviderStorage(isFolderHostMode() ? undefined : pageIdentity?.current),
        manifest: target.manifest(),
        workspace: workspaces.workspaceFor,
        activity,
        telemetry: store.env.telemetry,
      }),
    };
  }, [store]);
  useEffect(
    () => pageIdentity && watchForLeaving(pageIdentity.current, () => assistant.forgetConversations()),
    [assistant]
  );
  const [isBrainEditorOpen, setIsBrainEditorOpen] = useState(false);
  const [editingArchetype, setEditingArchetype] = useState<Archetype | null>(null);
  const [panelStanding, setPanelStanding] = useState(initialPanelStanding);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [timeSpeed, setTimeSpeed] = useState(() => store.getUiPreferences().timeScale);
  const [debugEnabled, setDebugEnabled] = useState(() => store.getUiPreferences().debugEnabled);
  const [isPlaying, setIsPlaying] = useState(true);
  const [scene, setScene] = useState<Playground | null>(null);
  const [brainsLoaded, setBrainsLoaded] = useState(false);
  const [brainLoadFailure, setBrainLoadFailure] = useState<BrainLoadFailure | undefined>();
  const [snapshot, setSnapshot] = useState<ScoreSnapshot | null>(null);
  const prevSnapshotRef = useRef<ScoreSnapshot | null>(null);

  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isNewProjectOpen, setIsNewProjectOpen] = useState(false);
  const activeProject = useSyncExternalStore(
    useCallback((listener: () => void) => store.projectManager.onActiveProjectChange(listener), [store]),
    () => store.activeProjectManifest
  );
  const projects = useProjectList(activeProject?.projectCollectionId, isPickerOpen || isNewProjectOpen);
  const isInOwnProjects =
    activeProject !== undefined && activeProject.projectCollectionId !== DEFAULT_PROJECT_COLLECTION_ID;
  const sharedProjects = useProjectList(isInOwnProjects ? DEFAULT_PROJECT_COLLECTION_ID : undefined, isPickerOpen);
  const isOpeningProjectRef = useRef(false);

  /** Closes the brain editor and drops the archetype it was editing. */
  const closeBrainEditor = useCallback(() => {
    setIsBrainEditorOpen(false);
    setEditingArchetype(null);
  }, []);

  useEffect(() => {
    // An open editor holds a working copy of the outgoing project's brain,
    // which submitting would write into the next project.
    const unsubUnloading = store.onProjectUnloading(closeBrainEditor);
    const unsubLoaded = store.onProjectLoaded((reason) => {
      const prefs = store.getUiPreferences();
      setTimeSpeed(prefs.timeScale);
      setDebugEnabled(prefs.debugEnabled);
      if (reason === "deleted") {
        toast.info("Your project was deleted in another tab", {
          description: `Now open: ${store.activeProjectManifest?.name}`,
        });
      } else if (reason === "signed-out") {
        toast.info("You are signed out", { description: `Now open: ${store.activeProjectManifest?.name}` });
      }
    });
    const unsubIdentityProjects = store.onIdentityProjectsOutcome((outcome) => {
      const name = store.activeProjectManifest?.name;
      if (outcome === "moved") {
        toast.success('This project is now in "Your projects"', { description: name });
      } else if (outcome === "opened") {
        toast.info("Your projects are open", { description: `Now open: ${name}` });
      } else if (outcome === "not-moved") {
        toast.error('This project could not be saved, so it is not in "Your projects" yet', {
          description: `${name} is still open. Your own projects open when you reload the page.`,
        });
      } else {
        toast.error("This project could not be saved, so it is still open", {
          description: `Reloading the page closes ${name}, without the changes that were not saved.`,
        });
      }
    });
    const unsubPersistenceError = store.projectManager.onProjectPersistenceError(() => {
      toast.error("Autosave failed");
    });
    return () => {
      unsubUnloading();
      unsubLoaded();
      unsubIdentityProjects();
      unsubPersistenceError();
    };
  }, [closeBrainEditor, store]);

  useEffect(() => store.setBrainEditorOpen(isBrainEditorOpen), [store, isBrainEditorOpen]);

  useEffect(() => {
    if (!scene) return;
    const isDebug = scene.matter.world.drawDebug;
    if (debugEnabled !== isDebug) {
      scene.toggleDebugMode();
    }
  }, [scene, debugEnabled]);

  const pickerItems = useMemo(() => pickerItemsOf(projects), [projects]);
  const sharedPickerItems = useMemo(() => pickerItemsOf(sharedProjects), [sharedProjects]);

  const openPickedProject = useCallback(
    (open: () => Promise<void>) => {
      if (isOpeningProjectRef.current) return;
      isOpeningProjectRef.current = true;
      open().then(
        () => {
          isOpeningProjectRef.current = false;
          store.track("project.select");
        },
        (error: unknown) => {
          isOpeningProjectRef.current = false;
          if (error instanceof AppHostError && error.code === "PROJECT_ALREADY_OPEN_IN_ANOTHER_TAB") {
            toast.error("This project is already open in another tab");
          } else {
            toast.error("Failed to open project");
          }
        }
      );
    },
    [store]
  );

  const handleCopySharedProject = (id: string) => {
    const shared = sharedProjects?.find((project) => project.id === id);
    if (shared) openPickedProject(() => store.openCopyOfProject(id, shared.name));
  };

  const handleDeleteProject = useCallback(
    (id: string) => {
      store.projectManager.delete(id).then(
        () => {
          store.track("project.delete");
        },
        () => {
          toast.error("Failed to delete project");
        }
      );
    },
    [store]
  );

  const handleNewProject = useCallback(() => {
    setIsPickerOpen(false);
    setIsNewProjectOpen(true);
  }, []);

  const handleNewProjectConfirm = useCallback(
    (name: string) => {
      store.createProject(name).then(
        () => {
          store.track("project.new");
        },
        () => {
          toast.error("Failed to create project");
        }
      );
    },
    [store]
  );

  const handleExportProject = useCallback(() => {
    void (async () => {
      try {
        const unstable = await store.host.collectUnstableProjectDependencies();
        if (unstable.length > 0) {
          const detail = unstable.map((dependency) => `${dependency.coordinate} (${dependency.code})`).join(", ");
          const proceed = window.confirm(
            `This project depends on libraries that are not stable for consumers: ${detail}. ` +
              "The exported project may not work, or may not keep working, for anyone else. Export anyway?"
          );
          if (!proceed) {
            return;
          }
        }
        const json = await store.exportProject();
        const safeName =
          (store.activeProjectManifest?.name ?? "project")
            .replace(/[^a-zA-Z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .toLowerCase() || "project";
        downloadTextFile(json, `${safeName}.wendoo`);
        store.track("project.export");
      } catch {
        toast.error("Failed to export project");
      }
    })();
  }, [store]);

  const handleImportProject = useCallback(() => {
    pickFile(".wendoo,.json").then(
      (file) => {
        if (!file) return;
        store.importProject(file).then(
          async (result) => {
            if (!result.success || !result.projectId) {
              const errorMsg = result.diagnostics.find((d) => d.severity === "error")?.message ?? "Import failed";
              toast.error(errorMsg);
              return;
            }

            try {
              await store.switchProject(result.projectId);
            } catch (err) {
              const msg = err instanceof Error ? err.message : "Failed to open imported project";
              toast.error(msg);
              return;
            }
            store.track("project.import");

            const warnings = result.diagnostics.filter((d) => d.severity === "warning");
            if (warnings.length > 0) {
              toast.warning(`Imported with ${warnings.length} warning(s)`, {
                description: warnings.map((w) => w.message).join("\n"),
              });
            } else {
              toast.success("Project imported successfully");
            }
          },
          () => {
            toast.error("Failed to import project");
          }
        );
      },
      () => {
        toast.error("Failed to open file picker");
      }
    );
  }, [store]);

  const docRevision = useSyncExternalStore(store.subscribeToDocRevision, store.getDocRevisionSnapshot);
  const vfsRevision = useSyncExternalStore(store.subscribeToVfsRevision, store.getVfsRevisionSnapshot);
  const docsResolveTileVisual = useMemo(() => {
    // A VFS revision bump re-creates the resolver so docs tiles re-resolve
    // their asset URLs against the new generation.
    void vfsRevision;
    return createVfsAwareVisualProvider((url) => store.resolveVfsAssetUrl(url));
  }, [store, vfsRevision]);
  const docsRegistry = useMemo(() => {
    void docRevision;
    return createDocsRegistry(store.userTileDocEntries);
  }, [docRevision, store]);
  const docsLibraries = useMemo(() => {
    void docRevision;
    return store.host.installedLibraries;
  }, [docRevision, store]);
  const docsTileCatalog = useMemo<ITileCatalog>(() => {
    return {
      get: (tileId: string) => {
        for (const catalog of store.env.tileCatalogs()) {
          const def = catalog.get(tileId);
          if (def) return def;
        }
        return undefined;
      },
    } as ITileCatalog;
  }, [store]);

  useEffect(() => {
    scene?.setTimeSpeed(timeSpeed);
  }, [scene, timeSpeed]);

  useEffect(() => {
    scene?.setPaused(!isPlaying);
  }, [scene, isPlaying]);

  // Restore persisted population counts when the scene becomes available, and
  // re-push them whenever a different project is loaded.
  useEffect(() => {
    if (!scene) return;
    const pushCountsToScene = () => {
      const counts = store.getDesiredCounts();
      for (const [arch, count] of Object.entries(counts)) {
        scene.setDesiredCount(arch as Archetype, count);
      }
    };
    pushCountsToScene();
    return store.onDesiredCountsReloaded(pushCountsToScene);
  }, [scene, store]);

  // Poll the engine for score data. The snapshot is a fresh object each call,
  // so compare rounded display values to avoid re-renders when nothing the
  // user can see has changed.
  useEffect(() => {
    if (!scene) return;
    const id = setInterval(() => {
      const next = scene.getScoreSnapshot();
      const prev = prevSnapshotRef.current;
      if (prev && snapshotEqual(prev, next)) return;
      prevSnapshotRef.current = next;
      setSnapshot(next);
    }, 250);
    return () => clearInterval(id);
  }, [scene]);

  const handleTogglePlay = useCallback(
    (playing: boolean) => {
      setIsPlaying(playing);
      store.track(playing ? "sim.play" : "sim.pause");
    },
    [store]
  );

  const handleTimeSpeedChange = useCallback(
    (speed: number) => {
      setTimeSpeed(speed);
      store.updateUiPreferences({ timeScale: speed });
    },
    [store]
  );

  const handleEditBrain = useCallback(
    (archetype: Archetype) => {
      store.track("brain.edit", { archetype });
      setEditingArchetype(archetype);
      const isProviderInUse = assistant.providers.getState().inUse !== undefined;
      setPanelStanding((standing) => panelAtEditorOpening(standing, isProviderInUse));
      setIsBrainEditorOpen(true);
    },
    [assistant, store]
  );

  const handleDesiredCountChange = useCallback(
    (archetype: Archetype, count: number) => {
      scene?.setDesiredCount(archetype, count);
      store.setDesiredCount(archetype, count);
    },
    [scene, store]
  );

  const handleToggleDebug = useCallback(() => {
    const next = !debugEnabled;
    setDebugEnabled(next);
    store.updateUiPreferences({ debugEnabled: next });
    scene?.toggleDebugMode();
    store.track("debug.toggle", { enabled: next });
  }, [debugEnabled, scene, store]);

  const brainDefForEditing: BrainDef | undefined = editingArchetype ? scene?.getBrainDef(editingArchetype) : undefined;

  const handleBrainSubmit = (brainDef: BrainDef) => {
    if (editingArchetype) {
      const archetype = editingArchetype;
      scene?.updateBrainDef(archetype, brainDef);
      void store.saveEditedBrain(archetype, brainDef).then(() => store.track("brain.submit", { archetype }));
    }
    setEditingArchetype(null);
    setIsBrainEditorOpen(false);
  };

  const handleSceneBrainState = useCallback((state: SceneBrainState) => {
    setScene(state.scene);
    setBrainsLoaded(state.brainsLoaded);
    setBrainLoadFailure(state.brainLoadFailure);
  }, []);

  return (
    <DocsSidebarProvider
      registry={docsRegistry}
      tileCatalog={docsTileCatalog}
      brainServices={store.env.brainServices}
      libraries={docsLibraries}
      dataTypeNames={dataTypeNameMap}
      dataTypeIcons={dataTypeIconMap}
      showDocsPageLinks={store.chrome.showDocsPageLinks}
      printTransport={store.printTransport}
      resolveTileVisual={docsResolveTileVisual}
    >
      <div className="h-screen flex bg-background overflow-hidden">
        <h1 className="sr-only">Wendoo Simulation</h1>
        {/* Game Canvas -- flex-1 lets the Phaser Scale.FIT fill available space */}
        <main className="flex-1 min-w-0 relative bg-canvas" aria-label="Game canvas">
          <PhaserGame store={store} onSceneBrainState={handleSceneBrainState} />
          <ProjectHeader
            projectName={activeProject?.name ?? ""}
            onBrowseProjects={() => setIsPickerOpen(true)}
            onNewProject={handleNewProject}
            onExportProject={handleExportProject}
            onImportProject={handleImportProject}
          />
          <button
            type="button"
            className="absolute top-3 right-3 z-40 md:hidden flex items-center justify-center w-10 h-10 rounded-lg bg-background/80 backdrop-blur border border-border shadow-md"
            onClick={() => setIsSidebarOpen((o) => !o)}
            aria-label={isSidebarOpen ? "Close sidebar" : "Open sidebar"}
          >
            {isSidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <WendooLogotype className="pointer-events-none absolute bottom-3 left-3 z-30 h-7 w-auto text-foreground/30" />
        </main>

        {/* Backdrop -- mobile only */}
        {isSidebarOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/50 md:hidden"
            onClick={() => setIsSidebarOpen(false)}
            aria-hidden="true"
          />
        )}

        <Sidebar
          assistant={assistant}
          snapshot={snapshot}
          timeSpeed={timeSpeed}
          onTimeSpeedChange={handleTimeSpeedChange}
          isPlaying={isPlaying}
          onTogglePlay={handleTogglePlay}
          onEditBrain={handleEditBrain}
          isBrainEditorOpen={isBrainEditorOpen}
          brainsReady={scene !== null && brainsLoaded}
          brainLoadFailure={brainLoadFailure}
          onDesiredCountChange={handleDesiredCountChange}
          onToggleDebug={handleToggleDebug}
          debugEnabled={debugEnabled}
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
        />

        {/* Brain Editor Dialog (rendered at root for proper overlay) */}
        <DocsBrainEditorProvider
          archetype={editingArchetype}
          brainId={brainDefForEditing?.id()}
          panelStanding={panelStanding}
          onPanelStandingChange={setPanelStanding}
          workspaces={assistantWorkspaces}
          assistant={assistant}
        >
          <ClosingBrainEditor
            assistant={assistant}
            isOpen={isBrainEditorOpen}
            onOpenChange={(open) => {
              setIsBrainEditorOpen(open);
              if (!open) {
                setEditingArchetype(null);
              }
            }}
            srcBrainDef={brainDefForEditing}
            onSubmit={handleBrainSubmit}
          />
        </DocsBrainEditorProvider>

        <ProjectPickerDialog
          open={isPickerOpen}
          onOpenChange={setIsPickerOpen}
          emptyStateMessage={projects === undefined ? "Loading projects..." : undefined}
          projectsTitle={isInOwnProjects ? "Your projects" : undefined}
          copySource={
            isInOwnProjects
              ? {
                  title: "On this computer",
                  note: "Opening one of these makes a copy in your projects. The original stays here.",
                  projects: sharedPickerItems,
                  onCopy: handleCopySharedProject,
                }
              : undefined
          }
          projects={pickerItems}
          activeProjectId={activeProject?.id}
          onSelect={(id) => openPickedProject(() => store.switchProject(id))}
          onDelete={handleDeleteProject}
          onCreate={handleNewProject}
        />

        <NewProjectDialog
          open={isNewProjectOpen}
          onOpenChange={setIsNewProjectOpen}
          onConfirm={handleNewProjectConfirm}
          defaultName={`Project ${(projects?.length ?? 0) + 1}`}
        />
      </div>

      {/* Docs sidebar -- fixed overlay, sibling to main layout */}
      <DocsSidebar />
      <Toaster />
    </DocsSidebarProvider>
  );
}

export default App;
