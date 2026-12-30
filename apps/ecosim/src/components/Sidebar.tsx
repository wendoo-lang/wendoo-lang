import { cn } from "@wendoo/ui";
import { X } from "lucide-react";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Archetype } from "@/brain/actor";
import type { BrainLoadFailure } from "@/brain/brain-load-failure";
import type { ScoreSnapshot } from "@/brain/score";
import { AppControls, ToolbarButton } from "@/components/AppControls";
import { DevPanel } from "@/components/dashboard/DevPanel";
import { EditBrainsSection } from "@/components/dashboard/EditBrainsSection";
import { LivelinessSection } from "@/components/dashboard/LivelinessSection";
import { PanelCards, type PanelTab, PanelTabs, SIDE_PANEL_ID } from "@/components/dashboard/PanelTabs";
import { PlaybackSection } from "@/components/dashboard/PlaybackSection";
import { type FlagHold, PopulationsSection } from "@/components/dashboard/PopulationsSection";
import { PANEL_OVERLAY_WIDTH } from "@/components/dashboard/panel-overlay";
import { EMPTY_HISTORY, withSnapshot } from "@/components/dashboard/population-chart";
import { VsCodeBridgeControls } from "@/components/dashboard/VsCodeBridgeControls";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";
import type { AssistantNews } from "@/hooks/use-assistant-news";

/** What the panel holds more while the brain editor is open and the assistant is not part of it. */
export interface PanelTabsState {
  shown: PanelTab;
  /** Asked for the other tab, by touch where `isByTouch` says so. */
  onChoose: (tab: PanelTab, isByTouch: boolean) => void;
  /** What of the assistant the person has not seen. */
  news: AssistantNews | undefined;
  /** What its tab holds of the assistant's panel. */
  assistant: ReactNode;
}

export interface SidebarProps {
  snapshot: ScoreSnapshot | null;
  timeSpeed: number;
  onTimeSpeedChange: (speed: number) => void;
  isPlaying: boolean;
  onTogglePlay: (playing: boolean) => void;
  onEditBrains: () => void;
  /** Set to Edit Brains while it stands. */
  editBrainsRef: RefObject<HTMLButtonElement | null>;
  /** How many problems all brains have together. */
  problemCount: number;
  /** The tabs that take the place of Edit Brains. Absent while no brain editor is open, and while the assistant is part of it. */
  tabs: PanelTabsState | undefined;
  /** Whether a brain editor is open, over which nobody signs in or out from here. */
  isBrainEditorOpen: boolean;
  /**
   * Whether the brains can be opened right now. False until the simulation has
   * finished starting up, after a brain load has failed, and while a project
   * switch reloads the brains; Edit Brains stays disabled while it is false.
   */
  brainsReady: boolean;
  /**
   * Why the brains could not be loaded, when a load has failed. Undefined
   * while they are still loading and once they are loaded.
   */
  brainLoadFailure?: BrainLoadFailure;
  onDesiredCountChange: (archetype: Archetype, count: number) => void;
  onToggleDebug: () => void;
  debugEnabled: boolean;
  /** Set to the panel, which can hold the keyboard itself. */
  panelRef: RefObject<HTMLElement | null>;
  /** How the panel stands over the world where it is folded away. Absent where it has its place beside the world. */
  folded: { isOpen: boolean; onClose: () => void } | undefined;
}

/**
 * The dashboard beside the simulation: playback, Edit Brains, the Liveliness score,
 * the populations and the Dev Panel. While the brain editor is open, tabs in the
 * place of Edit Brains choose between the cards and the assistant, or nothing stands
 * there where the assistant is part of the editor. The cards between Edit Brains and
 * the Dev Panel scroll where they do not fit, and in a low window playback and Edit
 * Brains with them. While the assistant is shown, it has the height of the Dev Panel
 * too, which stays mounted. Folded away, the dashboard slides in over the right edge
 * of the window, with a button that closes it.
 */
