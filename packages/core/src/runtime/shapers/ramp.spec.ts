/**
 * The host body of core's `ramp`, called directly with a context of test
 * platform services, one sample per call at one call site, each sample at a
 * staged `ctx.time` in milliseconds.
 *
 * `ramp` reads a bit `b` and an optional bare number, the duration in
 * seconds, 1 when left out (a nil slot); `d` is `round(seconds * 1000)`
 * milliseconds, undefined when the duration is not a number, and `r` is the
 * profile's result rounding. The call site keeps the time the bit rose. Each
 * sample:
 *
 * - `b` false: forget the rise; give 0.
 * - `b` true: when no rise is kept, keep the sample's time as the rise. Then,
 *   when `d` is undefined, give 0, the rise kept; else, with
 *   `e = r(t - rise)`, give 1 when `e >= d`, else `r(e / d)`.
 *
 * So the rising sample gives 0 (1 when `d` is 0 or below), the end is exactly
 * 1, and a bit true on the first sample after a reset starts the climb there.
 * A signal that is no Boolean, which a compiled brain never hands, reads as
 * false. `onPageEntered` forgets the rise.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type BrainSyncFunctionEntry,
  CoreHostActions,
  createF32ProfileNumerics,
  createF64ProfileNumerics,
  type ExecutionContext,
  FALSE_VALUE,
  isNumberValue,
  mkNumberValue,
  NIL_VALUE,
  type PlatformServices,
  type ProfileNumerics,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

let entry: BrainSyncFunctionEntry;

before(() => {
  const found = __test__createBrainServices().runtime.functions.get(CoreHostActions.Ramp.key);
  assert.ok(found, "the ramp function is registered");
  assert.equal(found.isAsync, false);
  entry = found as BrainSyncFunctionEntry;
});

/** A context at call site `callSiteId` over `platform`, by default fresh test platform services computing by `numerics`. */
function mkCtx(callSiteId: number, numerics?: ProfileNumerics, platform?: PlatformServices): ExecutionContext {
  const services =
    platform ?? __test__createPlatformServices({ app: { numerics: numerics ?? createF64ProfileNumerics() } });
  const overrides: Partial<ExecutionContext> = { currentCallSiteId: callSiteId };
  return { services, fiberId: 0, time: 0, dt: 0, currentTick: 0, ...overrides } as ExecutionContext;
}

const [T, F] = [TRUE_VALUE, FALSE_VALUE];
const LEFT_OUT = NIL_VALUE;
const seconds = (d: number): Value => mkNumberValue(d);

/** One sample: the time in milliseconds, the bit, and the duration slot (nil when left out). */
type Sample = readonly [at: number, bit: Value, duration: Value];

/** The numbers `ramp` gives for each sample of `samples` in turn at the one call site of `ctx`. */
function run(samples: readonly Sample[], ctx: ExecutionContext): number[] {
  return samples.map(([at, bit, duration]) => {
    ctx.time = at;
    const result = entry.fn.exec(ctx, List.from([bit, duration]));
    assert.ok(isNumberValue(result), "a number");
    return result.v;
  });
}

/** The numbers `ramp` gives for `samples` at one call site entered afresh. */
function ramp(samples: readonly Sample[], ctx = mkCtx(1)): number[] {
  entry.fn.onPageEntered!(ctx);
  return run(samples, ctx);
}

/** The samples of `timed`, each a time in milliseconds and a bit, all with the duration slot `duration`. */
function at(duration: Value, timed: readonly [number, Value][]): Sample[] {
  return timed.map(([time, bit]) => [time, bit, duration]);
}

