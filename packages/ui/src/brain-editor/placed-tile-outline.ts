import { kTileBoxAttribute } from "./BrainTile";
import { kPageGridCellAttribute, pageGridCellKey } from "./page-grid-model";
import { type PlacedRuleTile, placementWaitMs, type TilePlacement } from "./placed-tiles";

/** Attribute a tile's box carries while the outline of a newly placed tile fades on it. Valued empty. */
const kTilePlacedAttribute = "data-tile-placed";

/** Name of the keyframes in `ui.css` that fade the outline. */
const kTilePlacedAnimation = "brain-tile-placed";

/** The share of a tile that has to stand in view for its outline to start. */
const kShownShare = 0.5;

/** The tiles whose outline has started, which a page rendered anew does not start again. */
const shownTiles = new WeakSet<PlacedRuleTile>();

/**
 * Outline each tile of `placement` that `scroller` holds as soon as the tile
 * stands in its view, and give up on those that have not come into view shortly
 * after the edit. A tile `isStanding` denies by then is left out, and one
 * already outlined by another placement starts over.
 *
 * {@link endPlacedTileOutline} has to hear `scroller`'s `animationend` events,
 * which take each outline off again.
 *
 * @param isStanding Whether the rule still holds that tile at that place.
 * @returns A function that stops waiting for tiles to come into view.
 */
export function outlinePlacedTiles(
  scroller: HTMLElement,
  placement: TilePlacement,
  isStanding: (tile: PlacedRuleTile) => boolean
): () => void {
  const waitMs = placementWaitMs(placement, performance.now());
  if (waitMs <= 0) return () => {};

  const tilesByBox = new Map<Element, PlacedRuleTile>();
  const observer = new IntersectionObserver(
    (entries) => {
      const starting: Element[] = [];
      for (const { target: box, intersectionRatio } of entries) {
        if (intersectionRatio < kShownShare) continue;
        observer.unobserve(box);
        const tile = tilesByBox.get(box);
        if (tile === undefined || !isStanding(tile)) continue;
        shownTiles.add(tile);
        starting.push(box);
      }
      if (starting.length === 0) return;
      for (const box of starting) box.removeAttribute(kTilePlacedAttribute);
      // Reading a layout property settles the removal, so a fade still running
      // on one of these starts over.
      void scroller.offsetWidth;
      for (const box of starting) box.setAttribute(kTilePlacedAttribute, "");
    },
    { root: scroller, threshold: kShownShare }
  );

  const waiting = new Map<string, PlacedRuleTile>();
  for (const tile of placement.tiles) {
    if (!shownTiles.has(tile)) waiting.set(pageGridCellKey({ kind: "tile", ...tile }), tile);
  }
  for (const cell of scroller.querySelectorAll(`[${kPageGridCellAttribute}]`)) {
    const tile = waiting.get(cell.getAttribute(kPageGridCellAttribute) ?? "");
    const box = cell.closest(`[${kTileBoxAttribute}]`);
    if (tile === undefined || box === null) continue;
    tilesByBox.set(box, tile);
    observer.observe(box);
  }

  const giveUp = setTimeout(() => observer.disconnect(), waitMs);
  return () => {
    clearTimeout(giveUp);
    observer.disconnect();
  };
}

/** Take the outline off the tile whose fade `event` ends. Ignores every other animation. */
export function endPlacedTileOutline(event: { readonly animationName: string; readonly target: EventTarget }): void {
  if (event.animationName !== kTilePlacedAnimation || !(event.target instanceof Element)) return;
  event.target.removeAttribute(kTilePlacedAttribute);
}
