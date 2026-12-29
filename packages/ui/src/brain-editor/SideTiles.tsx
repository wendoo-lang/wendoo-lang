import { RuleSide, type Span } from "@wendoo/core/brain";
import type { ReactNode } from "react";
import { kAssociationPanelLayer } from "./editor-layers";
import { kAssociationPanelAttribute } from "./rule-elements";
import { kTileRowHeight } from "./tile-size";

interface SideTilesProps {
  /** The side the tiles stand on, whose hue the panels take. */
  side: RuleSide;
  /** How many tiles the side holds. */
  tileCount: number;
  /** The tiles that belong together, as `associationSpans` reads them. */
  associations: readonly Span[];
  /** One element per tile, in order. */
  children: ReactNode;
}

/**
 * The tiles of one side of a rule on a common baseline, with a panel behind each
 * group of them that belongs together; nothing for a side holding no tile. The
 * box is as tall as the largest tile whatever it holds, and the panels reach 7px
 * past it above and below. Each tile stands in a grid column of its own, as wide
 * as the tile whatever room there is, so a box around the side is never narrower
 * than its tiles. A panel, laid out of flow, spans the columns of its tiles.
 */
export function SideTiles({ side, tileCount, associations, children }: SideTilesProps) {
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
    </div>
  );
}
