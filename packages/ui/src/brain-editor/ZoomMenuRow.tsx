import { Minus, Plus } from "lucide-react";
import { useId } from "react";
import { DropdownMenuItem } from "../ui/dropdown-menu";
import { steppedZoom, zoomPercent } from "./editor-zoom";

export interface ZoomMenuRowProps {
  /** The zoom of the rules, 1 being their own size. */
  zoom: number;
  onZoomChange: (zoom: number) => void;
}

/** The zoom as one row of the editor's menu: a step out, the figure, and a step in. The menu stays open at each step. */
export function ZoomMenuRow({ zoom, onZoomChange }: ZoomMenuRowProps) {
  const figureId = useId();
  const step = (direction: "out" | "in") => {
    const Icon = direction === "out" ? Minus : Plus;
    const next = steppedZoom(zoom, direction);
    return (
      <DropdownMenuItem
        // A step that has nothing further keeps the keyboard, so it is not `disabled`.
        aria-disabled={next === undefined}
        aria-label={direction === "out" ? "Zoom out" : "Zoom in"}
        aria-describedby={figureId}
        title={direction === "out" ? "Zoom out" : "Zoom in"}
        onSelect={(event) => {
          event.preventDefault();
          if (next !== undefined) onZoomChange(next);
        }}
        className="size-8 shrink-0 cursor-pointer justify-center border border-border p-0 pointer-coarse:size-11 aria-disabled:cursor-default aria-disabled:opacity-40"
      >
        <Icon aria-hidden="true" />
      </DropdownMenuItem>
    );
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has no place in a menu
    <div role="group" aria-label="Zoom" className="flex items-center gap-1 px-2 py-1 text-sm">
      <span className="grow" aria-hidden="true">
        Zoom
      </span>
      {step("out")}
      <output id={figureId} aria-live="polite" className="w-12 text-center tabular-nums">
        {zoomPercent(zoom)}%
      </output>
      {step("in")}
    </div>
  );
}
