import { RuleSide, type Span } from "@wendoo/core/brain";
import type { CSSProperties, ReactNode } from "react";
import { kAssociationPanelLayer, kRuleContentLayer } from "./editor-layers";
import { kAssociationPanelAttribute } from "./rule-elements";
import { kTileRowHeight } from "./tile-size";

interface EditPointCaretProps {
  /** The gap the caret stands in, by the index of the tile after it. */
  gap: number;
  /** Where in its positioned parent the caret stands, and how far up and down it reaches. */
  className: string;
  style?: CSSProperties;
}

/** The caret: one white bar in the gap the next tile goes in, out of flow so that nothing moves for it. */
export function EditPointCaret({ gap, className, style }: EditPointCaretProps) {
  return (
    <div
      data-edit-point-caret={gap}
      // A forced palette drops every ground but one named by a system color.
      className={`pointer-events-none absolute w-1 rounded-full bg-brain-armed forced-colors:bg-[CanvasText] ${className} ${kRuleContentLayer}`}
      style={style}
      aria-hidden="true"
    />
  );
}

interface SideTilesProps {
  /** The side the tiles stand on, whose hue the panels take. */
  side: RuleSide;
  /** How many tiles the side holds. */
  tileCount: number;
  /** The tiles that belong together, as `associationSpans` reads them. */
  associations: readonly Span[];
  /**
   * The gap the caret is drawn over, by the index of the tile after it, which is
   * `tileCount` for the side's end. Left out, no caret is drawn.
   */
  caretGap?: number;
  /** One element per tile, in order. */
  children: ReactNode;
}

/**
 * The tiles of one side of a rule on a common baseline, with a panel behind each
 * group of them that belongs together; nothing for a side holding no tile. The
 * box is as tall as the largest tile whatever it holds, and the panels reach 7px
 * past it above and below. Each tile stands in a grid column of its own, as wide
 * as the tile whatever room there is, so a box around the side is never narrower
 * than its tiles. A panel, laid out of flow, spans the columns of its tiles, and
 * the caret, also out of flow, stands beside the column of the tile at its gap.
 */
export function SideTiles({ side, tileCount, associations, caretGap, children }: SideTilesProps) {
  if (tileCount === 0) return null;
  const panelFill = side === RuleSide.When ? "bg-brain-association-when" : "bg-brain-association-do";
  return (
    <div
      className={`relative mx-1 grid ${kTileRowHeight} shrink-0 items-end gap-x-2`}
      style={{ gridTemplateColumns: `repeat(${tileCount}, max-content)` }}
    >
      {associations.map(({ from, to }) => (
        <div
          key={`panel-${from}-${to}`}
          {...{ [kAssociationPanelAttribute]: "" }}
          className={`pointer-events-none absolute -inset-x-1 -inset-y-1.75 rounded-xl ${panelFill} ${kAssociationPanelLayer}`}
          style={{ gridRow: 1, gridColumn: `${from + 1} / ${to + 1}` }}
          aria-hidden="true"
        />
      ))}
      {children}
      {caretGap !== undefined && (
        <EditPointCaret
          gap={caretGap}
          className={`-inset-y-2 ${caretGap < tileCount ? "-left-1.5" : "-right-1.5"}`}
          style={{ gridRow: 1, gridColumn: Math.min(caretGap, tileCount - 1) + 1 }}
        />
      )}
    </div>
  );
}
