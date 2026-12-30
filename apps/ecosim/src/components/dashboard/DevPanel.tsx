import type { ReactNode } from "react";
import { FoldArrow } from "./FoldButton";
import { SwitchRow } from "./SwitchRow";

interface DevPanelProps {
  isFolded: boolean;
  onToggleFolded: () => void;
  debugEnabled: boolean;
  onToggleDebug: () => void;
  /** What stands below Debug Draw. */
  children?: ReactNode;
}

/**
 * The folding section at the bottom of the dashboard, for people who make tiles.
 * Its heading stays in sight while what it holds scrolls.
 */
export function DevPanel({ isFolded, onToggleFolded, debugEnabled, onToggleDebug, children }: DevPanelProps) {
  return (
    <section aria-labelledby="dev-panel-heading" className="flex min-h-11 flex-col rounded-2xl bg-panel">
      <h2 id="dev-panel-heading" className="shrink-0">
        <button
          type="button"
          onClick={onToggleFolded}
          aria-expanded={!isFolded}
          className="group flex min-h-11 w-full cursor-pointer items-center justify-between rounded-2xl px-3.5 text-[0.9375rem] font-medium"
        >
          Dev Panel
          <FoldArrow isFolded={isFolded} />
        </button>
      </h2>
      {!isFolded && (
        <div className="min-h-0 space-y-1 overflow-y-auto px-3.5 pb-3">
          <SwitchRow id="debug-toggle" label="Debug Draw" checked={debugEnabled} onCheckedChange={onToggleDebug} />
          {children}
        </div>
      )}
    </section>
  );
}
