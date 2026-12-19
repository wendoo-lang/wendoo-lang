/**
 * The host body of core's `smoothed`, called directly with a context of test
 * platform services, one sample per call at one call site, each sample at a
 * staged `ctx.time` in milliseconds.
 *
 * `smoothed` reads a number `x` and an optional bare number, the duration in
 * seconds, 0.5 when left out (a nil slot); `d` is `round(seconds * 1000)`
 * milliseconds, undefined when the duration is not a number, and `r` is the
 * profile's result rounding. The call site keeps a line `{from, to, since}`,
 * whose value at the time `t` is, with `e = r(t - since)`, `to` when `e >= d`,
 * else `r(from + r(r(to - from) * r(e / d)))`. Each sample, in this order:
 *
 * - a. No line kept (the first sample after a reset): keep `{x, x, t}`, give `x`.
 * - b. `d` undefined: keep `{x, x, t}`, give `x`.
 * - c. `y` is the line's value at `t`. When `y` is not-a-number: keep
 *   `{x, x, t}`, give `x`.
 * - d. When `x` is not the same number as `to` (a not-a-number `x` never is):
 *   keep `{y, x, t}`, the line from where the output stands toward the input,
 *   and give `x` when `d` is 0 or below, else `y`.
 * - e. Else give `y`.
 *
 * So after a step in the input the output moves in a straight line and equals
 * the input exactly one duration later; an input that changes on every sample
 * moves the output each sample by the share `dt / d` of its distance to the
 * input before; a duration of 0 or below passes the input through.
 * `onPageEntered` forgets the line.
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
  type Value,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

let entry: BrainSyncFunctionEntry;

before(() => {
  const found = __test__createBrainServices().runtime.functions.get(CoreHostActions.Smoothed.key);
  assert.ok(found, "the smoothed function is registered");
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

const LEFT_OUT = NIL_VALUE;
const seconds = (d: number): Value => mkNumberValue(d);

/** One sample: the time in milliseconds, the input, and the duration slot (nil when left out). */
type Sample = readonly [at: number, input: number, duration: Value];

/** The numbers `smoothed` gives for each sample of `samples` in turn at the one call site of `ctx`. */
function run(samples: readonly Sample[], ctx: ExecutionContext): number[] {
  return samples.map(([at, input, duration]) => {
    ctx.time = at;
    const result = entry.fn.exec(ctx, List.from([mkNumberValue(input), duration]));
    assert.ok(isNumberValue(result), "a number");
    return result.v;
  });
}

/** The numbers `smoothed` gives for `samples` at one call site entered afresh. */
function smoothed(samples: readonly Sample[], ctx = mkCtx(1)): number[] {
  entry.fn.onPageEntered!(ctx);
  return run(samples, ctx);
}

/** The samples of `timed`, each a time in milliseconds and an input, all with the duration slot `duration`. */
function at(duration: Value, timed: readonly [number, number][]): Sample[] {
  return timed.map(([time, input]) => [time, input, duration]);
}

