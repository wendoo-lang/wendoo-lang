import { type ScreenPoint, wheelSpread } from "./editor-zoom";

/** How long after its last wheel event a pinch on a trackpad is over, in milliseconds. */
const kWheelRestMs = 150;

/** What follows a pinch. Points are in the coordinates of the window. */
export interface PinchFollower {
  /** A pinch begins around `middle`, or goes on from there with other fingers. */
  begin(middle: ScreenPoint): void;
  /**
   * The middle of the pinch is at `middle` and its fingers `spread` times as far
   * apart as at the latest {@link begin}. Returns the spread that was taken up,
   * which is less at an end of the range.
   */
  move(middle: ScreenPoint, spread: number): number;
  /** The pinch is over. */
  end(): void;
}

/** The event Safari sends for a pinch. */
interface GestureEvent extends Event {
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
}

const pointOf = ({ clientX, clientY }: { clientX: number; clientY: number }): ScreenPoint => ({
  x: clientX,
  y: clientY,
});

/** The middle of the first two of `fingers`, and how far apart they are; of one finger, where it is. */
function readFingers([first, second = first]: readonly Touch[]): { middle: ScreenPoint; distance: number } {
  const [a, b] = [pointOf(first), pointOf(second)];
  return {
    middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

/**
 * Tell `follower` of every pinch over `area`: two fingers on a touch screen, a
 * wheel event with Ctrl, which is what most browsers send for a trackpad, and
 * the gesture events of Safari. The browser does nothing of its own with them.
 *
 * A second finger landing cancels what the first has pressed, as the browser
 * does where it takes a touch over to scroll: each pressed element is sent a
 * `pointercancel`. A finger left after the other is lifted goes on moving the
 * rules, until it is lifted too.
 *
 * @returns A function that stops listening, ending a pinch under way.
 */
export function followPinches(area: HTMLElement, follower: PinchFollower): () => void {
  let running: "touch" | "wheel" | "gesture" | undefined;
  const end = () => {
    if (running === undefined) return;
    running = undefined;
    follower.end();
  };
  const prevent = (event: Event) => {
    if (event.cancelable) event.preventDefault();
  };

  const presses = new Map<number, { readonly target: EventTarget; readonly pointerType: string }>();
  const cancelPresses = () => {
    for (const [pointerId, { target, pointerType }] of [...presses]) {
      target.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId, pointerType }));
    }
    presses.clear();
  };
  const handlePointerDown = (event: PointerEvent) => {
    if (running === "wheel") end();
    if (event.isPrimary) presses.clear();
    if (event.target !== null) presses.set(event.pointerId, { target: event.target, pointerType: event.pointerType });
  };
  const handlePointerEnd = (event: PointerEvent) => {
    presses.delete(event.pointerId);
  };

  /** Every finger on the screen. Safari on a touch screen sends gesture events beside the touches. */
  let touchCount = 0;
  let beganApart = 1;
  const fingersOn = (event: TouchEvent) => [...event.touches].filter((touch) => area.contains(touch.target as Node));
  const beginFrom = (fingers: readonly Touch[]) => {
    const { middle, distance } = readFingers(fingers);
    beganApart = distance;
    running = "touch";
    follower.begin(middle);
  };
  const handleTouchStart = (event: TouchEvent) => {
    touchCount = event.touches.length;
    // A touch whose element left the page is never reported as lifted.
    if (touchCount === 1) end();
    const fingers = fingersOn(event);
    if (fingers.length < 2) return;
    prevent(event);
    cancelPresses();
    beginFrom(fingers);
  };
  const handleTouchMove = (event: TouchEvent) => {
    if (running !== "touch") return;
    prevent(event);
    const fingers = fingersOn(event);
    if (fingers.length === 0) return;
    const { middle, distance } = readFingers(fingers);
    follower.move(middle, distance / beganApart);
  };
  const handleTouchEnd = (event: TouchEvent) => {
    touchCount = event.touches.length;
    if (running !== "touch") return;
    prevent(event);
    const fingers = fingersOn(event);
    if (fingers.length === 0) end();
    else beginFrom(fingers);
  };

  let wheelRest: ReturnType<typeof setTimeout> | undefined;
  let wheelAt: ScreenPoint = { x: 0, y: 0 };
  let spread = 1;
  const handleWheel = (event: WheelEvent) => {
    if (!event.ctrlKey) {
      if (running === "wheel") end();
      return;
    }
    prevent(event);
    if (running === "touch" || running === "gesture") return;
    const at = pointOf(event);
    if (running === undefined || at.x !== wheelAt.x || at.y !== wheelAt.y) {
      if (event.buttons !== 0) cancelPresses();
      running = "wheel";
      wheelAt = at;
      spread = 1;
      follower.begin(at);
    }
    spread = follower.move(at, spread * wheelSpread(event));
    clearTimeout(wheelRest);
    wheelRest = setTimeout(() => {
      if (running === "wheel") end();
    }, kWheelRestMs);
  };

  const handleGesture = (event: Event) => {
    prevent(event);
    if (touchCount > 0) return;
    const gesture = event as GestureEvent;
    if (event.type === "gesturestart") {
      end();
      running = "gesture";
      follower.begin(pointOf(gesture));
    } else if (running === "gesture") {
      if (event.type === "gesturechange") follower.move(pointOf(gesture), gesture.scale);
      else end();
    }
  };

  const listening = new AbortController();
  const { signal } = listening;
  const active = { passive: false, signal } as const;
  area.addEventListener("pointerdown", handlePointerDown, { capture: true, signal });
  area.addEventListener("pointerup", handlePointerEnd, { signal });
  area.addEventListener("pointercancel", handlePointerEnd, { signal });
  area.addEventListener("touchstart", handleTouchStart, active);
  area.addEventListener("touchmove", handleTouchMove, active);
  area.addEventListener("touchend", handleTouchEnd, active);
  area.addEventListener("touchcancel", handleTouchEnd, active);
  area.addEventListener("wheel", handleWheel, active);
  for (const type of ["gesturestart", "gesturechange", "gestureend"])
    area.addEventListener(type, handleGesture, active);
  return () => {
    listening.abort();
    clearTimeout(wheelRest);
    end();
  };
}
