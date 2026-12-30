/**
 * Pins the arithmetic of a pinch over the rules, and which events make one. A
 * pinch keeps the place of the rules that was under the fingers' middle there:
 * the place at `middle` is (scroll + middle) / zoom in the rules' own size.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { pinchedView, type RulesView, type ScreenPoint } from "./editor-zoom";
import { followPinches } from "./pinch-input";

const placeAt = ({ zoom, left, top }: RulesView, { x, y }: ScreenPoint) => ({
  x: (left + x) / zoom,
  y: (top + y) / zoom,
});

describe("the view a pinch makes", () => {
  const view: RulesView = { zoom: 1, left: 100, top: 400 };
  const began = { x: 200, y: 300 };

  const kCases = [
    { name: "fingers spread where they are", middle: began, spread: 1.5, zoom: 1.5 },
    { name: "fingers spread while they move", middle: { x: 150, y: 360 }, spread: 0.8, zoom: 0.8 },
    { name: "fingers move without spreading", middle: { x: 230, y: 250 }, spread: 1, zoom: 1 },
    { name: "a spread past the greatest zoom", middle: began, spread: 7, zoom: 3 },
    { name: "a spread past the least zoom", middle: began, spread: 0.1, zoom: 0.5 },
  ];
  for (const { name, middle, spread, zoom } of kCases) {
    test(`${name}: the place under the middle stays under it`, () => {
      const made = pinchedView(view, began, middle, spread);
      assert.equal(made.zoom, zoom);
      assert.deepEqual(placeAt(made, middle), placeAt(view, began));
    });
  }

  // The scroller holds the view at the end of its range. The pinch reckons from
  // where it began, so the fingers coming back bring the first view back.
  test("a scroll past an end is given as it is, and is undone by the way back", () => {
    const atStart: RulesView = { zoom: 1, left: 0, top: 0 };
    assert.deepEqual(pinchedView(atStart, began, began, 0.5), { zoom: 0.5, left: -100, top: -150 });
    assert.deepEqual(pinchedView(atStart, began, began, 1), atStart);
  });
});

describe("the events that make a pinch", () => {
  const g = globalThis as { PointerEvent?: unknown };
  const { PointerEvent: givenPointerEvent } = g;
  let area: EventTarget;
  let told: string[];
  let stop: () => void;

  /** Sends an event of `type` with `fields` to the area, and returns whether the browser's own answer was prevented. */
  const send = (type: string, fields: object): boolean => {
    const event = Object.assign(new Event(type, { cancelable: true }), fields);
    area.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const fingers = (...xs: number[]) => ({ touches: xs.map((x) => ({ target: area, clientX: x, clientY: 0 })) });
  const wheel = (ctrlKey: boolean) => ({ ctrlKey, deltaY: -5, deltaMode: 0, clientX: 10, clientY: 0, buttons: 0 });

  beforeEach(() => {
    g.PointerEvent = class extends Event {
      readonly pointerId: number;
      constructor(type: string, init: { pointerId: number }) {
        super(type);
        this.pointerId = init.pointerId;
      }
    };
    area = Object.assign(new EventTarget(), { contains: (target: unknown) => target === area });
    told = [];
    stop = followPinches(area as HTMLElement, {
      begin: ({ x }) => told.push(`begin ${x}`),
      move: ({ x }, spread) => {
        told.push(`move ${x} ${spread.toFixed(2)}`);
        return spread;
      },
      end: () => told.push("end"),
    });
  });
  afterEach(() => {
    stop();
    g.PointerEvent = givenPointerEvent;
  });

  test("one finger is the browser's", () => {
    assert.equal(send("touchstart", fingers(0)), false);
    assert.equal(send("touchmove", fingers(20)), false);
    assert.equal(send("touchend", fingers()), false);
    assert.deepEqual(told, []);
  });

  test("two fingers pinch, and the one left goes on from where it is", () => {
    send("touchstart", fingers(0));
    assert.equal(send("touchstart", fingers(0, 100)), true);
    assert.equal(send("touchmove", fingers(0, 200)), true);
    send("touchend", fingers(200));
    send("touchmove", fingers(210));
    // Prevented, so that the lifted finger clicks nothing.
    assert.equal(send("touchend", fingers()), true);
    assert.deepEqual(told, ["begin 50", "move 100 2.00", "begin 200", "move 210 1.00", "end"]);
  });

  // A drag, a long press and the like end at a `pointercancel`, as they do where the browser takes a touch over.
  test("a second finger cancels what each finger has pressed", () => {
    const canceled: number[] = [];
    area.addEventListener("pointercancel", (event) => canceled.push((event as PointerEvent).pointerId));
    send("pointerdown", { pointerId: 7, isPrimary: true, pointerType: "touch" });
    send("touchstart", fingers(0));
    assert.deepEqual(canceled, []);
    send("pointerdown", { pointerId: 8, isPrimary: false, pointerType: "touch" });
    send("touchstart", fingers(0, 100));
    assert.deepEqual(canceled, [7, 8]);
  });

  test("a wheel pinches with Ctrl alone, and a plain turn ends the pinch", () => {
    assert.equal(send("wheel", wheel(false)), false);
    assert.deepEqual(told, []);
    assert.equal(send("wheel", wheel(true)), true);
    assert.equal(send("wheel", wheel(false)), false);
    assert.deepEqual(told, ["begin 10", "move 10 1.05", "end"]);
  });

  test("gesture events pinch where no finger touches the screen", () => {
    assert.equal(send("gesturestart", { scale: 1, clientX: 5, clientY: 0 }), true);
    send("gesturechange", { scale: 2, clientX: 5, clientY: 0 });
    send("gestureend", { scale: 2, clientX: 5, clientY: 0 });
    assert.deepEqual(told, ["begin 5", "move 5 2.00", "end"]);
  });

  // Safari on a touch screen sends both kinds for the same fingers.
  test("gesture events beside touches add nothing", () => {
    send("touchstart", fingers(0, 100));
    assert.equal(send("gesturestart", { scale: 1, clientX: 50, clientY: 0 }), true);
    assert.equal(send("gesturechange", { scale: 2, clientX: 50, clientY: 0 }), true);
    assert.deepEqual(told, ["begin 50"]);
  });
});
