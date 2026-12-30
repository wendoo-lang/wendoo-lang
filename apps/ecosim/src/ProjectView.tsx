import type { Assistant, AssistantPanelStanding, EditedBrainWorkspaces } from "@wendoo/assistant-panel";
import {
  AssistantGlyph,
  brainKeyOf,
  isPanelOpen,
  isPanelOpenByDefault,
  panelAtBrainChange,
  panelAtBrainTurn,
  panelAtEditorOpening,
  panelSetByPerson,
} from "@wendoo/assistant-panel";
import { useDocsSidebar } from "@wendoo/docs";
import {
  type BrainEditingState,
  BrainEditorDialog,
  BrainEditorProvider,
  type EditedBrain,
  EditedBrainProvider,
  type KeptZoom,
} from "@wendoo/ui";
import { PanelRight, X } from "lucide-react";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ScoreSnapshot } from "@/brain/score";
import type { Archetype } from "./brain/actor";
import { ARCHETYPE_NAMES } from "./brain/archetypes";
import type { BrainLoadFailure } from "./brain/brain-load-failure";
import { buildBrainEditorConfig } from "./brain/editor/config";
import { AssistantSidePanel } from "./components/AssistantSidePanel";
import { ARCHETYPE_LABELS } from "./components/archetype-labels";
import { CreatureTabs } from "./components/CreatureTabs";
import { panelTabFor } from "./components/dashboard/PanelTabs";
import { ProjectHeader } from "./components/ProjectHeader";
import { Sidebar } from "./components/Sidebar";
import { WendooLogotype } from "./components/WendooLogo";
import { useEcosimEnvironment } from "./contexts/ecosim-environment";
import type { BrainEditorPlace, Playground, SceneBrainState } from "./game/scenes/Playground";
import { useAssistantNews } from "./hooks/use-assistant-news";
import { useHasRoomOverWorld } from "./hooks/use-editor-place";
import type { ProjectActions } from "./hooks/use-project-actions";
import { PhaserGame } from "./PhaserGame";

/** Whether the dashboard shows the same for both snapshots. */
function snapshotEqual(a: ScoreSnapshot, b: ScoreSnapshot): boolean {
  return (
    a.ecosystemScore === b.ecosystemScore &&
    Math.round(a.elapsed) === Math.round(b.elapsed) &&
    ARCHETYPE_NAMES.every(
      (archetype) => a[archetype].aliveCount === b[archetype].aliveCount && a[archetype].deaths === b[archetype].deaths
    )
  );
}

/** A creature's brain in the editor. */
interface EditedCreature {
  readonly archetype: Archetype;
  readonly state: BrainEditingState;
}

/** The assistant's panel as the person has it for the brain the open editor shows. */
interface AssistantPanelState {
  isOpen: boolean;
  /** Whether it is open without the person having asked. */
  isOpenByDefault: boolean;
  /** Opens or closes it for the person. */
  setOpen: (isOpen: boolean, isByTouch: boolean) => void;
  /** The panel, for the one place it stands in. */
  content: ReactNode;
}

interface AssistantPanelOptions {
  /** The creature whose brain the editor shows, or showed last. Absent until it is first opened. */
  archetype: Archetype | undefined;
  /** Names the brain the open editor shows, absent while it is closed. */
  brainKey: string | undefined;
  /** Where the assistant's panel stands. */
  panelStanding: AssistantPanelStanding;
  onPanelStandingChange: Dispatch<SetStateAction<AssistantPanelStanding>>;
  workspaces: EditedBrainWorkspaces;
  assistant: Assistant;
}

/** The assistant's panel over the open brain, to be stood in the editor or in the dashboard. */
function useAssistantPanel({
  archetype,
  brainKey,
  panelStanding,
  onPanelStandingChange,
  workspaces,
  assistant,
}: AssistantPanelOptions): AssistantPanelState {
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
  return useMemo(
    () => ({
      isOpen: isAssistantOpen,
      isOpenByDefault: isAssistantOpenByDefault,
      setOpen: setAssistantOpen,
      content: (
        <AssistantSidePanel
          creatureName={creatureNameOf(archetype)}
          workspaces={workspaces}
          assistant={assistant}
          opensByPerson={assistantOpensByPerson}
          opensByTouch={assistantOpensByTouch}
        />
      ),
    }),
    [
      archetype,
      workspaces,
      assistant,
      isAssistantOpen,
      isAssistantOpenByDefault,
      setAssistantOpen,
      assistantOpensByPerson,
      assistantOpensByTouch,
    ]
  );
}

/** What the person knows the brain of `archetype` by. */
function creatureNameOf(archetype: Archetype | undefined): string {
  return archetype ? ARCHETYPE_LABELS[archetype] : "Creature";
}

/**
 * Wrapper that injects docs integration from the docs context, and the
 * assistant's panel where the editor is to hold it, into the brain editor config.
 */
