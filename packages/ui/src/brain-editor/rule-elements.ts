import type { RuleSide } from "@wendoo/core/brain";
import type { GapEdge } from "./edit-marks";
import { kPageGridCellAttribute, pageGridCellKey } from "./page-grid-model";

/** Attribute marking the box around a tile's button, which its badges stand on. Valued empty. */
export const kTileBoxAttribute = "data-tile-box";

/**
 * Attribute marking what is lit, valued empty: the marked tile, the card of the
 * rule holding the selection, and the number of a marked rule.
 */
export const kLitAttribute = "data-lit";

/** Attribute marking a panel behind the tiles of a side that belong together. Valued empty. */
export const kAssociationPanelAttribute = "data-association-panel";

/** Attribute marking the box that follows the last tile of a rule's side, valued by the side. */
export const kSideEndAttribute = "data-side-end";

/** Attribute marking the box that follows the last rule of a page. Valued empty. */
export const kRulesEndAttribute = "data-rules-end";

/**
 * Attribute marking a menu or a dialog that a control of the rules opens, valued
 * empty. A portal stands it outside the rules' subtree. A press or a key in it is
 * the popup's own and never lets a marked rule go.
 */
export const kEditorPopupAttribute = "data-editor-popup";

/** Attribute marking the rule bar, valued empty. */
export const kRuleBarAttribute = "data-rule-bar";

/** An element standing beside a gap, and the edge of it the gap lies at. */
export interface GapPlace {
  readonly element: Element;
  readonly edge: GapEdge;
}

/** The card `scroller` stands for the rule `ruleId`, or null where it stands none. */
export function ruleCard(scroller: Element, ruleId: string): Element | null {
  return scroller.querySelector(`[data-rule-id="${ruleId}"]`);
}

/** The box of the tile at `tileIndex` of `side` that `card`, the card of the rule `ruleId`, stands. */
export function tileBox(card: Element, ruleId: string, side: RuleSide, tileIndex: number): Element | null {
  const key = pageGridCellKey({ kind: "tile", ruleId, side, tileIndex });
  return card.querySelector(`[${kPageGridCellAttribute}="${key}"]`)?.closest(`[${kTileBoxAttribute}]`) ?? null;
}

/**
 * Where on `card` the gap ahead of `tileIndex` of `side` lies: past the tile
 * before it, or at the start of a side ahead of its first tile, or of its end
 * where it holds none.
 */
export function tileGapPlace(card: Element, ruleId: string, side: RuleSide, tileIndex: number): GapPlace | undefined {
  const previous = tileIndex > 0 ? tileBox(card, ruleId, side, tileIndex - 1) : null;
  if (previous !== null) return { element: previous, edge: "after" };
  const next = tileBox(card, ruleId, side, tileIndex) ?? card.querySelector(`[${kSideEndAttribute}="${side}"]`);
  return next === null ? undefined : { element: next, edge: "before" };
}
