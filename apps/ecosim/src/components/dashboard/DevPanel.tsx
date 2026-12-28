import { Switch } from "@wendoo/ui";
import type { ReactNode } from "react";
import { FoldArrow } from "./FoldButton";

/** A switch of the Dev Panel, at the right of its label. */
export function SwitchRow({
  id,
  label,
  checked,
  onCheckedChange,
  children,
}: {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** What stands right after the label. */
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-1 pointer-coarse:min-h-11">
      <label htmlFor={id} className="cursor-pointer text-sm font-medium">
        {label}
      </label>
      {children}
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        className="ml-auto data-[state=unchecked]:bg-foreground/25"
      />
    </div>
  );
}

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
