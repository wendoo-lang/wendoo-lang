import { CircleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Archetype } from "@/brain/actor";
import type { BrainLoadFailure } from "@/brain/brain-load-failure";
import type { ScoreSnapshot } from "@/brain/score";
import { AppControls } from "@/components/AppControls";
import { toggledBrainKey } from "@/components/BrainDiagnostics";
import { ArchetypeCard } from "@/components/dashboard/ArchetypeCard";
import { DevPanel } from "@/components/dashboard/DevPanel";
import { LivelinessSection } from "@/components/dashboard/LivelinessSection";
import { PlaybackSection } from "@/components/dashboard/PlaybackSection";
import { EMPTY_HISTORY, withSnapshot } from "@/components/dashboard/population-chart";
import { VsCodeBridgeControls } from "@/components/dashboard/VsCodeBridgeControls";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";

/** A section whose folding is kept with the store's `updateCollapsedSections`. */
type CollapsibleSection = Archetype | "liveliness";

const ARCHETYPES_LIST: Archetype[] = ["carnivore", "herbivore", "plant"];

export interface SidebarProps {
  snapshot: ScoreSnapshot | null;
  timeSpeed: number;
  onTimeSpeedChange: (speed: number) => void;
  isPlaying: boolean;
  onTogglePlay: (playing: boolean) => void;
  onEditBrain: (archetype: Archetype) => void;
  /** Whether a brain editor is open, over which nobody signs in or out from here. */
  isBrainEditorOpen: boolean;
  /**
   * Whether an archetype's brain can be resolved right now. False until the
   * simulation has finished starting up, after a brain load has failed, and
   * while a project switch reloads the brains; the brain edit controls stay
   * disabled while it is false.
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
 * The dashboard beside the simulation: playback, the Liveliness score, a card
 * for each archetype and the Dev Panel. Below the `md` breakpoint it slides in
 * over the simulation.
 */
export function Sidebar({
  snapshot,
  timeSpeed,
  onTimeSpeedChange,
  isPlaying,
  onTogglePlay,
  onEditBrain,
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
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>(() =>
    store.getCollapsedSections()
  );
  const [expandedDiagnostics, setExpandedDiagnostics] = useState<ReadonlySet<string>>(new Set());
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

  const toggleFolded = (section: CollapsibleSection) =>
    setCollapsedSections((previous) => {
      const next = { ...previous, [section]: !previous[section] };
      store.updateCollapsedSections(next);
      return next;
    });

  return (
    <aside
      aria-label="Dashboard"
      className={`fixed inset-y-0 right-0 z-50 flex w-80 max-w-[88vw] flex-col bg-background transition-[translate,visibility] duration-200 ease-in-out md:visible md:static md:z-auto md:w-72 md:max-w-none md:translate-x-0 md:shrink-0 lg:w-80 ${
        isOpen ? "visible translate-x-0" : "invisible translate-x-full"
      }`}
    >
      <div className="flex shrink-0 items-center justify-end gap-1 px-2 py-1 [&_[data-profile-chip]]:text-[0.8125rem] pointer-fine:[&_button]:min-h-9 pointer-fine:[&_button]:min-w-9">
        <AppControls isProfileDisabled={isBrainEditorOpen} />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2 [&>*]:shrink-0">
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
        <LivelinessSection
          snapshot={snapshot}
          history={currentHistory}
          isFolded={collapsedSections.liveliness ?? false}
          onToggleFolded={() => toggleFolded("liveliness")}
        />

        {/* Why the Edit Brain buttons below are unavailable */}
        {brainLoadFailure && (
          <div
            role="alert"
            data-testid="brain-load-failure"
            className="flex gap-2.5 rounded-2xl border border-destructive bg-panel px-3.5 py-3"
          >
            <CircleAlert className="mt-px size-5 shrink-0 text-destructive" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">
                Brains failed to load, so Edit Brain is unavailable. Reload the page to try again.
              </p>
              <p className="font-mono text-[0.8125rem] break-words text-muted-foreground">
                {brainLoadFailure.code ? `${brainLoadFailure.code}: ` : ""}
                {brainLoadFailure.message}
              </p>
            </div>
          </div>
        )}

        {ARCHETYPES_LIST.map((archetype) => {
          const diagnostics = store.getBrainDiagnostics(archetype);
          return (
            <ArchetypeCard
              key={archetype}
              archetype={archetype}
              score={snapshot?.[archetype]}
              population={desiredCounts[archetype]}
              onPopulationChange={(count) => updateDesiredCount(archetype, count)}
              isFolded={collapsedSections[archetype] ?? false}
              onToggleFolded={() => toggleFolded(archetype)}
              diagnostics={diagnostics}
              isDiagnosticsExpanded={expandedDiagnostics.has(archetype)}
              onToggleDiagnostics={() => setExpandedDiagnostics((previous) => toggledBrainKey(previous, archetype))}
              canEditBrain={brainsReady}
              onEditBrain={() => {
                onEditBrain(archetype);
                onClose?.();
              }}
            />
          );
        })}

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
          className="mt-auto flex size-9 shrink-0 items-center justify-center self-end rounded-lg text-muted-foreground transition-colors hover:bg-panel hover:text-foreground"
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
