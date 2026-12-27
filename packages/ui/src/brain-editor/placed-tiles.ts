import type { ReadonlyList } from "@wendoo/core";
import { type IBrainRuleDef, type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { BrainChangeKind, type BrainCommandHistory, type BrainDef, BrainEditOrigin } from "@wendoo/core/brain/model";
import type { PlacedTile } from "./edit-point";
import { EditPlacedLiteralCommand } from "./tile-menu-model";

/** The ids of the tiles on each side of one rule, in the order they stand. */
export interface RuleTileIds {
  readonly whenTileIds: readonly string[];
  readonly doTileIds: readonly string[];
}

/** What every rule of a brain holds, keyed by rule id. */
export type TileIdsByRule = ReadonlyMap<string, RuleTileIds>;

/** A placed tile named together with the rule holding it. */
export interface PlacedRuleTile extends PlacedTile {
  readonly ruleId: string;
  /** Id of the tile that was placed there. */
  readonly tileId: string;
}

/** How long after its edit a placed tile may still come into view and show its outline, in milliseconds. */
const kPlacedTileWaitMs = 1500;

/** The tiles one edit placed, and when it placed them. Each edit's placement is its own object. */
export interface TilePlacement {
  readonly tiles: readonly PlacedRuleTile[];
  /** When the edit landed, on the `performance.now()` clock. */
  readonly placedAt: number;
}

/** How many milliseconds after `now` the tiles of `placement` may still show; zero or less once that is over. */
export function placementWaitMs(placement: TilePlacement, now: number): number {
  return placement.placedAt + kPlacedTileWaitMs - now;
}

/** `placements` with `placement` added, and without those whose wait was over when it landed. */
export function addPlacement(placements: readonly TilePlacement[], placement: TilePlacement): TilePlacement[] {
  return [...placements.filter((earlier) => placementWaitMs(earlier, placement.placedAt) > 0), placement];
}

/**
 * The indexes of `after` that no tile of `before` accounts for. The two lists
 * are lined up on a longest run of ids common to both in order, so a tile that
 * only shifted is accounted for. Where equal ids allow several line-ups, the
 * earliest of them are accounted for and the last is the one placed.
 */
function placedIndexes(before: readonly string[], after: readonly string[]): number[] {
  // common[i][j] is the length of the longest common run of before[i..] and after[j..].
  const common = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i][j] = before[i] === after[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const placed: number[] = [];
  let i = 0;
  let j = 0;
  while (j < after.length) {
    if (i < before.length && before[i] === after[j]) {
      i++;
      j++;
    } else if (i < before.length && common[i + 1][j] >= common[i][j + 1]) {
      i++;
    } else {
      placed.push(j);
      j++;
    }
  }
  return placed;
}

const kNoTiles: RuleTileIds = { whenTileIds: [], doTileIds: [] };

/**
 * The tiles standing in `after` that did not stand in `before`: those that
 * joined a side of a rule, and every tile of a rule `before` does not hold.
 * Rules are matched by id wherever they stand, and tiles by tile id, so a moved
 * rule and a tile replaced by one of the same id place nothing.
 */
export function findPlacedTiles(before: TileIdsByRule, after: TileIdsByRule): PlacedRuleTile[] {
  const placed: PlacedRuleTile[] = [];
  for (const [ruleId, now] of after) {
    const then = before.get(ruleId) ?? kNoTiles;
    for (const tileIndex of placedIndexes(then.whenTileIds, now.whenTileIds)) {
      placed.push({ ruleId, side: RuleSide.When, tileIndex, tileId: now.whenTileIds[tileIndex] });
    }
    for (const tileIndex of placedIndexes(then.doTileIds, now.doTileIds)) {
      placed.push({ ruleId, side: RuleSide.Do, tileIndex, tileId: now.doTileIds[tileIndex] });
    }
  }
  return placed;
}

function tileIdsOf(tiles: ReadonlyList<IBrainTileDef>): string[] {
  return tiles.toArray().map((tileDef) => tileDef.tileId);
}

/** What every rule on every page of `brainDef` holds right now. */
function readTileIds(brainDef: BrainDef): TileIdsByRule {
  const out = new Map<string, RuleTileIds>();
  const readRule = (ruleDef: IBrainRuleDef): void => {
    out.set(ruleDef.ruleId(), {
      whenTileIds: tileIdsOf(ruleDef.when().tiles()),
      doTileIds: tileIdsOf(ruleDef.do().tiles()),
    });
    ruleDef.children().toArray().forEach(readRule);
  };
  for (const pageDef of brainDef.pages().toArray()) pageDef.children().toArray().forEach(readRule);
  return out;
}

/**
 * Report the tiles each edit of `brainDef` made through `history` placed, on
 * any page, to `onPlaced`. A command joining an open batch reports as it runs.
 * An edit that places no tile reports nothing.
 *
 * Reports from a microtask, comparing what the brain held before the running
 * code began editing with what it holds once that code is done. Changes run
 * under {@link BrainEditOrigin.Editor}, the restoring of an aborted batch, a
 * replacement of the whole brain, and an {@link EditPlacedLiteralCommand} that
 * is a history entry of its own place nothing.
 *
 * @returns A function that stops the reporting.
 */
export function watchPlacedTiles(
  history: BrainCommandHistory,
  brainDef: BrainDef,
  onPlaced: (tiles: readonly PlacedRuleTile[]) => void
): () => void {
  let before = readTileIds(brainDef);
  // The newest entry as of the last change, which is the one an undo takes back.
  let newestEntry = history.peekUndo();
  let isReportDue = false;
  let isStopped = false;

  const report = () => {
    isReportDue = false;
    if (isStopped) return;
    const after = readTileIds(brainDef);
    const placed = findPlacedTiles(before, after);
    before = after;
    if (placed.length > 0) onPlaced(placed);
  };

  /** Whether the change just made, of `kind`, ran, undid or redid an in-place edit of a literal. */
  const wasLiteralEdit = (kind: BrainChangeKind): boolean => {
    // The newest entry predates a batch that is still open.
    if (history.isBatchOpen()) return false;
    const entry = kind === BrainChangeKind.Undo ? newestEntry : history.peekUndo();
    newestEntry = history.peekUndo();
    return entry instanceof EditPlacedLiteralCommand;
  };

  const stopHistory = history.onChange((origin, kind) => {
    if (wasLiteralEdit(kind) || origin === BrainEditOrigin.Editor || kind === BrainChangeKind.Discard) {
      before = readTileIds(brainDef);
      return;
    }
    if (isReportDue) return;
    isReportDue = true;
    queueMicrotask(report);
  });
  const stopBrain = brainDef.events().on("brain_changed", ({ what }) => {
    if (what === "brain_replaced") before = readTileIds(brainDef);
  });

  return () => {
    isStopped = true;
    stopHistory();
    stopBrain();
  };
}
