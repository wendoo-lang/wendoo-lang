import { PanelLeft, X } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { kBrainRulesRegionId } from "./rules-region";
import {
  type DraggedSplit,
  draggedSplit,
  kPanelShareVar,
  panelShareValue,
  type SplitStand,
  shareAfterKey,
} from "./split";

/** How far a press goes before it is a drag, in CSS pixels. */
const kDragSlop = 4;

export interface SidePanelTitleRowProps {
  /** What the host calls the panel. */
  label: string;
  /** The panel's glyph. */
  icon?: ReactNode;
  /** A mark that tells of news of the panel, while there is some. */
  newsMark?: ReactNode;
  /** The panel's share of the height in the split. */
  share: number;
  /** Whether the panel has the place of the rules too, which leaves them no part of the height. */
  rulesAreAway: boolean;
  /** Whether the row can be dragged and moved by keys. */
  isMovable: boolean;
  /** Called on a press of the row, which is then a button. Absent where the row is the divider. */
  onPress?: (() => void) | undefined;
  /** Called through a drag with how the panel stands as it has got to, and with undefined as the drag ends. */
  onDrag: (stand: SplitStand | undefined) => void;
  /** Called with where the person left the divider. */
  onMoved: (to: DraggedSplit) => void;
  onClose: () => void;
  /** Set to the element the panel puts its own controls in. */
  controlsRef: (element: HTMLElement | null) => void;
}

/** A drag of the divider under way. */
interface Drag {
  readonly pointerId: number;
  readonly fromY: number;
  readonly fromHeight: number;
  to?: DraggedSplit;
}

/**
 * The title of a side panel below the rules, and the divider between the two.
 * Render it as the first child of the panel's region, which stands in the box it
 * shares with the rules. A drag writes the share onto that box, and tells the
 * editor only as it ends or as one of the two gives way.
 */
export function SidePanelTitleRow({
  label,
  icon,
  newsMark,
  share,
  rulesAreAway,
  isMovable,
  onPress,
  onDrag,
  onMoved,
  onClose,
  controlsRef,
}: SidePanelTitleRowProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | undefined>(undefined);
  const measure = () => {
    const region = rowRef.current?.parentElement;
    const box = region?.parentElement;
    return region && box ? { box, panelHeight: region.offsetHeight } : undefined;
  };

  const startDrag = (event: PointerEvent) => {
    const measured = measure();
    if (!isMovable || !event.isPrimary || event.button !== 0 || measured === undefined) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, fromY: event.clientY, fromHeight: measured.panelHeight };
  };
  const moveDrag = (event: PointerEvent) => {
    const drag = dragRef.current;
    const box = measure()?.box;
    if (drag?.pointerId !== event.pointerId || box === undefined) return;
    const moved = event.clientY - drag.fromY;
    if (drag.to === undefined && Math.abs(moved) < kDragSlop) return;
    drag.to = draggedSplit(box.clientHeight, drag.fromHeight - moved);
    if (drag.to.stand === "split") box.style.setProperty(kPanelShareVar, panelShareValue(drag.to.share));
    onDrag(drag.to.stand);
  };
  const endDrag = (event: PointerEvent, isKept: boolean) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    dragRef.current = undefined;
    if (drag.to === undefined) return;
    if (!isKept || drag.to.stand !== "split") {
      measure()?.box.style.setProperty(kPanelShareVar, panelShareValue(share));
    }
    onDrag(undefined);
    if (isKept) onMoved(drag.to);
  };

  const moveByKey = (event: KeyboardEvent) => {
    const measured = measure();
    if (!isMovable || measured === undefined) return;
    const next = shareAfterKey(event.key, measured.box.clientHeight, measured.panelHeight);
    if (next === undefined) return;
    event.preventDefault();
    onMoved({ stand: "split", share: next });
  };

  const isAlone = onPress !== undefined;
  const groundClasses =
    "absolute inset-0 rounded-t-xl outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
  return (
    <div
      ref={rowRef}
      data-side-panel-title=""
      {...(isAlone && { "data-title-alone": "" })}
      className="group/side-panel-title relative flex shrink-0 select-none items-center gap-1 rounded-t-xl border-t border-border bg-card pt-2 pr-1 pl-3 text-card-foreground"
    >
      {/* What is pressed and dragged lies under the whole row, and the buttons over it. */}
      {isAlone ? (
        <button
          type="button"
          aria-label={`Show ${label}`}
          onClick={onPress}
          className={cn(groundClasses, "cursor-pointer")}
        />
      ) : (
        // biome-ignore lint/a11y/useSemanticElements: a rule cannot be moved
        <div
          role="separator"
          tabIndex={0}
          aria-label={`Height of ${label}`}
          aria-orientation="horizontal"
          aria-controls={kBrainRulesRegionId}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={rulesAreAway ? 0 : Math.round((1 - share) * 100)}
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={(event) => endDrag(event, true)}
          onPointerCancel={(event) => endDrag(event, false)}
          onKeyDown={moveByKey}
          className={cn(groundClasses, "touch-none", isMovable && "cursor-row-resize")}
        />
      )}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1 left-1/2 h-1 w-11 -translate-x-1/2 rounded-full bg-muted-foreground"
      />
      <span className="pointer-events-none relative flex shrink-0 items-center gap-2 [&_svg]:size-4.5">
        <span className="contents max-[22.5rem]:hidden">{icon ?? <PanelLeft aria-hidden="true" />}</span>
        <span className="text-[0.9375rem] font-semibold">{label}</span>
      </span>
      <div
        ref={controlsRef}
        className="pointer-events-none relative flex min-w-0 grow items-center justify-end gap-1 pl-1 [&_button]:pointer-events-auto [&_button]:border-transparent"
      />
      {newsMark && (
        <span aria-hidden="true" className="pointer-events-none relative shrink-0 px-1">
          {newsMark}
        </span>
      )}
      <Button
        title="Close"
        aria-label={`Close ${label}`}
        onClick={onClose}
        className="relative size-10 shrink-0 rounded-lg bg-transparent p-0 text-foreground hover:bg-muted pointer-coarse:size-11 [&_svg]:size-5"
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
