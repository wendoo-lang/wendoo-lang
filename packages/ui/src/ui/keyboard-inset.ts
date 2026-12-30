import { publishInset, withdrawInset } from "./surface-insets";

/**
 * Custom property published while at least one dialog is open: the height of
 * the layout viewport's bottom edge that the soft keyboard covers, written in
 * CSS pixels (`0px` when nothing is covered). Surfaces that must stay
 * reachable while the keyboard is up subtract it from their own geometry, and
 * carry it through `attachInsetSurface`.
 */
export const kKeyboardInsetVar = "--keyboard-inset";

/**
 * Custom property published beside {@link kKeyboardInsetVar}: how far down the
 * layout viewport the browser has panned to show a field above the soft
 * keyboard, in CSS pixels (`0px` when nothing is panned). That height is out of
 * sight at the top, so a surface that fills what is visible starts below it.
 */
export const kViewportPanVar = "--viewport-pan";

/**
 * The viewport measurements the published values are derived from, all in CSS pixels
 * except `scale`.
 */
export interface ViewportOcclusionMetrics {
  /** Layout viewport height, as `window.innerHeight` reports it. */
  layoutHeight: number;
  /** Visual viewport height, as `VisualViewport.height` reports it. */
  visualHeight: number;
  /** Distance from the layout viewport's top edge to the visual viewport's, as `VisualViewport.offsetTop` reports it. */
  offsetTop: number;
  /** Pinch-zoom factor, as `VisualViewport.scale` reports it; `1` when unzoomed. */
  scale: number;
}

/**
 * How much of the layout viewport's bottom edge nothing can reach, which on a
 * touch device is the soft keyboard. Returns `0` whenever the whole layout
 * viewport is reachable, and never a negative number.
 *
 * `visualHeight` shrinks under pinch-zoom as well as under a keyboard, so it
 * is scaled back into layout pixels before the comparison; a pinch-zoom alone
 * therefore reads `0`.
 */
export function keyboardInsetPx(metrics: ViewportOcclusionMetrics): number {
  const reachable = metrics.visualHeight * metrics.scale + metrics.offsetTop;
  const covered = metrics.layoutHeight - reachable;
  return covered > 0 ? covered : 0;
}

/**
 * How much of the layout viewport's top edge is panned out of sight because a
 * soft keyboard is up. Never more than the height the keyboard hides, so a pan
 * within a pinch-zoom alone reads `0`, as does an offset the browser still
 * reports once the keyboard is gone. What this and {@link keyboardInsetPx} leave
 * of the layout viewport is the height in sight.
 */
export function viewportPanPx(metrics: ViewportOcclusionMetrics): number {
  const hidden = metrics.layoutHeight - metrics.visualHeight * metrics.scale;
  return Math.max(0, Math.min(metrics.offsetTop, hidden));
}

/** Number of live subscriptions; the listeners are attached for the first and detached with the last. */
let subscriberCount = 0;

/** Removes the listeners attached for the first subscriber, or `null` when none are attached. */
let stopListening: (() => void) | null = null;

/** The measurements of the window now, or undefined where the browser has no `visualViewport`. */
export function readOcclusion(): ViewportOcclusionMetrics | undefined {
  const viewport = window.visualViewport;
  if (!viewport) return undefined;
  return {
    layoutHeight: window.innerHeight,
    visualHeight: viewport.height,
    offsetTop: viewport.offsetTop,
    scale: viewport.scale,
  };
}

/** Writes the current values onto every attached inset surface. */
function publishVisibleEdges(): void {
  const metrics = readOcclusion();
  if (metrics === undefined) return;
  publishInset(kKeyboardInsetVar, `${keyboardInsetPx(metrics)}px`);
  publishInset(kViewportPanVar, `${viewportPanPx(metrics)}px`);
}

/**
 * Publishes {@link kKeyboardInsetVar} and {@link kViewportPanVar} and keeps them
 * current from the visual viewport's own `resize` and `scroll` events. Returns the release function
 * for this subscription; the last release outstanding detaches the listeners
 * and removes the properties. Subscriptions nest, so a dialog opened over
 * another leaves them published until both have released.
 *
 * Does nothing in an environment with no `visualViewport`, where the properties
 * stay unset and every consumer falls back to `0px`.
 */
export function attachKeyboardInsetPublisher(): () => void {
  subscriberCount += 1;
  if (subscriberCount === 1) {
    const viewport = window.visualViewport;
    publishVisibleEdges();
    viewport?.addEventListener("resize", publishVisibleEdges);
    viewport?.addEventListener("scroll", publishVisibleEdges);
    stopListening = () => {
      viewport?.removeEventListener("resize", publishVisibleEdges);
      viewport?.removeEventListener("scroll", publishVisibleEdges);
    };
  }
  return () => {
    subscriberCount -= 1;
    if (subscriberCount > 0) return;
    stopListening?.();
    stopListening = null;
    withdrawInset(kKeyboardInsetVar);
    withdrawInset(kViewportPanVar);
  };
}
