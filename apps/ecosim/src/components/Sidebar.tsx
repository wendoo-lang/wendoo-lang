import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Archetype } from "@/brain/actor";
import { ARCHETYPE_NAMES } from "@/brain/archetypes";
import type { BrainLoadFailure } from "@/brain/brain-load-failure";
import type { ScoreSnapshot } from "@/brain/score";
import { AppControls } from "@/components/AppControls";
import { DevPanel } from "@/components/dashboard/DevPanel";
import { EditBrainsSection } from "@/components/dashboard/EditBrainsSection";
import { LivelinessSection } from "@/components/dashboard/LivelinessSection";
import { PanelCards, type PanelTab, PanelTabs } from "@/components/dashboard/PanelTabs";
import { PlaybackSection } from "@/components/dashboard/PlaybackSection";
import { type FlagHold, PopulationsSection } from "@/components/dashboard/PopulationsSection";
import { EMPTY_HISTORY, withSnapshot } from "@/components/dashboard/population-chart";
import { VsCodeBridgeControls } from "@/components/dashboard/VsCodeBridgeControls";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";
import type { AssistantNews } from "@/hooks/use-assistant-news";

/** What the panel holds more while the brain editor stands over the world. */
export interface PanelTabsState {
  shown: PanelTab;
  /** Asked for the other tab, by touch where `isByTouch` says so. */
  onChoose: (tab: PanelTab, isByTouch: boolean) => void;
  /** What of the assistant the person has not seen. */
  news: AssistantNews | undefined;
  /** The assistant's panel, for its tab. */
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
  /** The tabs that take the place of Edit Brains. Absent while the brain editor does not stand over the world. */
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
  /** Whether the sidebar is open on mobile. Ignored on md+ screens. */
  isOpen?: boolean;
  /** Callback to close the sidebar on mobile. */
  onClose?: () => void;
}

/**
 * The dashboard beside the simulation: playback, Edit Brains, the Liveliness
 * score, the populations and the Dev Panel. While the brain editor stands over the
 * world, tabs in the place of Edit Brains choose between the cards and the
 * assistant. The cards between Edit Brains and the
 * Dev Panel scroll where they do not fit, and in a low window playback and Edit
 * Brains with them. Below the `md` breakpoint it slides in over the simulation.
 */
export function Sidebar({
  snapshot,
  timeSpeed,
  onTimeSpeedChange,
  isPlaying,
  onTogglePlay,
  onEditBrains,
  editBrainsRef,
  tabs,
  isBrainEditorOpen,
  brainsReady,
  brainLoadFailure,
  onDesiredCountChange,
  onToggleDebug,
  debugEnabled,
  isOpen,
  onClose,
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
  useSyncExternalStore(store.subscribeToBrainDiagnostics, store.getBrainDiagnosticsRevision);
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

  const problemCount = ARCHETYPE_NAMES.reduce((sum, archetype) => sum + store.getBrainDiagnostics(archetype).length, 0);

  return (
    <aside
      aria-label="Dashboard"
      className={`fixed inset-y-0 right-0 z-50 flex w-80 max-w-[88vw] flex-col bg-background transition-[translate,visibility] duration-200 ease-in-out md:visible md:static md:z-auto md:transition-none md:w-72 md:max-w-none md:translate-x-0 md:shrink-0 lg:w-80 ${
        isOpen ? "visible translate-x-0" : "invisible translate-x-full"
      }`}
    >
      <div className="flex shrink-0 items-center justify-end gap-1 px-2 py-1 [&_[data-profile-chip]]:text-[0.8125rem] pointer-fine:[&_button]:min-h-9 pointer-fine:[&_button]:min-w-9">
        <AppControls isProfileDisabled={isBrainEditorOpen} />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 px-2 low:overflow-y-auto">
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
          onEdit={() => {
            onEditBrains();
            onClose?.();
          }}
        />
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

      <div className="flex max-h-1/2 shrink-0 flex-col px-2 pt-2 pb-1">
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
