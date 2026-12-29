import type { RuleSide } from "@wendoo/core/brain";
import type { ArmedTargetMode } from "./ArmedTargetContext";

/** A tile placed on a rule: the side holding it and its index among that side's tiles. */
export interface PlacedTile {
  readonly side: RuleSide;
  readonly tileIndex: number;
}

/**
 * An insertion point of a rule side: the place before the tile at `tileIndex`
 * of `side`, which is that side's end once `tileIndex` equals its tile count. A
 * placed tile taken out leaves the gap at its own index.
 */
export interface TileGap {
  readonly side: RuleSide;
  readonly tileIndex: number;
}

/**
 * Where an edit point sits relative to the placed tile it was opened on:
 * before that tile, in its place, or after it.
 */
export type EditPointPosition = "before" | "replace" | "after";

/** The edit point's positions in the order the pivot offers them. */
export const kEditPointPositions: readonly EditPointPosition[] = ["before", "replace", "after"];

/** How an edit-point position is armed: the target mode, and the tile index that mode addresses. */
export type EditPointArming =
  | { readonly mode: "append" }
  | { readonly mode: "insert"; readonly tileIndex: number }
  | { readonly mode: "replace"; readonly tileIndex: number };

/**
 * The arming for `position` on the tile at `anchorTileIndex` of a side holding
 * `tileCount` tiles. `after` the last tile is the side's end, which arms `append`.
 */
export function armEditPoint(position: EditPointPosition, anchorTileIndex: number, tileCount: number): EditPointArming {
  if (position === "replace") return { mode: "replace", tileIndex: anchorTileIndex };
  if (position === "before") return { mode: "insert", tileIndex: anchorTileIndex };
  const after = anchorTileIndex + 1;
  return after < tileCount ? { mode: "insert", tileIndex: after } : { mode: "append" };
}

/**
 * The position `arming` expresses for an edit point opened on the tile at
 * `anchorTileIndex`. An insert addressing the anchor reads as `before` and one
 * addressing the tile past it as `after`; an append reads as `after`, the
 * side's end.
 */
export function editPointPositionOf(
  arming: { readonly mode: ArmedTargetMode; readonly tileIndex?: number },
  anchorTileIndex: number
): EditPointPosition {
  if (arming.mode === "replace") return "replace";
  if (arming.mode === "append") return "after";
  return arming.tileIndex === anchorTileIndex ? "before" : "after";
}

/** The placed tile an edit point stands on, by its index on its side, and where the edit point sits relative to it. */
export interface TileMark {
  readonly tileIndex: number;
  readonly position: EditPointPosition;
}

/**
 * The mark of the gap before the tile at `gapIndex` on a side holding
 * `tileCount` tiles: the tile before the gap at `after`, or the first tile at
 * `before` for the gap ahead of it. Undefined for an empty side, which holds no
 * tile to mark.
 */
export function markAtGap(gapIndex: number, tileCount: number): TileMark | undefined {
  if (gapIndex > 0) return { tileIndex: gapIndex - 1, position: "after" };
  return tileCount > 0 ? { tileIndex: 0, position: "before" } : undefined;
}

/**
 * The mark a placement made at `arming` leaves on a side that now holds
 * `tileCount` tiles: the tile placed, at `replace` where it took another's
 * place and at `after` everywhere else.
 */
export function markAfterPlacement(arming: EditPointArming, tileCount: number): TileMark {
  if (arming.mode === "replace") return { tileIndex: arming.tileIndex, position: "replace" };
  return { tileIndex: arming.mode === "insert" ? arming.tileIndex : tileCount - 1, position: "after" };
}
