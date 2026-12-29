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

/** The folding section at the end of the dashboard, for people who make tiles. */
export function DevPanel({ isFolded, onToggleFolded, debugEnabled, onToggleDebug, children }: DevPanelProps) {
  return (
    <section aria-labelledby="dev-panel-heading" className="rounded-2xl bg-panel">
      <h2 id="dev-panel-heading">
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
        <div className="space-y-1 px-3.5 pb-3">
          <SwitchRow id="debug-toggle" label="Debug Draw" checked={debugEnabled} onCheckedChange={onToggleDebug} />
          {children}
        </div>
      )}
    </section>
  );
}