describe("ramp", () => {
  test("its one slot after the signal is the duration", () => {
    assert.equal(entry.callDef.argSlots.size(), 2);
  });

  test("0 while the bit is false; from the rise, the share of the duration elapsed, exactly 1 at its end and after", () => {
    const samples = at(seconds(2), [
      [0, F],
      [100, F],
      [200, T],
      [700, T],
      [1200, T],
      [2199, T],
      [2200, T],
      [5000, T],
    ]);
    assert.deepEqual(ramp(samples), [0, 0, 0, 0.25, 0.5, 0.9995, 1, 1]);
  });

  test("a false sample forgets the rise: the next true sample climbs again from 0", () => {
    const samples = at(seconds(1), [
      [0, T],
      [500, T],
      [600, F],
      [700, T],
      [1200, T],
      [1700, T],
    ]);
    assert.deepEqual(ramp(samples), [0, 0.5, 0, 0, 0.5, 1]);
  });

  test("a bit true on the first sample starts the climb at that sample", () => {
    const samples = at(LEFT_OUT, [
      [7000, T],
      [7250, T],
      [8000, T],
    ]);
    assert.deepEqual(ramp(samples), [0, 0.25, 1]);
  });

  test("left out, the duration is 1 second", () => {
    const samples = at(LEFT_OUT, [
      [0, T],
      [500, T],
      [999, T],
      [1000, T],
    ]);
    assert.deepEqual(ramp(samples), [0, 0.5, 0.999, 1]);
  });

  test("the clock moves it, not the count of samples: a gap between two samples counts whole", () => {
    assert.deepEqual(
      ramp(
        at(seconds(4), [
          [0, T],
          [3000, T],
        ])
      ),
      [0, 0.75]
    );
  });

  test("with a duration of 0 or below every true sample gives 1, the rising one included", () => {
    for (const d of [0, -3]) {
      const samples = at(seconds(d), [
        [0, F],
        [16, T],
        [32, T],
        [48, F],
      ]);
      assert.deepEqual(ramp(samples), [0, 1, 1, 0], `d ${d}`);
    }
  });

  test("a duration that is not a number gives 0, and the rise is kept as on any sample", () => {
    for (const notANumber of [mkNumberValue(Number.NaN), FALSE_VALUE]) {
      const samples: Sample[] = [
        [0, T, notANumber],
        [500, T, notANumber],
        [500, T, seconds(1)],
        [600, F, notANumber],
        [700, T, seconds(1)],
      ];
      // The rise at 0 stands under the duration that is no number.
      assert.deepEqual(ramp(samples), [0, 0, 0.5, 0, 0]);
    }
  });

  test("the duration is read on every sample: the climb is judged by the duration of the sample", () => {
    const samples: Sample[] = [
      [0, T, seconds(1)],
      [500, T, seconds(1)],
      [500, T, seconds(2)],
      [500, T, seconds(0.5)],
    ];
    assert.deepEqual(ramp(samples), [0, 0.5, 0.25, 1]);
  });

  test("a signal that is no Boolean reads as false", () => {
    const samples = at(seconds(1), [
      [0, T],
      [500, NIL_VALUE],
      [600, mkNumberValue(1)],
      [700, T],
    ]);
    assert.deepEqual(ramp(samples), [0, 0, 0, 0]);
  });

  test("0.1 seconds is 100 ms at either precision: 1 on the sample exactly 100 ms after the rise", () => {
    for (const [numerics, tenth] of [
      [createF32ProfileNumerics(), Math.fround(0.1)],
      [createF64ProfileNumerics(), 0.1],
    ] as const) {
      const samples = at(seconds(tenth), [
        [0, T],
        [99, T],
        [100, T],
      ]);
      const out = ramp(samples, mkCtx(1, numerics));
      assert.equal(out[2], 1);
      assert.ok(out[1] < 1);
    }
  });

  test("with the f32 profile the share rounds as a 32-bit target computes, the time since the rise first", () => {
    // 16777217 ms after the rise, which f32 holds as 16777216, of a duration of
    // 20000 seconds: r(16777216 / 2e7). Dividing the time first and rounding
    // after gives the f32 number next to it.
    const f = Math.fround;
    const samples = at(seconds(20000), [
      [0, T],
      [16777217, T],
    ]);
    const f32 = ramp(samples, mkCtx(1, createF32ProfileNumerics()))[1];
    assert.equal(f32, f(16777216 / 2e7));
    assert.notEqual(f32, f(16777217 / 2e7));
    assert.equal(ramp(samples)[1], 16777217 / 2e7);
    // 1 of 3 seconds: r(1000 / 3000) at f32.
    const third = at(seconds(3), [
      [0, T],
      [1000, T],
    ]);
    assert.equal(ramp(third, mkCtx(1, createF32ProfileNumerics()))[1], f(1 / 3));
    assert.equal(ramp(third)[1], 1 / 3);
  });

  test("entering the page forgets the rise", () => {
    const ctx = mkCtx(1);
    assert.deepEqual(ramp(at(LEFT_OUT, [[0, T]]), ctx), [0]);
    assert.deepEqual(ramp(at(LEFT_OUT, [[500, T]]), ctx), [0]);
    assert.deepEqual(run(at(LEFT_OUT, [[1000, T]]), ctx), [0.5]);
  });

  test("each call site keeps its own rise, and one whose hook has not run keeps none", () => {
    const platform = __test__createPlatformServices();
    const [first, second] = [mkCtx(1, undefined, platform), mkCtx(2, undefined, platform)];
    assert.deepEqual(run(at(LEFT_OUT, [[0, T]]), first), [0]);
    assert.deepEqual(run(at(LEFT_OUT, [[500, T]]), second), [0]);
    assert.deepEqual(run(at(LEFT_OUT, [[750, T]]), first), [0.75]);
    assert.deepEqual(run(at(LEFT_OUT, [[750, T]]), second), [0.25]);
  });
});
