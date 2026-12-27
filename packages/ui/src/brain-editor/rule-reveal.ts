import { scrollAcrossTo, scrollDownTo } from "../scroll-into-scroller";
import type { TileRun } from "./EditedBrainContext";
import { ruleCard, tileBox, tileGapPlace } from "./rule-elements";

/**
 * One ask to bring a rule into view, and the tiles of it to show when it names
 * some. Each ask is its own object, so asking for the same rule again brings it
 * into view again.
 */
export interface RuleReveal {
  readonly ruleId: string;
  readonly tiles?: TileRun;
}

/**
 * How long a rule asked for without tiles waits before the view moves across to
 * its start, in milliseconds. It outlasts the step an assistant's batch replays
 * at, so a tile the next step places is what the view goes to.
 */
const kAcrossPauseMs = 250;

/** The asks already carried out, which a page rendered anew does not carry out again. */
const answeredReveals = new WeakSet<RuleReveal>();

/**
 * The elements of `card`, the card of the rule `ruleId` names, that show `run`:
 * the boxes of its tiles, or for a run of none, what stands on either side of
 * the gap.
 */
function runElements(card: Element, ruleId: string, { side, tileIndex, count }: TileRun): Element[] {
  if (count > 0) {
    const boxes = Array.from({ length: count }, (_, at) => tileBox(card, ruleId, side, tileIndex + at));
    return boxes.filter((box) => box !== null);
  }
  const beside = tileGapPlace(card, ruleId, side, tileIndex)?.element;
  const next = tileBox(card, ruleId, side, tileIndex);
  return [beside, next].filter((element) => element !== undefined && element !== null);
}

/**
 * Bring what `reveal` asks for into the view of `scroller`, on the next frame,
 * when the tiles just rendered have their final widths. The rule's card is
 * brought into view up or down, and its tiles across. A rule asked for without
 * tiles is brought across to its start after a pause. For a rule that is gone,
 * the one `neighborOf` names is shown.
 *
 * @returns A function that gives up whatever has not moved yet.
 */
export function showReveal(
  scroller: HTMLElement,
  reveal: RuleReveal,
  neighborOf: (ruleId: string) => string | undefined
): () => void {
  if (answeredReveals.has(reveal)) return () => {};
  const { ruleId, tiles } = reveal;
  let pause: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    answeredReveals.add(reveal);
    const card = ruleCard(scroller, ruleId) ?? ruleCard(scroller, neighborOf(ruleId) ?? "");
    if (card === null) return;
    scrollDownTo(scroller, card);
    const shown = tiles === undefined ? [] : runElements(card, ruleId, tiles);
    if (shown.length > 0) {
      scrollAcrossTo(scroller, shown, "whole");
      return;
    }
    pause = setTimeout(() => scrollAcrossTo(scroller, [card], "start"), kAcrossPauseMs);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(pause);
  };
}