describe("smoothed", () => {
  test("its one slot after the signal is the duration", () => {
    assert.equal(entry.callDef.argSlots.size(), 2);
  });

  test("the first sample gives its input, whatever it is", () => {
    for (const first of [0, 7, -2.5]) assert.deepEqual(smoothed(at(seconds(1), [[5000, first]])), [first]);
  });

  test("after a step the output moves in a straight line and equals the input exactly one duration after the step", () => {
    const samples = at(seconds(1), [
      [0, 0],
      [100, 10],
      [350, 10],
      [600, 10],
      [1099, 10],
      [1100, 10],
      [2000, 10],
    ]);
    // The step on the sample at 100 starts the line there and gives where the output stands.
    assert.deepEqual(smoothed(samples), [0, 0, 2.5, 5, 9.99, 10, 10]);
  });

  test("it arrives at the input exactly, where the line's arithmetic rounds short of it", () => {
    // -3 + (0.3 - -3) is 0.2999999999999998: a body that computes the line on
    // the sample at the arrival gives that, not 0.3.
    assert.notEqual(-3 + (0.3 - -3), 0.3);
    const samples = at(seconds(1), [
      [0, -3],
      [0, 0.3],
      [1000, 0.3],
    ]);
    assert.deepEqual(smoothed(samples), [-3, -3, 0.3]);
  });

  test("a change of input mid-line starts a line from where the output stands", () => {
    const samples = at(seconds(1), [
      [0, 0],
      [0, 10],
      [500, 10],
      [500, 0],
      [750, 0],
      [1500, 0],
    ]);
    // From 0 toward 10 it stands at 5 at 500, where 0 starts a line from 5 toward 0.
    assert.deepEqual(smoothed(samples), [0, 0, 5, 5, 3.75, 0]);
  });

  test("an input that changes on every sample moves the output by the share dt / d of its distance to the input before", () => {
    const samples = at(seconds(1), [
      [0, 0],
      [250, 8],
      [500, 0],
      [750, 8],
      [1000, 0],
    ]);
    // 0, then a quarter of the way from 0 toward 8, from 2 toward 0, from 1.5 toward 8.
    assert.deepEqual(smoothed(samples), [0, 0, 2, 1.5, 3.125]);
  });

  test("left out, the duration is 0.5 seconds", () => {
    const samples = at(LEFT_OUT, [
      [0, 0],
      [0, 10],
      [250, 10],
      [499, 10],
      [500, 10],
    ]);
    assert.deepEqual(smoothed(samples), [0, 0, 5, 9.98, 10]);
  });

  test("the clock moves it, not the count of samples: a gap between two samples counts whole", () => {
    assert.deepEqual(
      smoothed(
        at(seconds(2), [
          [0, 0],
          [0, 20],
          [1000, 20],
        ])
      ),
      [0, 0, 10]
    );
    assert.deepEqual(
      smoothed(
        at(seconds(2), [
          [0, 0],
          [0, 20],
          [9000, 20],
        ])
      ),
      [0, 0, 20]
    );
  });

  test("a duration of 0 or below passes the input through", () => {
    for (const d of [0, -1]) {
      const samples = at(seconds(d), [
        [0, 0],
        [16, 5],
        [32, 5],
        [48, 7],
        [48, -1],
      ]);
      assert.deepEqual(smoothed(samples), [0, 5, 5, 7, -1], `d ${d}`);
    }
  });

  test("a duration that is not a number gives the input and starts the line there", () => {
    for (const notANumber of [mkNumberValue(Number.NaN), FALSE_VALUE]) {
      const samples: Sample[] = [
        [0, 0, seconds(1)],
        [500, 10, seconds(1)],
        [600, 10, notANumber],
        [700, 10, seconds(1)],
        [700, 0, seconds(1)],
        [1200, 0, seconds(1)],
      ];
      // At 700 the line starts at 10 from the sample at 600; the line from 0
      // toward 10 that began at 500 would stand at 2 there.
      assert.deepEqual(smoothed(samples), [0, 0, 10, 10, 10, 5]);
    }
  });

  test("the duration is read on every sample: the line is judged by the duration of the sample", () => {
    const samples: Sample[] = [
      [0, 0, seconds(1)],
      [0, 10, seconds(1)],
      [500, 10, seconds(1)],
      [500, 10, seconds(2)],
      [500, 10, seconds(0.5)],
    ];
    assert.deepEqual(smoothed(samples), [0, 0, 5, 2.5, 10]);
  });

  test("a not-a-number input starts a line toward it; the line gone not-a-number starts again at the next input", () => {
    const out = smoothed(
      at(seconds(1), [
        [0, 4],
        [100, Number.NaN],
        [200, Number.NaN],
        [300, 6],
        [400, 6],
        [400, 8],
        [900, 8],
      ])
    );
    // At 100 the output stands at 4 and a line toward not-a-number begins; at
    // 200 its value is not-a-number, so the input is given and kept; at 300 the
    // value of that line is not-a-number too, so 6 starts a line of its own.
    assert.equal(out[0], 4);
    assert.equal(out[1], 4);
    assert.ok(Number.isNaN(out[2]), "not-a-number on the sample its line gives it");
    assert.deepEqual(out.slice(3), [6, 6, 6, 7]);
  });

  test("0.1 seconds is 100 ms at either precision: the line arrives on the sample exactly 100 ms after the step", () => {
    for (const [numerics, tenth] of [
      [createF32ProfileNumerics(), Math.fround(0.1)],
      [createF64ProfileNumerics(), 0.1],
    ] as const) {
      const samples = at(seconds(tenth), [
        [0, 0],
        [0, 1],
        [99, 1],
        [100, 1],
      ]);
      const out = smoothed(samples, mkCtx(1, numerics));
      assert.equal(out[3], 1);
      assert.ok(out[2] < 1);
    }
  });

  test("with the f32 profile each step rounds as a 32-bit target computes, the time since the line began first", () => {
    // 16777217 ms after the step, which f32 holds as 16777216, of a duration
    // of 20000 seconds: r(16777216 / 2e7) at f32. Dividing the time first and
    // rounding after gives the f32 number next to it.
    const f = Math.fround;
    const samples = at(seconds(20000), [
      [0, 0],
      [0, 1],
      [16777217, 1],
    ]);
    const f32 = smoothed(samples, mkCtx(1, createF32ProfileNumerics()))[2];
    assert.equal(f32, f(16777216 / 2e7));
    assert.notEqual(f32, f(16777217 / 2e7));
    assert.equal(smoothed(samples)[2], 16777217 / 2e7);
    // 1 of 3 seconds from 0 toward 7: r(7 * r(1 / 3)) at f32, 7 / 3 at f64.
    const third = at(seconds(3), [
      [0, 0],
      [0, 7],
      [1000, 7],
    ]);
    assert.equal(smoothed(third, mkCtx(1, createF32ProfileNumerics()))[2], f(7 * f(1 / 3)));
    assert.equal(smoothed(third)[2], 7 * (1 / 3));
  });

  test("entering the page forgets the line: the next sample is a first one", () => {
    const ctx = mkCtx(1);
    assert.deepEqual(
      smoothed(
        at(seconds(1), [
          [0, 0],
          [0, 10],
        ]),
        ctx
      ),
      [0, 0]
    );
    assert.deepEqual(smoothed(at(seconds(1), [[500, 3]]), ctx), [3]);
  });

  test("each call site keeps its own line, and one whose hook has not run starts with none", () => {
    const platform = __test__createPlatformServices();
    const [first, second] = [mkCtx(1, undefined, platform), mkCtx(2, undefined, platform)];
    assert.deepEqual(
      run(
        at(seconds(1), [
          [0, 0],
          [0, 10],
        ]),
        first
      ),
      [0, 0]
    );
    assert.deepEqual(run(at(seconds(1), [[500, 4]]), second), [4]);
    assert.deepEqual(run(at(seconds(1), [[500, 10]]), first), [5]);
  });
});
