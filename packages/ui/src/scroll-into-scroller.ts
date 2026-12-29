/** Pixels kept clear between what is brought into view and the edge it is brought in from. */
const clearancePx = 8;

/** A stretch of one axis, in pixels. */
export interface Stretch {
  readonly start: number;
  readonly end: number;
}

/**
 * How far to scroll along one axis so that `held` stands within `view`, moving
 * as little as that takes. What is longer than the view has its start brought to
 * the view's, unless that start stands within `startRoom` pixels of it already.
 */
export function scrollDistance(held: Stretch, view: Stretch, startRoom: number): number {
  const beyondStart = held.start - view.start;
  if (beyondStart < 0) return beyondStart;
  if (held.end - held.start <= view.end - view.start) return Math.max(0, held.end - view.end);
  return beyondStart <= startRoom ? 0 : beyondStart;
}

/**
 * How far down `scroller` has to scroll for the whole of `element`, or its top,
 * to stand in view, clear of what `scroller` keeps free at its bottom edge by a
 * `scroll-padding-bottom`.
 */
function distanceDown(scroller: HTMLElement, element: Element): number {
  const held = element.getBoundingClientRect();
  const top = scroller.getBoundingClientRect().top + scroller.clientTop;
  const covered = Number.parseFloat(getComputedStyle(scroller).scrollPaddingBottom) || 0;
  return scrollDistance(
    { start: held.top - clearancePx, end: held.bottom + clearancePx },
    { start: top, end: top + scroller.clientHeight - covered },
    0
  );
}

/**
 * Bring the whole of `element` into the view of `scroller`, an ancestor of it,
 * moving nothing but `scroller`. An element taller than the view shows from its
 * top; one wider than it stays where it is while its left edge stands in the
 * first half of the view.
 */
export function scrollIntoScroller(scroller: HTMLElement, element: Element): void {
  const held = element.getBoundingClientRect();
  const box = scroller.getBoundingClientRect();
  const left = box.left + scroller.clientLeft;
  scroller.scrollBy(
    scrollDistance(
      { start: held.left - clearancePx, end: held.right + clearancePx },
      { start: left, end: left + scroller.clientWidth },
      scroller.clientWidth / 2
    ),
    distanceDown(scroller, element)
  );
}

/** Pixels kept clear beside what {@link scrollAcrossTo} brings into view. */
const acrossClearancePx = 16;

/**
 * How much of something has to be in view: all of it, or no more than its start
 * where it is longer than the view.
 */
export type AcrossNeed = "whole" | "start";

/**
 * The offset to scroll a view of `viewLength` to so that `held` stands in it,
 * the view standing at `offset` now. Offsets and `held` are measured from the
 * start of what scrolls.
 *
 * With `need` at `"whole"`, a view already showing all of `held` stays where it
 * is, and what is longer than the view shows from its start. With `"start"`, a
 * longer one may start anywhere in the first half of the view. A view that has
 * to move, and one that needs only a start, goes back to offset 0 where that
 * shows what is needed; otherwise it moves as little as it takes.
 */
export function acrossOffset(held: Stretch, viewLength: number, offset: number, need: AcrossNeed): number {
  const startRoom = need === "start" ? viewLength / 2 : 0;
  const distance = scrollDistance(held, { start: offset, end: offset + viewLength }, startRoom);
  if (need === "whole" && distance === 0) return offset;
  const isShownFromStart = scrollDistance(held, { start: 0, end: viewLength }, startRoom) === 0;
  return isShownFromStart ? 0 : offset + distance;
}

/** Bring `element` into the view of `scroller`, an ancestor of it, up or down alone, as {@link scrollIntoScroller} does. */
export function scrollDownTo(scroller: HTMLElement, element: Element): void {
  scroller.scrollBy(0, distanceDown(scroller, element));
}

/**
 * Bring `elements`, which stand side by side in order, into the view of
 * `scroller`, an ancestor of them, sideways alone, by {@link acrossOffset}.
 * Does nothing for an empty list.
 */
export function scrollAcrossTo(scroller: HTMLElement, elements: readonly Element[], need: AcrossNeed): void {
  if (elements.length === 0) return;
  const origin = scroller.getBoundingClientRect().left + scroller.clientLeft - scroller.scrollLeft;
  const start = elements[0].getBoundingClientRect().left - origin - acrossClearancePx;
  const end = elements[elements.length - 1].getBoundingClientRect().right - origin + acrossClearancePx;
  const left = acrossOffset({ start: Math.max(0, start), end }, scroller.clientWidth, scroller.scrollLeft, need);
  if (left !== scroller.scrollLeft) scroller.scrollTo({ left });
}

/**
 * Bring `row` into the view of `scroller` up or down, and `cell`, which stands in
 * it, sideways, in one movement that goes no further than it has to.
 */
export function scrollCellIntoScroller(scroller: HTMLElement, row: Element, cell: Element): void {
  const held = cell.getBoundingClientRect();
  const left = scroller.getBoundingClientRect().left + scroller.clientLeft;
  const across = scrollDistance(
    { start: held.left - acrossClearancePx, end: held.right + acrossClearancePx },
    { start: left, end: left + scroller.clientWidth },
    0
  );
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  scroller.scrollBy({ left: across, top: distanceDown(scroller, row), behavior });
}
