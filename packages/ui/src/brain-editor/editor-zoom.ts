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

/** A place on the screen or in an area of it, in CSS pixels. */
export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

/** The zoom of the rules and how far they are scrolled, in CSS pixels of the screen. */
export interface RulesView {
  readonly zoom: number;
  readonly left: number;
  readonly top: number;
}

/**
 * What a pinch makes of `view`, in which it began at `began`: the rules `spread`
 * times as large, within {@link kZoomRange}, and scrolled so that what stood at
 * `began` stands at `middle`. Both points are measured from the top left corner
 * of the area the rules scroll in. The scroll may lie past an end of the range.
 */
export function pinchedView(view: RulesView, began: ScreenPoint, middle: ScreenPoint, spread: number): RulesView {
  const zoom = Math.min(kZoomRange.max, Math.max(kZoomRange.min, view.zoom * spread));
  const growth = zoom / view.zoom;
  return { zoom, left: (view.left + began.x) * growth - middle.x, top: (view.top + began.y) * growth - middle.y };
}

/** The greatest change of one wheel event, so that a notch of a mouse wheel is a step and not a leap. */
const kWheelDeltaMost = 20;

/** Pixels in a line of a wheel that turns by lines. */
const kWheelLine = 16;

/**
 * How many times as large a wheel event of a pinch makes what it turns over.
 * Browsers report a pinch on a trackpad as -100 times the logarithm of that.
 */
export function wheelSpread({ deltaY, deltaMode }: Pick<WheelEvent, "deltaY" | "deltaMode">): number {
  const pixels = deltaMode === 0 ? deltaY : deltaY * kWheelLine;
  return Math.exp(-Math.min(kWheelDeltaMost, Math.max(-kWheelDeltaMost, pixels)) / 100);
}

/** The style that shows the column of the rules at `zoom`, no smaller than the area it scrolls in. */
export function rulesLayerStyle(zoom: number) {
  return { transform: `scale(${zoom})`, minWidth: `${100 / zoom}%`, minHeight: `${100 / zoom}%` };
}

/**
 * The height of the room kept at the end of the column of the rules at `zoom`,
 * as it is laid out there: seen, it is `dockHeight` pixels of the screen high, or
 * `panelHeight`, a CSS length, where that is more.
 */
export function endRoomHeight(dockHeight: number, panelHeight: string | undefined, zoom: number): string {
  return panelHeight === undefined ? `${dockHeight / zoom}px` : `calc(max(${dockHeight}px, ${panelHeight}) / ${zoom})`;
}
