import type { Assistant, AssistantPanelStanding, EditedBrainWorkspaces } from "@wendoo/assistant-panel";
import {
  AssistantGlyph,
  brainKeyOf,
  isPanelOpen,
  isPanelOpenByDefault,
  panelAtBrainChange,
  panelAtEditorOpening,
  panelSetByPerson,
} from "@wendoo/assistant-panel";
import type { BrainDef } from "@wendoo/core/app";
import { useDocsSidebar } from "@wendoo/docs";
import { BrainEditorDialog, type BrainEditorDialogProps, BrainEditorProvider } from "@wendoo/ui";
import { PanelRight, X } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ArchetypeScore, ScoreSnapshot } from "@/brain/score";
import type { Archetype } from "./brain/actor";
import { ARCHETYPES } from "./brain/archetypes";
import type { BrainLoadFailure } from "./brain/brain-load-failure";
import { buildBrainEditorConfig } from "./brain/editor/config";
import { AssistantSidePanel } from "./components/AssistantSidePanel";
import { ProjectHeader } from "./components/ProjectHeader";
import { Sidebar } from "./components/Sidebar";
import { WendooLogotype } from "./components/WendooLogo";
import { useEcosimEnvironment } from "./contexts/ecosim-environment";
import type { Playground, SceneBrainState } from "./game/scenes/Playground";
import type { ProjectActions } from "./hooks/use-project-actions";
import { PhaserGame } from "./PhaserGame";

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
  brainKey,
  panelStanding,
  onPanelStandingChange,
  workspaces,
  assistant,
  children,
}: {
  archetype: Archetype | null;
  /** Names the brain the editor is opening on, absent while it opens on none. */
  brainKey: string | undefined;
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
  const isAssistantOpen = isPanelOpen(panelStanding, brainKey);
  const { opensByPerson: assistantOpensByPerson, opensByTouch: assistantOpensByTouch } = panelStanding;
  const isAssistantOpenByDefault = isPanelOpenByDefault(panelStanding, brainKey);
  const setAssistantOpen = useCallback(
    (isOpen: boolean, isByTouch: boolean) =>
      onPanelStandingChange((standing) => panelSetByPerson(standing, brainKey, isOpen, isByTouch)),
    [brainKey, onPanelStandingChange]
  );
  useEffect(() => {
    void brainKey;
    onPanelStandingChange(panelAtBrainChange);
  }, [brainKey, onPanelStandingChange]);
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
        isOpenByDefault: isAssistantOpenByDefault,
        setOpen: setAssistantOpen,
        label: entityName,
        icon: <AssistantGlyph />,
        content: (
          <AssistantSidePanel
            fallbackName={entityName}
            workspaces={workspaces}
            assistant={assistant}
            opensByPerson={assistantOpensByPerson}
            opensByTouch={assistantOpensByTouch}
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
    isAssistantOpenByDefault,
    setAssistantOpen,
    assistantOpensByPerson,
    assistantOpensByTouch,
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

interface ProjectViewProps {
  assistant: Assistant;
  /** The workspaces a turn's tool calls run against. */
  assistantWorkspaces: EditedBrainWorkspaces;
  projectActions: ProjectActions;
  /** Where the assistant's panel stands, held above this view so that it outlasts it. */
  panelStanding: AssistantPanelStanding;
  onPanelStandingChange: Dispatch<SetStateAction<AssistantPanelStanding>>;
  /** Set to the element that takes the keyboard when the app comes to this view. */
  arrivalRef: RefObject<HTMLElement | null>;
}

/**
 * The open project: its simulation, dashboard and brain editor. It is mounted
 * once a project has loaded, and stays while another takes its place.
 */
export function ProjectView({
  assistant,
  assistantWorkspaces,
  projectActions,
  panelStanding,
  onPanelStandingChange,
  arrivalRef,
}: ProjectViewProps) {
  const store = useEcosimEnvironment();
  const [isBrainEditorOpen, setIsBrainEditorOpen] = useState(false);
  const [editingArchetype, setEditingArchetype] = useState<Archetype | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [timeSpeed, setTimeSpeed] = useState(() => store.getUiPreferences().timeScale);
  const [debugEnabled, setDebugEnabled] = useState(() => store.getUiPreferences().debugEnabled);
  const [isPlaying, setIsPlaying] = useState(true);
  const [scene, setScene] = useState<Playground | null>(null);
  const [brainsLoaded, setBrainsLoaded] = useState(false);
  const [brainLoadFailure, setBrainLoadFailure] = useState<BrainLoadFailure | undefined>();
  const [snapshot, setSnapshot] = useState<ScoreSnapshot | null>(null);
  const prevSnapshotRef = useRef<ScoreSnapshot | null>(null);

  const project = useSyncExternalStore(
    useCallback((listener: () => void) => store.projectManager.onActiveProjectChange(listener), [store]),
    () => store.activeProjectManifest
  );

  /** Closes the brain editor of a project that goes, and ends the count of the person's opens of the panel. */
  const leaveProject = useCallback(() => {
    setIsBrainEditorOpen(false);
    setEditingArchetype(null);
    onPanelStandingChange(panelAtBrainChange);
  }, [onPanelStandingChange]);

  useEffect(() => {
    // An open editor holds a working copy of the outgoing project's brain,
    // which submitting would write into the next project.
    const unsubUnloading = store.onProjectUnloading(leaveProject);
    const unsubLoaded = store.onProjectLoaded(() => {
      const prefs = store.getUiPreferences();
      setTimeSpeed(prefs.timeScale);
      setDebugEnabled(prefs.debugEnabled);
    });
    return () => {
      unsubUnloading();
      unsubLoaded();
    };
  }, [leaveProject, store]);

  useEffect(() => {
    if (!scene) return;
    const isDebug = scene.matter.world.drawDebug;
    if (debugEnabled !== isDebug) {
      scene.toggleDebugMode();
    }
  }, [scene, debugEnabled]);

  useEffect(() => {
    scene?.setTimeSpeed(timeSpeed);
  }, [scene, timeSpeed]);

  useEffect(() => {
    scene?.setPaused(!isPlaying);
  }, [scene, isPlaying]);

  useEffect(() => {
    scene?.setBrainEditorOpen(isBrainEditorOpen);
  }, [scene, isBrainEditorOpen]);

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
      onPanelStandingChange((standing) => panelAtEditorOpening(standing, isProviderInUse));
      setIsBrainEditorOpen(true);
    },
    [assistant, onPanelStandingChange, store]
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
      void store.saveBrainForArchetype(archetype, brainDef).then(() => store.track("brain.submit", { archetype }));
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
    <div className="h-screen flex bg-background overflow-hidden">
      <h1 className="sr-only">Wendoo Simulation</h1>
      {/* Game Canvas -- flex-1 gives the canvas the available space to fit */}
      <main
        ref={arrivalRef}
        tabIndex={-1}
        className="flex-1 min-w-0 relative bg-canvas outline-none"
        aria-label="Game canvas"
      >
        <PhaserGame store={store} onSceneBrainState={handleSceneBrainState} />
        <ProjectHeader projectName={project?.name ?? ""} actions={projectActions} assistant={assistant} />
        <button
          type="button"
          className="absolute top-3 right-3 z-40 md:hidden flex items-center justify-center w-10 h-10 pointer-coarse:w-12 pointer-coarse:h-12 rounded-lg bg-background/80 backdrop-blur border border-border shadow-md"
          onClick={() => setIsSidebarOpen((o) => !o)}
          title="Dashboard"
          aria-label="Toggle dashboard"
          aria-expanded={isSidebarOpen}
        >
          {isSidebarOpen ? <X className="w-5 h-5" /> : <PanelRight className="w-5 h-5" />}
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
        brainKey={project && brainDefForEditing && brainKeyOf(project.id, brainDefForEditing.id())}
        panelStanding={panelStanding}
        onPanelStandingChange={onPanelStandingChange}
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
    </div>
  );
}
