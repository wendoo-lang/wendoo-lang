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
  type EditorSidePanel,
  type KeptPanelShare,
  type KeptZoom,
  keyboardIsInSidePanel,
  type SurfaceOverEditor,
} from "@wendoo/ui";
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
import { FoldedPanelButtons } from "./components/dashboard/FoldedPanelButtons";
import {
  answerAnnouncement,
  newsDot,
  newsInWords,
  PANEL_TAB_LABELS,
  panelTabFor,
  SIDE_PANEL_ID,
  WorldButton,
} from "./components/dashboard/PanelTabs";
import {
  overlayAfterRoomChange,
  overlayDims,
  overlayTakesRoom,
  PANEL_OVERLAY_WIDTH,
  type PanelOpener,
} from "./components/dashboard/panel-overlay";
import { useMovableAssistant } from "./components/MovableAssistant";
import { ProjectHeader } from "./components/ProjectHeader";
import { Sidebar } from "./components/Sidebar";
import { WendooLogotype } from "./components/WendooLogo";
import { useEcosimEnvironment } from "./contexts/ecosim-environment";
import type { Playground, SceneBrainState } from "./game/scenes/Playground";
import { useAssistantNews } from "./hooks/use-assistant-news";
import { useWindowRoom } from "./hooks/use-editor-place";
import { useKeyboardBackFromDocs, usePanelOverlay } from "./hooks/use-panel-overlay";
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
  /** The panel itself. */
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
  /** Called as the person leaves the intent box with Escape, in place of handing the keyboard to the rules. */
  onLeaveIntent: (() => boolean) | undefined;
}

/** The assistant's panel over the open brain. */
function useAssistantPanel({
  archetype,
  brainKey,
  panelStanding,
  onPanelStandingChange,
  workspaces,
  assistant,
  onLeaveIntent,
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
          onLeaveIntent={onLeaveIntent}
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
      onLeaveIntent,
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
  sidePanel,
  isPanelFolded,
  children,
}: {
  /** The creature whose brain the editor shows, or showed last. Absent until it is first opened. */
  archetype: Archetype | undefined;
  /** The assistant's panel in the editor, or its button there. Absent where the panel has its place beside the world. */
  sidePanel: EditorSidePanel | undefined;
  /** Whether the side panel is folded away, whose button for the documentation the editor's menu then stands in for. */
  isPanelFolded: boolean;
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
      docsIntegration: {
        isOpen: isDocsOpen,
        toggle: toggleDocs,
        close: closeDocs,
        isInMenu: isPanelFolded,
        reportMode: reportEditorMode,
      },
      sidePanel,
      isBrokenTile: (tile) => store.host.getTileCompileDiagnostics(tile.action.key) !== undefined,
    });
  }, [
    store,
    archetype,
    sidePanel,
    isPanelFolded,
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
  /** The world's area, which the editor stands over. */
  area: HTMLElement | null;
  zoom: KeptZoom;
  panelShare: KeptPanelShare;
  onEditedBrain: (editedBrain: EditedBrain | undefined) => void;
  /** The element that takes the keyboard as the editor closes. */
  returnFocusTo: () => HTMLElement | null;
  /** What stands at the end of the row of tabs. */
  rowEnd: ReactNode;
  /** The side panel, while it stands over the editor. */
  surfaceOver: SurfaceOverEditor | undefined;
}

/**
 * The brain editor as this app stands it: over the world, which shows through it,
 * with a tab for each creature, and the edits going live as they are made. Closing
 * it, by the person or by the app, ends whatever the assistant is still doing and
 * sends what waits live.
 */
