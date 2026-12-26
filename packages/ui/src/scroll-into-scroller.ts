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
 * Bring the whole of `element` into the view of `scroller`, an ancestor of it,
 * moving nothing but `scroller`. An element taller than the view shows from its
 * top; one wider than it stays where it is while its left edge stands in the
 * first half of the view.
 */
export function scrollIntoScroller(scroller: HTMLElement, element: Element): void {
  const held = element.getBoundingClientRect();
  const box = scroller.getBoundingClientRect();
  const left = box.left + scroller.clientLeft;
  const top = box.top + scroller.clientTop;
  scroller.scrollBy(
    scrollDistance(
      { start: held.left - clearancePx, end: held.right + clearancePx },
      { start: left, end: left + scroller.clientWidth },
      scroller.clientWidth / 2
    ),
    scrollDistance(
      { start: held.top - clearancePx, end: held.bottom + clearancePx },
      { start: top, end: top + scroller.clientHeight },
      0
    )
  );
}
