/** The least and the greatest zoom of the rules, 1 being their own size. */
export const kZoomRange = { min: 0.5, max: 3 } as const;

/** The zooms the menu steps through, in percent. */
const kZoomStops = [50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300] as const;

/** `zoom` in whole percent, as it is shown. */
export function zoomPercent(zoom: number): number {
  return Math.round(zoom * 100);
}

/**
 * The zoom one step `out` of or `in` from `zoom`, which need not be a stop
 * itself. Undefined where there is none further.
 */
export function steppedZoom(zoom: number, direction: "out" | "in"): number | undefined {
  const percent = zoomPercent(zoom);
  const stop =
    direction === "in"
      ? kZoomStops.find((candidate) => candidate > percent)
      : [...kZoomStops].reverse().find((candidate) => candidate < percent);
  return stop === undefined ? undefined : stop / 100;
}
