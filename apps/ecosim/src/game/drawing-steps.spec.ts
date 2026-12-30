/**
 * How the world is drawn follows from the times of the frames alone, so these
 * cases make the times up. A made-up machine has a screen that refreshes at a
 * fixed rate, and takes some time over each drawing, which depends on the
 * effort. It begins the next drawing once one is done, and each is seen at the
 * first refresh after that, so a machine that takes 25 ms over a drawing gives
 * a 60 Hz screen a new one after 33 ms and after 17 ms in turn.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type DrawingConditions, type DrawingEffort, DrawingSteps } from "./drawing-steps";

const FULL: DrawingEffort = { mostDensity: Number.POSITIVE_INFINITY, isHalfRate: false };
const HALF: DrawingEffort = { mostDensity: Number.POSITIVE_INFINITY, isHalfRate: true };
const capped = (mostDensity: number): DrawingEffort => ({ mostDensity, isHalfRate: false });

/** The conditions of a canvas with two pixels to a world pixel, and with one. */
const FINE: DrawingConditions = { density: 2, load: "project" };
const PLAIN: DrawingConditions = { density: 1, load: "project" };

/** Time in ms over a drawing at an effort. */
type Cost = (effort: DrawingEffort) => number;

/** A machine whose time goes to the pixels: `most` ms for a canvas of density 2. */
const byPixels =
  (most: number): Cost =>
  ({ mostDensity }) =>
    most * (Math.min(mostDensity, 2) / 2) ** 2;

/** A machine and the steps it goes by, from the moment its world has loaded. */
class Machine {
  readonly steps = new DrawingSteps();
  /** Each change of effort, and the second it came at. */
  readonly changes: { readonly second: number; readonly effort: DrawingEffort }[] = [];
  private time = 0;
  /** When the machine is done with the drawing under way. */
  private doneAt = 0;

  constructor(
    private readonly hz: number,
    public cost: Cost,
    public conditions: DrawingConditions = FINE
  ) {}

  get second(): number {
    return this.time / 1000;
  }

  run(seconds: number): this {
    const refresh = 1000 / this.hz;
    const until = this.time + 1000 * seconds;
    while (this.time < until) {
      const before = this.steps.effort;
      this.steps.addFrame(this.time, this.conditions);
      const effort = this.steps.effort;
      if (effort.mostDensity !== before.mostDensity || effort.isHalfRate !== before.isHalfRate) {
        this.changes.push({ second: this.second, effort });
      }
      this.doneAt = Math.max(this.doneAt, this.time) + this.cost(effort);
      let next = this.time + refresh;
      while (next < this.doneAt - refresh || (effort.isHalfRate && next < this.time + 26)) next += refresh;
      this.time = next;
    }
    return this;
  }

  /** Have no frame come for `ms`. */
  stall(ms: number): this {
    this.time += ms;
    this.doneAt = this.time;
    return this;
  }

  efforts(): DrawingEffort[] {
    return this.changes.map(({ effort }) => effort);
  }
}