function LiveBrainEditor({
  assistant,
  isOpen,
  onOpenChange,
  edited,
  onShowCreature,
  rowEnd,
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
          <div className="flex h-full">
            <div className="min-w-0 grow">
              <CreatureTabs
                shown={edited.archetype}
                onShow={onShowCreature}
                problems={{
                  carnivore: store.getBrainDiagnostics("carnivore"),
                  herbivore: store.getBrainDiagnostics("herbivore"),
                  plant: store.getBrainDiagnostics("plant"),
                }}
              />
            </div>
            {rowEnd}
          </div>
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
  /** The share the assistant below the rules has of the height, held above this view as well. */
  panelShare: KeptPanelShare;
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
  panelShare,
  arrivalRef,
}: ProjectViewProps) {
  const store = useEcosimEnvironment();
  const { isOpen: isDocsOpen, close: closeDocs } = useDocsSidebar();
  const [isBrainEditorOpen, setIsBrainEditorOpen] = useState(false);
  // Stays as the editor closes, which it does with its content standing.
  const [edited, setEdited] = useState<EditedCreature | undefined>();
  const panelRef = useRef<HTMLElement>(null);
  const panelOpenersRef = useRef<Partial<Record<PanelOpener, HTMLElement | null>>>({});
  const editBrainsOverWorldRef = useRef<HTMLButtonElement | null>(null);
  const editBrainsRef = useRef<HTMLButtonElement>(null);
  const [worldArea, setWorldArea] = useState<HTMLElement | null>(null);
  const setMain = useCallback(
    (main: HTMLElement | null) => {
      arrivalRef.current = main;
      setWorldArea(main);
    },
    [arrivalRef]
  );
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
  /** Names the brain the open editor shows, absent while it is closed. */
  const shownBrainKey =
    project && edited && isBrainEditorOpen ? brainKeyOf(project.id, edited.state.brainDef.id()) : undefined;
  const shownPanelTab = panelTabFor(panelStanding, shownBrainKey);

  const room = useWindowRoom((next, previous) => {
    const openedBy = overlayAfterRoomChange(panelOverlay.openedBy, {
      room: next,
      previous,
      isEditorOpen: isBrainEditorOpen,
      shown: shownPanelTab,
      holdsKeyboard: panelRef.current?.contains(document.activeElement) === true || keyboardIsInSidePanel(),
    });
    // World over an editor that gives the assistant back goes with the keyboard in it.
    if (openedBy === undefined && next === "folded") closePanelOverlay();
    else setPanelOverlay(openedBy);
  });
  const isPanelFolded = room !== "beside";
  /** Whether the assistant stands in the open editor, and the side panel has no tabs. */
  const isAssistantInEditor = room === "tight";
  const hasTabs = isBrainEditorOpen && !isAssistantInEditor;
  const dimsAsOverlay = overlayDims(hasTabs ? shownPanelTab : undefined);
  const panelOverlay = usePanelOverlay(dimsAsOverlay, panelRef, panelOpenersRef);
  const { set: setPanelOverlay, close: closePanelOverlay } = panelOverlay;
  const isPanelOverlayOpen = panelOverlay.openedBy !== undefined;
  const isWorldDimmed = isPanelOverlayOpen && dimsAsOverlay;
  const [tookRoom, setTookRoom] = useState(false);
  const takesRoom = overlayTakesRoom(tookRoom, isPanelOverlayOpen && !isAssistantInEditor, dimsAsOverlay);
  if (takesRoom !== tookRoom) setTookRoom(takesRoom);
  useKeyboardBackFromDocs(isDocsOpen, isPanelOverlayOpen, panelRef);

  /** Closes the brain editor, and the side panel with it where that stands over it. */
  const closeEditor = useCallback(() => {
    setIsBrainEditorOpen(false);
    setPanelOverlay(undefined);
  }, [setPanelOverlay]);

  /** Closes the brain editor of a project that goes, and ends the count of the person's opens of the panel. */
  const leaveProject = useCallback(() => {
    closeEditor();
    onPanelStandingChange(panelAtBrainChange);
  }, [closeEditor, onPanelStandingChange]);

  // An open editor reads the key itself, and closes the overlay in its turn.
  useEffect(() => {
    if (!isPanelOverlayOpen || isBrainEditorOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (isDocsOpen) closeDocs();
      else closePanelOverlay();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isPanelOverlayOpen, isBrainEditorOpen, isDocsOpen, closeDocs, closePanelOverlay]);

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
    scene?.setBrainEditorOpen(isBrainEditorOpen);
  }, [scene, isBrainEditorOpen]);

  useEffect(() => {
    scene?.setCovered(isPanelOverlayOpen);
  }, [scene, isPanelOverlayOpen]);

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

  /** Opens the editor for the person, without the side panel over it. */
  const openEditor = () => {
    handleEditBrains();
    setPanelOverlay(undefined);
  };

  const handleTurnToCreature = (archetype: Archetype) => {
    const state = showCreature(archetype);
    if (!state || !project || shownBrainKey === undefined) return;
    const nextBrainKey = brainKeyOf(project.id, state.brainDef.id());
    onPanelStandingChange((standing) => panelAtBrainTurn(standing, shownBrainKey, nextBrainKey));
  };

  /** Has an Escape that the intent box keeps to itself go on from the panel around it, as one pressed there. */
  const passEscapeToPanel = useCallback(() => {
    const panel = panelRef.current;
    panel?.focus({ preventScroll: true });
    panel?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return true;
  }, []);

  const assistantPanel = useAssistantPanel({
    archetype: edited?.archetype,
    brainKey: shownBrainKey,
    panelStanding,
    onPanelStandingChange,
    workspaces: assistantWorkspaces,
    assistant,
    onLeaveIntent: isPanelOverlayOpen ? passEscapeToPanel : undefined,
  });
  const { setOpen: setAssistantOpen } = assistantPanel;
  const movableAssistant = useMovableAssistant(
    <EditedBrainProvider value={editedBrain}>{assistantPanel.content}</EditedBrainProvider>
  );
  const { open: openPanelOverlay } = panelOverlay;
  /** Opens the folded side panel for the person, in sight: the documentation would stand over it. */
  const openPanel = useCallback(
    (by: PanelOpener) => {
      closeDocs();
      openPanelOverlay(by);
    },
    [closeDocs, openPanelOverlay]
  );
  const isWorldInSight = isPanelOverlayOpen && (isAssistantInEditor || shownPanelTab === "world");
  const handlePressWorld = () => {
    if (isWorldInSight) return closePanelOverlay();
    if (hasTabs && shownPanelTab !== "world") setAssistantOpen(false, false);
    openPanel("world");
  };
  /** Opens the folded side panel on the assistant for the person, which takes the keyboard, or closes it. */
  const setAssistantInSight = useCallback(
    (isOpen: boolean, isByTouch: boolean) => {
      if (!isOpen) return closePanelOverlay();
      setAssistantOpen(true, isByTouch);
      openPanel("assistant");
    },
    [closePanelOverlay, setAssistantOpen, openPanel]
  );
  const [isShownInEditor, setIsShownInEditor] = useState(false);
  const isConversationInSight = isAssistantInEditor
    ? isShownInEditor && !isPanelOverlayOpen
    : assistantPanel.isOpen && (room === "beside" || isPanelOverlayOpen);
  const news = useAssistantNews(
    assistant,
    isBrainEditorOpen ? edited?.state.brainDef.id() : undefined,
    isConversationInSight,
    seenTurns
  );

  const setAssistantButton = useCallback((button: HTMLButtonElement | null) => {
    panelOpenersRef.current.assistant = button;
  }, []);
  const isAssistantInSight = isPanelOverlayOpen && shownPanelTab === "assistant";
  const { place: assistantPlace } = movableAssistant;
  const editorSidePanel = useMemo((): EditorSidePanel | undefined => {
    if (!isPanelFolded) return undefined;
    const button = {
      label: PANEL_TAB_LABELS.assistant,
      icon: <AssistantGlyph />,
      news: news && { mark: newsDot(news), words: newsInWords(news) },
      buttonRef: setAssistantButton,
    };
    if (!isAssistantInEditor) {
      return { ...button, isOpen: isAssistantInSight, setOpen: setAssistantInSight, outsideId: SIDE_PANEL_ID };
    }
    const { isOpen, isOpenByDefault, setOpen } = assistantPanel;
    return { ...button, isOpen, isOpenByDefault, setOpen, content: assistantPlace, onContentShown: setIsShownInEditor };
  }, [
    isPanelFolded,
    isAssistantInEditor,
    assistantPanel,
    assistantPlace,
    isAssistantInSight,
    setAssistantInSight,
    news,
    setAssistantButton,
  ]);

  /** Edit Brains, or while the dashboard is folded away, what opens the editor in its place, or else the dashboard. */
  const closedEditorFocus = useCallback(() => {
    const overWorld = editBrainsOverWorldRef.current;
    if (overWorld === null) return editBrainsRef.current;
    return overWorld.disabled ? (panelOpenersRef.current["panel-button"] ?? null) : overWorld;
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

  useSyncExternalStore(store.subscribeToBrainDiagnostics, store.getBrainDiagnosticsRevision);
  const problemCount = ARCHETYPE_NAMES.reduce((sum, archetype) => sum + store.getBrainDiagnostics(archetype).length, 0);
  const canEditBrains = scene !== null && brainsLoaded;

  return (
    <div className="h-screen flex bg-background overflow-hidden">
      <h1 className="sr-only">Wendoo Simulation</h1>
      {/* Game Canvas -- flex-1 gives the canvas the available space to fit */}
      <main
        ref={setMain}
        tabIndex={-1}
        inert={isBrainEditorOpen || isWorldDimmed}
        className="flex-1 min-w-0 relative bg-canvas outline-none"
        aria-label="Game canvas"
      >
        <PhaserGame store={store} onSceneBrainState={handleSceneBrainState} />
        <ProjectHeader
          projectName={project?.name ?? ""}
          actions={projectActions}
          assistant={assistant}
          isPanelFolded={isPanelFolded}
        />
        {isPanelFolded && (
          <FoldedPanelButtons
            isPanelOpen={isPanelOverlayOpen}
            onOpenPanel={() => openPanel("panel-button")}
            panelButtonRef={(button) => {
              panelOpenersRef.current["panel-button"] = button;
            }}
            onEditBrains={openEditor}
            editButtonRef={(button) => {
              editBrainsOverWorldRef.current = button;
            }}
            canEdit={canEditBrains}
            problemCount={problemCount}
          />
        )}
        <WendooLogotype className="pointer-events-none absolute bottom-3 left-3 z-30 h-7 w-auto text-foreground/30" />
      </main>

      {isWorldDimmed && (
        <div
          data-testid="panel-backdrop"
          className="fixed inset-0 z-45 bg-black/50"
          onClick={closePanelOverlay}
          aria-hidden="true"
        />
      )}

      <DocsBrainEditorProvider archetype={edited?.archetype} sidePanel={editorSidePanel} isPanelFolded={isPanelFolded}>
        <Sidebar
          snapshot={snapshot}
          timeSpeed={timeSpeed}
          onTimeSpeedChange={handleTimeSpeedChange}
          isPlaying={isPlaying}
          onTogglePlay={handleTogglePlay}
          onEditBrains={openEditor}
          editBrainsRef={editBrainsRef}
          problemCount={problemCount}
          tabs={
            hasTabs
              ? {
                  shown: shownPanelTab,
                  onChoose: (tab, isByTouch) => assistantPanel.setOpen(tab === "assistant", isByTouch),
                  news,
                  assistant: assistantPlace,
                }
              : undefined
          }
          isBrainEditorOpen={isBrainEditorOpen}
          brainsReady={canEditBrains}
          brainLoadFailure={brainLoadFailure}
          onDesiredCountChange={handleDesiredCountChange}
          onToggleDebug={handleToggleDebug}
          debugEnabled={debugEnabled}
          panelRef={panelRef}
          folded={isPanelFolded ? { isOpen: isPanelOverlayOpen, onClose: closePanelOverlay } : undefined}
        />

        {isBrainEditorOpen && movableAssistant.panel}

        <LiveBrainEditor
          assistant={assistant}
          isOpen={isBrainEditorOpen}
          onOpenChange={(isOpen) => {
            if (!isOpen) closeEditor();
          }}
          edited={edited}
          onShowCreature={handleTurnToCreature}
          area={worldArea}
          zoom={editorZoom}
          panelShare={panelShare}
          onEditedBrain={setEditedBrain}
          returnFocusTo={closedEditorFocus}
          rowEnd={
            isPanelFolded && (
              <>
                <WorldButton
                  isInSight={isWorldInSight}
                  onPress={handlePressWorld}
                  buttonRef={(button) => {
                    panelOpenersRef.current.world = button;
                  }}
                />
                {answerAnnouncement(news)}
              </>
            )
          }
          surfaceOver={
            isPanelOverlayOpen
              ? {
                  isModal: isWorldDimmed,
                  rightInset: takesRoom ? PANEL_OVERLAY_WIDTH : undefined,
                  onClose: closePanelOverlay,
                }
              : undefined
          }
        />
      </DocsBrainEditorProvider>
    </div>
  );
}
