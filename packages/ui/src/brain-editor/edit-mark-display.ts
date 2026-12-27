import { type EditMark, type EditMarks, editMarksWaitMs, type GapEdge } from "./edit-marks";
import { kRulesEndAttribute, ruleCard, tileBox, tileGapPlace } from "./rule-elements";

/** Attribute a tile's box carries while the outline of a placed tile fades on it. Valued empty. */
const kPlacedAttribute = "data-edit-placed";

/**
 * Attribute an element carries while the bar of a removal fades beside it,
 * valued by the edges the bar stands at, as a space-separated list of
 * {@link GapEdge}.
 */
const kGapAttribute = "data-edit-gap";

/** Name of the keyframes in `ui.css` that fade every mark. */
const kEditMarkAnimation = "brain-edit-mark";

/** The share of an element that has to stand in view for the mark on it to start. */
const kShownShare = 0.5;

/** The shares of an element coming into view at which it is looked at again. */
const kLookedAtShares = Array.from({ length: 21 }, (_, step) => step / 20);

/** The marks that have started, which a page rendered anew does not start again. */
const shownMarks = new WeakSet<EditMark>();

/** What a mark is painted on, and the edge its bar stands at, which an outline has none of. */
interface MarkPlace {
  readonly element: Element;
  readonly edge?: GapEdge;
}

/** Where `scroller` stands `mark`, or undefined where it holds nothing to paint it on. */
function markPlace(scroller: HTMLElement, mark: EditMark): MarkPlace | undefined {
  if (mark.kind === "rule-removed") {
    const { neighbor } = mark;
    // A mark naming no neighbor belongs to a page left empty, which stands no card.
    const element = neighbor
      ? ruleCard(scroller, neighbor.ruleId)
      : scroller.querySelector("[data-rule-id]") === null
        ? scroller.querySelector(`[${kRulesEndAttribute}]`)
        : null;
    return element === null ? undefined : { element, edge: neighbor?.edge ?? "before" };
  }
  const card = ruleCard(scroller, mark.ruleId);
  if (card === null) return undefined;
  if (mark.kind === "tiles-removed") return tileGapPlace(card, mark.ruleId, mark.side, mark.tileIndex);
  const element = tileBox(card, mark.ruleId, mark.side, mark.tileIndex);
  return element === null ? undefined : { element };
}

/**
 * Whether enough of an element is in view to start the mark on it: half its
 * height, and half its width too for a tile. The card of a long rule may be far
 * wider than the view.
 */
function isInView({ boundingClientRect: box, intersectionRect: seen, target }: IntersectionObserverEntry): boolean {
  if (seen.width === 0 || seen.height < box.height * kShownShare) return false;
  return target.hasAttribute("data-rule-id") || seen.width >= box.width * kShownShare;
}

/** Paint what `placesByElement` lists for each element, each mark from its beginning. */
function paint(scroller: HTMLElement, placesByElement: ReadonlyMap<Element, readonly MarkPlace[]>): void {
  const values: [Element, string, string][] = [];
  for (const [element, places] of placesByElement) {
    const edges = new Set(places.flatMap(({ edge }) => edge ?? []));
    if (edges.size > 0) values.push([element, kGapAttribute, [...edges].join(" ")]);
    if (places.some(({ edge }) => edge === undefined)) values.push([element, kPlacedAttribute, ""]);
  }
  for (const [element, attribute] of values) element.removeAttribute(attribute);
  // Reading a layout property settles the removal, so a fade still running on
  // one of these starts over.
  void scroller.offsetWidth;
  for (const [element, attribute, value] of values) element.setAttribute(attribute, value);
}

/**
 * Show each mark of `edit` that `scroller` holds as soon as its place stands in
 * view, and give up on those that have not come into view shortly after the
 * edit. A mark `holds` denies by then is left out, and one falling where
 * another is still fading takes its place.
 *
 * {@link endEditMark} has to hear `scroller`'s `animationend` events, which take
 * each mark off again.
 *
 * @returns A function that stops waiting for marks to come into view.
 */
export function showEditMarks(scroller: HTMLElement, edit: EditMarks, holds: (mark: EditMark) => boolean): () => void {
  const waitMs = editMarksWaitMs(edit, performance.now());
  if (waitMs <= 0) return () => {};

  const waiting = new Map<Element, { readonly mark: EditMark; readonly place: MarkPlace }[]>();
  for (const mark of edit.marks) {
    const place = shownMarks.has(mark) ? undefined : markPlace(scroller, mark);
    if (place === undefined) continue;
    waiting.set(place.element, [...(waiting.get(place.element) ?? []), { mark, place }]);
  }

  const observer = new IntersectionObserver(
    (entries) => {
      const starting = new Map<Element, MarkPlace[]>();
      for (const entry of entries) {
        if (!isInView(entry)) continue;
        observer.unobserve(entry.target);
        const held = (waiting.get(entry.target) ?? []).filter(({ mark }) => holds(mark));
        for (const { mark } of held) shownMarks.add(mark);
        if (held.length > 0)
          starting.set(
            entry.target,
            held.map(({ place }) => place)
          );
      }
      if (starting.size > 0) paint(scroller, starting);
    },
    { root: scroller, threshold: kLookedAtShares }
  );
  for (const element of waiting.keys()) observer.observe(element);

  const giveUp = setTimeout(() => observer.disconnect(), waitMs);
  return () => {
    clearTimeout(giveUp);
    observer.disconnect();
  };
}

/** Take off the mark whose fade `event` ends. Ignores every other animation. */
export function endEditMark(event: {
  readonly animationName: string;
  readonly pseudoElement: string;
  readonly target: EventTarget;
}): void {
  if (event.animationName !== kEditMarkAnimation || !(event.target instanceof Element)) return;
  event.target.removeAttribute(event.pseudoElement === "::before" ? kPlacedAttribute : kGapAttribute);
}