function DocsBrainEditorProvider({
  archetype,
  assistantPanel,
  children,
}: {
  /** The creature whose brain the editor shows, or showed last. Absent until it is first opened. */
  archetype: Archetype | undefined;
  /** Absent where the panel stands outside the editor. */
  assistantPanel: AssistantPanelState | undefined;
  children: ReactNode;
}) {
  const {
    openDocsForTile,
    isOpen: isDocsOpen,
    toggle: toggleDocs,
    close: closeDocs,
    reportEditorMode,
  } = useDocsSidebar();
  const store = useEcosimEnvironment();
  const vfsRevision = useSyncExternalStore(store.subscribeToVfsRevision, store.getVfsRevisionSnapshot);
  // Rebuild the config (and thus the isBrokenTile predicate identity) after each
  // workspace compile so broken-tile badges appear/disappear as tiles change
  // their compile status while the editor is open.
  const compileDiagnostics = useSyncExternalStore(
    store.subscribeToCompileDiagnostics,
    store.getCompileDiagnosticsSnapshot
  );
  const config = useMemo(() => {
    // A VFS revision bump re-creates the config so tiles re-resolve their
    // asset URLs against the new generation.
    void vfsRevision;
    void compileDiagnostics;
    return buildBrainEditorConfig({
      store,
      archetype,
      onTileDocs: openDocsForTile,
      docsIntegration: { isOpen: isDocsOpen, toggle: toggleDocs, close: closeDocs, reportMode: reportEditorMode },
      sidePanel: assistantPanel && {
        ...assistantPanel,
        label: creatureNameOf(archetype),
        icon: <AssistantGlyph />,
      },
      isBrokenTile: (tile) => store.host.getTileCompileDiagnostics(tile.action.key) !== undefined,
    });
  }, [
    store,
    archetype,
    assistantPanel,
    vfsRevision,
    compileDiagnostics,
    openDocsForTile,
    isDocsOpen,
    toggleDocs,
    closeDocs,
    reportEditorMode,
  ]);
  return <BrainEditorProvider config={config}>{children}</BrainEditorProvider>;
}

interface LiveBrainEditorProps {
  assistant: Assistant;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** What to edit. Absent until the editor is first opened. */
  edited: EditedCreature | undefined;
  /** Asked for the brain of another creature, from the tabs. */
  onShowCreature: (archetype: Archetype) => void;
  /** The world's area, for the editor to stand over the world. Null for a dialog. */
  area: HTMLElement | null;
  zoom: KeptZoom;
  onEditedBrain: (editedBrain: EditedBrain | undefined) => void;
  /** The element that takes the keyboard as the editor closes. */
  returnFocusTo: () => HTMLElement | null;
}

/**
 * The brain editor as this app stands it: over the world, which shows through it,
 * or as a dialog; a tab for each creature, and the edits going live as they are made. Closing it, by the person or by the app, ends
 * whatever the assistant is still doing and sends what waits live.
 */