describe("the effort a world is drawn with", () => {
  for (const hz of [50, 60, 75, 120, 144]) {
    test(`stays full on a ${hz} Hz screen that gets every frame`, () => {
      assert.deepEqual(new Machine(hz, () => 1).run(600).changes, []);
    });
  }

  test("stays full on a 120 Hz screen that gets 60 frames a second", () => {
    assert.deepEqual(new Machine(120, () => 16).run(600).changes, []);
  });

  test("stays full through hiccups, and through a page that is hidden and comes back", () => {
    const machine = new Machine(60, () => 5);
    for (let i = 0; i < 20; i++) machine.run(5).stall(400).run(2).stall(30_000);
    assert.deepEqual(machine.changes, []);
  });

  test("stays full while the first seconds of a world are slow", () => {
    const machine = new Machine(60, () => 40).run(4);
    machine.cost = () => 5;
    assert.deepEqual(machine.run(60).changes, []);
  });

  test("goes down step by step until frames come in time, and no further", () => {
    const oneStep = new Machine(60, byPixels(28)).run(30);
    assert.deepEqual(oneStep.efforts(), [capped(1.5)]);
    assert.ok(oneStep.changes[0]!.second < 10);
    assert.deepEqual(new Machine(60, byPixels(50)).run(30).efforts(), [capped(1.5), capped(1)]);
  });

  test("goes to 30 drawings a second last, and only where the frames came unevenly", () => {
    const slow = new Machine(60, (effort) => 13 + byPixels(48)(effort)).run(40);
    assert.deepEqual(slow.efforts(), [capped(1.5), capped(1), { mostDensity: 1, isHalfRate: true }]);
    // A 40 Hz screen that gets every frame.
    assert.deepEqual(new Machine(40, () => 5, PLAIN).run(60).changes, []);
    // Fewer than 30 frames a second as it is.
    assert.deepEqual(new Machine(60, () => 45, PLAIN).run(60).changes, []);
  });

  test("passes over a step that would leave the canvas about as it is", () => {
    const cost = ({ mostDensity }: DrawingEffort) => 28 * Math.min(mostDensity, 1.6) ** 2 - 20;
    const machine = new Machine(60, cost, { density: 1.6, load: "project" }).run(30);
    assert.deepEqual(machine.efforts(), [capped(1)]);
    assert.deepEqual(new Machine(60, () => 25, PLAIN).run(30).efforts(), [HALF]);
  });

  test("takes a step back that does not help, and does not try it again under the same conditions", () => {
    // The processor is the limit.
    const machine = new Machine(60, () => 45).run(3600);
    assert.deepEqual(machine.efforts(), [capped(1.5), FULL]);
    const [down, back] = machine.changes;
    assert.ok(back!.second - down!.second < 5);
  });

  test("takes back half the rate where that does not make the frames even", () => {
    let drawings = 0;
    // Every fourth drawing takes longer than two refreshes at any rate.
    const machine = new Machine(60, () => (drawings++ % 4 ? 5 : 75), PLAIN).run(600);
    assert.deepEqual(machine.efforts(), [HALF, FULL]);
  });

  test("is full again on a browser that gives 30 frames a second", () => {
    const machine = new Machine(30, () => 1).run(3600);
    assert.deepEqual(machine.efforts(), [capped(1.5), FULL]);
    assert.deepEqual(new Machine(30, () => 1, PLAIN).run(3600).changes, []);
  });

  test("tries a step in vain more and more rarely, however often the conditions change", () => {
    const machine = new Machine(30, () => 1);
    for (let i = 0; i < 120; i++) {
      machine.conditions = { density: 2, load: i % 2 ? "editor" : "project" };
      machine.run(30);
    }
    const tries = machine.changes.filter(({ effort }) => effort.mostDensity === 1.5).map(({ second }) => second);
    // One more comes of a trial cut short by a change, which proves nothing.
    assert.ok(tries.length <= 8, `${tries}`);
    const waits = tries.slice(1, 6).map((second, i) => second - tries[i]!);
    // From 1 minute to 16.
    for (const [i, minutes] of [1, 2, 4, 8, 16].entries()) assert.ok(waits[i]! >= 60 * minutes, `${waits}`);
  });

  test("goes up again step by step once the machine keeps up", () => {
    const machine = new Machine(60, byPixels(50)).run(30);
    machine.cost = byPixels(10);
    machine.run(200);
    assert.deepEqual(machine.efforts().slice(2), [capped(1.5), FULL]);
  });

  test("tries a step up soon after the conditions have changed", () => {
    const machine = new Machine(60, byPixels(28)).run(35);
    assert.deepEqual(machine.efforts(), [capped(1.5)]);
    machine.conditions = { density: 2, load: "smaller" };
    machine.cost = byPixels(10);
    machine.run(10);
    assert.deepEqual(machine.efforts(), [capped(1.5), FULL]);
  });

  test("drops a trial in which the conditions change, and begins anew", () => {
    const machine = new Machine(60, byPixels(28));
    while (machine.changes.length === 0) machine.run(0.1);
    machine.conditions = { density: 2, load: "editor" };
    machine.run(20);
    assert.deepEqual(machine.efforts(), [capped(1.5), FULL, capped(1.5)]);
  });

  test("does not go up and down all the time on a machine too slow for more", () => {
    const machine = new Machine(60, byPixels(28)).run(4 * 3600);
    const ups = machine.changes.filter(({ effort }) => effort.mostDensity > 1.5).map(({ second }) => second);
    // After 1, 2, 4 and 8 minutes, and then every 16.
    assert.ok(ups.length <= 4 + (4 * 60) / 16, `${ups.length} times`);
    assert.ok(ups[4]! - ups[3]! > 15 * 60);
    // Each is taken back within seconds.
    for (const [i, { second, effort }] of machine.changes.entries()) {
      if (effort.mostDensity > 1.5) assert.ok(machine.changes[i + 1]!.second - second < 5);
    }
    assert.deepEqual(machine.steps.effort, capped(1.5));
  });

  test("does not go up and down all the time on a machine that is just fast enough at times", () => {
    let minute = 0;
    const machine = new Machine(60, (effort) => (minute % 3 === 0 ? byPixels(28)(effort) : 5));
    for (; minute < 240; minute++) machine.run(60);
    assert.ok(machine.changes.length <= 50, `${machine.changes.length} changes`);
  });
});
