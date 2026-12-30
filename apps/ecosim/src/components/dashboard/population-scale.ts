/** The most of one creature a person can ask for, and the end of the scale. */
export const MAX_POPULATION = 100;

/** How many creatures Page Up and Page Down go by. */
const PAGE_STEP = 10;

/**
 * Where `count` stands on the scale of the populations, a share of its length
 * from 0 to 1. The scale is by square root, which gives small numbers more room.
 * A count past its end stands at the end.
 */
export function shareOf(count: number): number {
  return Math.sqrt(Math.min(count, MAX_POPULATION) / MAX_POPULATION);
}

/** The whole number of creatures nearest to `share` of the scale; the first or the last for a share outside it. */
export function countAt(share: number): number {
  const inside = Math.min(1, Math.max(0, share));
  return Math.round(inside * inside * MAX_POPULATION);
}

/** The number wanted after a press of `key` on the slider at `wanted`, or undefined for a key that does not set it. */
export function countAfterKey(key: string, wanted: number): number | undefined {
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return Math.min(wanted + 1, MAX_POPULATION);
    case "ArrowLeft":
    case "ArrowDown":
      return Math.max(wanted - 1, 0);
    case "PageUp":
      return Math.min(wanted + PAGE_STEP, MAX_POPULATION);
    case "PageDown":
      return Math.max(wanted - PAGE_STEP, 0);
    case "Home":
      return 0;
    case "End":
      return MAX_POPULATION;
    default:
      return undefined;
  }
}