function LiveBrainEditor({
  assistant,
  isOpen,
  onOpenChange,
  edited,
  onShowCreature,
  ...standing
}: LiveBrainEditorProps) {
  const store = useEcosimEnvironment();
  useSyncExternalStore(store.subscribeToBrainDiagnostics, store.getBrainDiagnosticsRevision);
  useEffect(() => {
    if (!isOpen) return;
    return () => {
      assistant.stopAll();
      store.brainEdits.close();
    };
  }, [isOpen, assistant, store]);
  const session = edited ? { editingState: edited.state } : { onChange: () => {} };
  return (
    <BrainEditorDialog
      continuous
      {...standing}
      isSeeThrough
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      hideFooter
      givenBrainName={edited && ARCHETYPE_LABELS[edited.archetype]}
      topRow={
        edited && (
          <CreatureTabs
            shown={edited.archetype}
            onShow={onShowCreature}
            problems={{
              carnivore: store.getBrainDiagnostics("carnivore"),
              herbivore: store.getBrainDiagnostics("herbivore"),
              plant: store.getBrainDiagnostics("plant"),
            }}
          />
        )
      }
      {...session}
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
  /** The ids of the assistant's turns whose end the person has seen, held above this view as well. */
  seenTurns: Set<string>;
  /** The zoom of the brain editor, held above this view as well. */
  editorZoom: KeptZoom;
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
  seenTurns,
  editorZoom,
  arrivalRef,
}: ProjectViewProps) {
  const store = useEcosimEnvironment();
  const [isBrainEditorOpen, setIsBrainEditorOpen] = useState(false);
  // Stays as the editor closes, which it does with its content standing.
  const [edited, setEdited] = useState<EditedCreature | undefined>();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  const editBrainsRef = useRef<HTMLButtonElement>(null);
  const [worldArea, setWorldArea] = useState<HTMLElement | null>(null);
  const setMain = useCallback(
    (main: HTMLElement | null) => {
      arrivalRef.current = main;
      setWorldArea(main);
    },
    [arrivalRef]
  );
  // The assistant's panel then moves between the editor and the dashboard, which is no opening of the person's.
  const hasRoomOverWorld = useHasRoomOverWorld(() => onPanelStandingChange(panelAtBrainChange));
  const editorPlace: BrainEditorPlace = !isBrainEditorOpen ? "closed" : hasRoomOverWorld ? "over-world" : "dialog";
  const isOverWorld = editorPlace === "over-world";
  const [editedBrain, setEditedBrain] = useState<EditedBrain | undefined>();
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
    onPanelStandingChange(panelAtBrainChange);
  }, [onPanelStandingChange]);

  useEffect(() => {
    // An open editor holds a brain of the outgoing project, whose edits go nowhere from here on.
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
    scene?.setBrainEditorPlace(editorPlace);
  }, [scene, editorPlace]);

  // The assistant's tool calls work on the brain the editor shows, whether or not its panel is mounted.
  useEffect(() => {
    assistantWorkspaces.setEditedBrain(editedBrain);
    return () => assistantWorkspaces.setEditedBrain(undefined);
  }, [assistantWorkspaces, editedBrain]);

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

  /** Have the editor show the brain of `archetype`. Answers its state, or undefined where there is no such brain. */
  const showCreature = useCallback(
    (archetype: Archetype): BrainEditingState | undefined => {
      const state = store.showBrain(archetype);
      if (state) setEdited({ archetype, state });
      return state;
    },
    [store]
  );

  const handleEditBrains = useCallback(() => {
    if (!showCreature(store.getLastShownBrain())) return;
    const isProviderInUse = assistant.providers.getState().inUse !== undefined;
    onPanelStandingChange((standing) => panelAtEditorOpening(standing, isProviderInUse));
    setIsBrainEditorOpen(true);
  }, [assistant, onPanelStandingChange, showCreature, store]);

  /** Names the brain the open editor shows, absent while it is closed. */
  const shownBrainKey =
    project && edited && isBrainEditorOpen ? brainKeyOf(project.id, edited.state.brainDef.id()) : undefined;

  const handleTurnToCreature = (archetype: Archetype) => {
    const state = showCreature(archetype);
    if (!state || !project || shownBrainKey === undefined) return;
    const nextBrainKey = brainKeyOf(project.id, state.brainDef.id());
    onPanelStandingChange((standing) => panelAtBrainTurn(standing, shownBrainKey, nextBrainKey));
  };

  const assistantPanel = useAssistantPanel({
    archetype: edited?.archetype,
    brainKey: shownBrainKey,
    panelStanding,
    onPanelStandingChange,
    workspaces: assistantWorkspaces,
    assistant,
  });
  const news = useAssistantNews(
    assistant,
    isBrainEditorOpen ? edited?.state.brainDef.id() : undefined,
    assistantPanel.isOpen,
    seenTurns
  );

  /** Edit Brains, or where it is out of sight with the dashboard, the button that brings that in. */
  const closedEditorFocus = useCallback(() => {
    const isInSight = editBrainsRef.current?.checkVisibility({ visibilityProperty: true });
    return isInSight ? editBrainsRef.current : sidebarToggleRef.current;
  }, []);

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
        ref={setMain}
        tabIndex={-1}
        inert={isOverWorld}
        className="flex-1 min-w-0 relative bg-canvas outline-none"
        aria-label="Game canvas"
      >
        <PhaserGame store={store} onSceneBrainState={handleSceneBrainState} />
        <ProjectHeader projectName={project?.name ?? ""} actions={projectActions} assistant={assistant} />
        <button
          ref={sidebarToggleRef}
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

      <DocsBrainEditorProvider
        archetype={edited?.archetype}
        assistantPanel={hasRoomOverWorld ? undefined : assistantPanel}
      >
        <Sidebar
          snapshot={snapshot}
          timeSpeed={timeSpeed}
          onTimeSpeedChange={handleTimeSpeedChange}
          isPlaying={isPlaying}
          onTogglePlay={handleTogglePlay}
          onEditBrains={handleEditBrains}
          editBrainsRef={editBrainsRef}
          tabs={
            isOverWorld
              ? {
                  shown: panelTabFor(panelStanding, shownBrainKey),
                  onChoose: (tab, isByTouch) => assistantPanel.setOpen(tab === "assistant", isByTouch),
                  news,
                  assistant: <EditedBrainProvider value={editedBrain}>{assistantPanel.content}</EditedBrainProvider>,
                }
              : undefined
          }
          isBrainEditorOpen={isBrainEditorOpen}
          brainsReady={scene !== null && brainsLoaded}
          brainLoadFailure={brainLoadFailure}
          onDesiredCountChange={handleDesiredCountChange}
          onToggleDebug={handleToggleDebug}
          debugEnabled={debugEnabled}
          isOpen={isSidebarOpen}
          onClose={() => {
            // The keyboard would go out of sight with the panel. The editor hands it back here as it closes.
            if (isSidebarOpen) sidebarToggleRef.current?.focus();
            setIsSidebarOpen(false);
          }}
        />

        <LiveBrainEditor
          assistant={assistant}
          isOpen={isBrainEditorOpen}
          onOpenChange={setIsBrainEditorOpen}
          edited={edited}
          onShowCreature={handleTurnToCreature}
          area={hasRoomOverWorld ? worldArea : null}
          zoom={editorZoom}
          onEditedBrain={setEditedBrain}
          returnFocusTo={closedEditorFocus}
        />
      </DocsBrainEditorProvider>
    </div>
  );
}