export function Sidebar({
  snapshot,
  timeSpeed,
  onTimeSpeedChange,
  isPlaying,
  onTogglePlay,
  onEditBrains,
  editBrainsRef,
  problemCount,
  tabs,
  isBrainEditorOpen,
  brainsReady,
  brainLoadFailure,
  onDesiredCountChange,
  onToggleDebug,
  debugEnabled,
  panelRef,
  folded,
}: SidebarProps) {
  const store = useEcosimEnvironment();
  const { chrome } = store;
  const [desiredCounts, setDesiredCounts] = useState<Record<Archetype, number>>(() => store.getDesiredCounts());
  const [livelinessCollapsed, setLivelinessCollapsed] = useState(() => store.getLivelinessCollapsed());
  const toggleLivelinessCollapsed = () =>
    setLivelinessCollapsed((previous) => {
      const next = !previous;
      store.updateLivelinessCollapsed(next);
      return next;
    });
  const [devPanelCollapsed, setDevPanelCollapsed] = useState(() => store.getDevPanelCollapsed());
  const toggleDevPanelCollapsed = () =>
    setDevPanelCollapsed((previous) => {
      const next = !previous;
      store.updateDevPanelCollapsed(next);
      return next;
    });
  const soundsMuted = useSyncExternalStore(store.subscribeToSoundsMuted, store.getSoundsMuted);
  const soundBlock = useSyncExternalStore(store.subscribeToSoundBlock, store.getSoundBlock);
  const wasSoundOnRef = useRef<boolean | undefined>(undefined);
  const tabPressedWithRef = useRef<string | undefined>(undefined);
  const populationHoldRef = useRef<FlagHold | undefined>(undefined);
  const bridgeEnabled = useSyncExternalStore(
    store.subscribeToUiPreferences,
    () => store.getUiPreferences().bridgeEnabled
  );
  const showsBridgePanel = useSyncExternalStore(
    useCallback((listener: () => void) => store.onAppSettingsChange(listener), [store]),
    () => chrome.showBridgePanel && store.getAppSettings().showBridgePanel
  );

  // The history follows the snapshot while rendering, so the chart and the figures always show the same moment.
  const [history, setHistory] = useState(EMPTY_HISTORY);
  const currentHistory = snapshot ? withSnapshot(history, snapshot) : EMPTY_HISTORY;
  if (currentHistory !== history) setHistory(currentHistory);

  useEffect(() => {
    return store.onDesiredCountsReloaded(() => {
      setDesiredCounts(store.getDesiredCounts());
    });
  }, [store]);

  useEffect(() => {
    if (bridgeEnabled) {
      store.connectBridge();
    }
  }, [bridgeEnabled, store]);

  const updateDesiredCount = (archetype: Archetype, count: number) => {
    setDesiredCounts((prev) => ({ ...prev, [archetype]: count }));
    onDesiredCountChange(archetype, count);
  };

  return (
    <aside
      ref={panelRef}
      id={SIDE_PANEL_ID}
      tabIndex={-1}
      aria-label="Dashboard"
      style={folded && { width: PANEL_OVERLAY_WIDTH }}
      className={cn(
        "flex w-80 shrink-0 flex-col bg-background outline-none",
        // Over the brain editor, and under the menus, dialogs and documentation.
        folded && "fixed inset-y-0 right-0 z-45 duration-200 ease-in-out",
        // It is in sight from the first moment, since the keyboard comes into it then.
        folded?.isOpen && "shadow-2xl transition-[translate]",
        folded?.isOpen === false && "invisible translate-x-full transition-[translate,visibility]"
      )}
    >
      <div className="flex shrink-0 items-center justify-end gap-1 px-2 py-1 [&_[data-profile-chip]]:text-[0.8125rem] pointer-fine:[&_button]:min-h-9 pointer-fine:[&_button]:min-w-9">
        <AppControls isProfileDisabled={isBrainEditorOpen} />
        {folded && <ToolbarButton icon={X} title="Close" aria-label="Close the side panel" onClick={folded.onClose} />}
      </div>

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-2 px-2 low:overflow-y-auto",
          tabs?.shown === "assistant" && "pb-2"
        )}
      >
        <PlaybackSection
          isPlaying={isPlaying}
          onTogglePlay={onTogglePlay}
          soundsMuted={soundsMuted}
          soundBlock={soundBlock}
          wasSoundOnRef={wasSoundOnRef}
          onMuteSounds={(muted) => store.updateSoundsMuted(muted)}
          timeSpeed={timeSpeed}
          onTimeSpeedChange={onTimeSpeedChange}
        />
        {(tabs || !isBrainEditorOpen) && (
          <EditBrainsSection
            problemCount={problemCount}
            canEdit={brainsReady}
            loadFailure={brainLoadFailure}
            buttonRef={editBrainsRef}
            tabs={
              tabs && (
                <PanelTabs
                  shown={tabs.shown}
                  onChoose={tabs.onChoose}
                  news={tabs.news}
                  pressedWithRef={tabPressedWithRef}
                />
              )
            }
            onEdit={onEditBrains}
          />
        )}
        <PanelCards
          shown={tabs?.shown}
          world={
            <>
              <LivelinessSection
                snapshot={snapshot}
                history={currentHistory}
                isFolded={livelinessCollapsed}
                onToggleFolded={toggleLivelinessCollapsed}
              />
              <PopulationsSection
                snapshot={snapshot}
                wanted={desiredCounts}
                onWantedChange={updateDesiredCount}
                holdRef={populationHoldRef}
              />
            </>
          }
          assistant={tabs?.assistant}
        />
      </div>

      <div className={cn("flex max-h-1/2 shrink-0 flex-col px-2 pt-2 pb-1", tabs?.shown === "assistant" && "hidden")}>
        <DevPanel
          isFolded={devPanelCollapsed}
          onToggleFolded={toggleDevPanelCollapsed}
          debugEnabled={debugEnabled}
          onToggleDebug={onToggleDebug}
        >
          {showsBridgePanel && <VsCodeBridgeControls />}
        </DevPanel>

        <a
          href="https://github.com/wendoo-lang/wendoo-lang"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 flex size-9 shrink-0 items-center justify-center self-end rounded-lg text-muted-foreground transition-colors hover:bg-panel hover:text-foreground"
          aria-label="GitHub repository"
        >
          <svg className="size-5" viewBox="0 0 16 16" fill="currentColor" role="img" aria-label="GitHub">
            <title>GitHub</title>
            <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
          </svg>
        </a>
      </div>
    </aside>
  );
}
