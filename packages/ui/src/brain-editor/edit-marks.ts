import type { ReadonlyList } from "@wendoo/core";
import { type IBrainRuleDef, type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import {
  BrainChangeKind,
  type BrainCommandHistory,
  type BrainDef,
  BrainEditOrigin,
  type TouchedTile,
} from "@wendoo/core/brain/model";
import type { PlacedTile } from "./edit-point";
import { EditPlacedLiteralCommand } from "./tile-menu-model";

/** What one rule holds: the ids of the tiles on each side, in the order they stand. */
export interface RuleSnapshot {
  readonly ruleId: string;
  /** Id of the rule it is nested under; absent at the top level. */
  readonly parentId?: string;
  readonly whenTileIds: readonly string[];
  readonly doTileIds: readonly string[];
}

/** What one page holds: its rules from top to bottom, each followed by the rules nested under it. */
export interface PageSnapshot {
  readonly pageId: string;
  readonly rules: readonly RuleSnapshot[];
}

/** A tile that did not stand in its place before the edit. */
export interface TilePlacedMark extends PlacedTile {
  readonly kind: "tile-placed";
  readonly ruleId: string;
  /** Id of the tile that was placed there. */
  readonly tileId: string;
}

/** A gap that one or more neighboring tiles left, with nothing placed in it. */
export interface TilesRemovedMark {
  readonly kind: "tiles-removed";
  readonly ruleId: string;
  readonly side: RuleSide;
  /** Index of the tile that follows the gap now, which is the side's tile count where none does. */
  readonly tileIndex: number;
  /** Id of the tile before the gap; absent at the start of the side. */
  readonly previousTileId?: string;
  /** Id of the tile after the gap; absent at the end of the side. */
  readonly nextTileId?: string;
}

/** A rule that is gone, along with every rule nested under it. */
export interface RuleRemovedMark {
  readonly kind: "rule-removed";
  readonly ruleId: string;
  /** The rule standing next to the place it left, and the edge of it facing that place; absent on a page left empty. */
  readonly neighbor?: { readonly ruleId: string; readonly edge: GapEdge };
}

/** The edge of an element a gap lies at: ahead of it or past it, in reading order. */
export type GapEdge = "before" | "after";

/** One thing an edit placed or removed, which the page points out for a moment. */
export type EditMark = TilePlacedMark | TilesRemovedMark | RuleRemovedMark;

/** What one edit placed and removed, and when. Each edit's marks are their own object. */
export interface EditMarks {
  readonly marks: readonly EditMark[];
  /** When the edit landed, on the `performance.now()` clock. */
  readonly landedAt: number;
}

/** How long after its edit a mark may still come into view and show, in milliseconds. */
const kEditMarkWaitMs = 1500;

/** How many milliseconds after `now` the marks of `edit` may still show; zero or less once that is over. */
export function editMarksWaitMs(edit: EditMarks, now: number): number {
  return edit.landedAt + kEditMarkWaitMs - now;
}

/** `edits` with `edit` added, and without those whose wait was over when it landed. */
export function addEditMarks(edits: readonly EditMarks[], edit: EditMarks): EditMarks[] {
  return [...edits.filter((earlier) => editMarksWaitMs(earlier, edit.landedAt) > 0), edit];
}

/** What became of one side of a rule: indexes among its tiles now. */
interface SideChange {
  /** The tiles that no earlier tile accounts for. */
  readonly placed: readonly number[];
  /** The tiles that follow a gap, or the tile count for a gap at the end. */
  readonly gaps: readonly number[];
}

/**
 * How `before` became `after`. The two lists are lined up on a longest run of
 * ids common to both in order, so a tile that only shifted is accounted for.
 * What lies between two tiles of that run was replaced when tiles both left and
 * arrived there, which counts as placed and leaves no gap. Where equal ids allow
 * several line-ups, the earliest of them are accounted for, and the last is the
 * one placed or removed.
 */
function compareSide(before: readonly string[], after: readonly string[]): SideChange {
  // common[i][j] is the length of the longest common run of before[i..] and after[j..].
  const common = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i][j] = before[i] === after[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const placed: number[] = [];
  const gaps: number[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    const [fromI, fromJ] = [i, j];
    while ((i < before.length || j < after.length) && before[i] !== after[j]) {
      if (j >= after.length || (i < before.length && common[i + 1][j] >= common[i][j + 1])) i++;
      else placed.push(j++);
    }
    if (i > fromI && j === fromJ) gaps.push(j);
    i++;
    j++;
  }
  return { placed, gaps };
}

/**
 * How `before` became `after` when one tile placed, replaced or removed at `at`
 * accounts for all of it, and undefined when none does.
 */
function changeAt(before: readonly string[], after: readonly string[], at: number): SideChange | undefined {
  const added = after.length - before.length;
  if (Math.abs(added) > 1 || (added === 0 && before[at] === after[at])) return undefined;
  const kept = before.filter((_, index) => index !== at || added > 0);
  const standing = after.filter((_, index) => index !== at || added < 0);
  if (kept.length !== standing.length || kept.some((tileId, index) => tileId !== standing[index])) return undefined;
  return added < 0 ? { placed: [], gaps: [at] } : { placed: [at], gaps: [] };
}

/**
 * The marks of the change from `before` to `after` on `side` of the rule
 * `ruleId`, read at the place `touched` names when it is on that side.
 */
function sideMarks(
  ruleId: string,
  side: RuleSide,
  before: readonly string[],
  after: readonly string[],
  touched: TouchedTile | undefined
): EditMark[] {
  const isTouched = touched?.ruleId === ruleId && touched.side === side;
  const { placed, gaps } =
    (isTouched ? changeAt(before, after, touched.tileIndex) : undefined) ?? compareSide(before, after);
  return [
    ...placed.map(
      (tileIndex): EditMark => ({ kind: "tile-placed", ruleId, side, tileIndex, tileId: after[tileIndex] })
    ),
    ...gaps.map(
      (tileIndex): EditMark => ({
        kind: "tiles-removed",
        ruleId,
        side,
        tileIndex,
        previousTileId: after[tileIndex - 1],
        nextTileId: after[tileIndex],
      })
    ),
  ];
}

/** The marks of the rules of `before` that `standing` no longer holds, leaving out those nested under another of them. */
function removedRuleMarks(before: PageSnapshot, standing: ReadonlySet<string>): EditMark[] {
  const { rules } = before;
  const stands = (rule: RuleSnapshot) => standing.has(rule.ruleId);
  const marks: EditMark[] = [];
  for (const [at, { ruleId, parentId }] of rules.entries()) {
    if (standing.has(ruleId) || (parentId !== undefined && !standing.has(parentId))) continue;
    const above = rules.slice(0, at).reverse().find(stands);
    const below = rules.slice(at + 1).find(stands);
    marks.push({
      kind: "rule-removed",
      ruleId,
      neighbor: above ? { ruleId: above.ruleId, edge: "after" } : below && { ruleId: below.ruleId, edge: "before" },
    });
  }
  return marks;
}

/**
 * What an edit that turned `before` into `after` placed and removed. Rules are
 * matched by id wherever they stand, and tiles by tile id, so a moved rule and a
 * tile replaced by one of the same id leave no mark. Every tile of a rule that
 * arrived is placed; a rule that is gone is one mark, whatever it held, and
 * none when its whole page is gone.
 *
 * @param touched The place of the one tile the edit acted on, where that is
 *   known, which settles which of several equal tiles is meant.
 */
export function findEditMarks(
  before: readonly PageSnapshot[],
  after: readonly PageSnapshot[],
  touched?: TouchedTile
): EditMark[] {
  const earlierRules = new Map(before.flatMap(({ rules }) => rules.map((rule) => [rule.ruleId, rule] as const)));
  const rulesNow = after.flatMap(({ rules }) => rules);
  const marks = rulesNow.flatMap(({ ruleId, whenTileIds, doTileIds }) => {
    const earlier = earlierRules.get(ruleId);
    return [
      ...sideMarks(ruleId, RuleSide.When, earlier?.whenTileIds ?? [], whenTileIds, touched),
      ...sideMarks(ruleId, RuleSide.Do, earlier?.doTileIds ?? [], doTileIds, touched),
    ];
  });
  const standing = new Set(rulesNow.map(({ ruleId }) => ruleId));
  const pagesNow = new Set(after.map(({ pageId }) => pageId));
  for (const page of before) {
    if (pagesNow.has(page.pageId)) marks.push(...removedRuleMarks(page, standing));
  }
  return marks;
}

/**
 * Whether what `mark` points out is still so: the tile stands where it was
 * placed, the same two tiles stand around the gap, or the rule is still gone.
 * `ruleById` finds a rule of the page showing the mark.
 */
export function editMarkHolds(mark: EditMark, ruleById: (ruleId: string) => IBrainRuleDef | undefined): boolean {
  const ruleDef = ruleById(mark.ruleId);
  if (mark.kind === "rule-removed") return ruleDef === undefined;
  if (ruleDef === undefined) return false;
  const tileIds = tileIdsOf(ruleDef.side(mark.side).tiles());
  if (mark.kind === "tile-placed") return tileIds[mark.tileIndex] === mark.tileId;
  return tileIds[mark.tileIndex - 1] === mark.previousTileId && tileIds[mark.tileIndex] === mark.nextTileId;
}

function tileIdsOf(tiles: ReadonlyList<IBrainTileDef>): string[] {
  return tiles.toArray().map((tileDef) => tileDef.tileId);
}

/** What every page of `brainDef` holds right now. */
function readPages(brainDef: BrainDef): PageSnapshot[] {
  return brainDef
    .pages()
    .toArray()
    .map((pageDef) => {
      const rules: RuleSnapshot[] = [];
      const readRule = (ruleDef: IBrainRuleDef, parentId?: string): void => {
        const ruleId = ruleDef.ruleId();
        rules.push({
          ruleId,
          parentId,
          whenTileIds: tileIdsOf(ruleDef.when().tiles()),
          doTileIds: tileIdsOf(ruleDef.do().tiles()),
        });
        for (const child of ruleDef.children().toArray()) readRule(child, ruleId);
      };
      for (const ruleDef of pageDef.children().toArray()) readRule(ruleDef);
      return { pageId: pageDef.pageId(), rules };
    });
}

/**
 * Report what each edit of `brainDef` made through `history` placed and removed,
 * on any page, to `onMarks`. A command joining an open batch reports as it runs.
 * An edit that does neither reports nothing.
 *
 * Reports from a microtask, comparing what the brain held before the running
 * code began editing with what it holds once that code is done. Changes run
 * under {@link BrainEditOrigin.Editor}, the taking back of an aborted batch, a
 * replacement of the whole brain, and an {@link EditPlacedLiteralCommand} leave
 * no mark.
 *
 * @returns A function that stops the reporting.
 */
export function watchEditMarks(
  history: BrainCommandHistory,
  brainDef: BrainDef,
  onMarks: (marks: readonly EditMark[]) => void
): () => void {
  let before = readPages(brainDef);
  // The place the edit due to be reported touched, unknown once another joins it.
  let touched: TouchedTile | undefined;
  let isReportDue = false;
  let isStopped = false;

  const report = () => {
    isReportDue = false;
    if (isStopped) return;
    const after = readPages(brainDef);
    const marks = findEditMarks(before, after, touched);
    before = after;
    if (marks.length > 0) onMarks(marks);
  };

  const stopHistory = history.onChange((origin, kind, command) => {
    if (
      origin === BrainEditOrigin.Editor ||
      kind === BrainChangeKind.Discard ||
      command instanceof EditPlacedLiteralCommand
    ) {
      before = readPages(brainDef);
      return;
    }
    if (command === undefined) return;
    touched = isReportDue ? undefined : command.touchedTile?.();
    if (isReportDue) return;
    isReportDue = true;
    queueMicrotask(report);
  });
  const stopBrain = brainDef.events().on("brain_changed", ({ what }) => {
    if (what === "brain_replaced") before = readPages(brainDef);
  });

  return () => {
    isStopped = true;
    stopHistory();
    stopBrain();
  };
}
