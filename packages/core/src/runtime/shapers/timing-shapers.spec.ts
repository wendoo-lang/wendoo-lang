/**
 * The host bodies of core's timing shapers `sustained`, `linger` and
 * `cooldown`, called directly with a context of test platform services, one
 * sample per call at one call site, each sample at a staged `ctx.time` in
 * milliseconds. Each reads a bit and an optional bare number, the duration in
 * seconds, 1 when left out (a nil slot); the duration is compared in
 * milliseconds as `round(d * 1000)`, `round` the profile's result rounding,
 * and read on every sample. A signal that is no Boolean, which a compiled
 * brain never hands, reads as false.
 *
 * - `sustained` keeps when the current run of true samples began. On a true
 *   sample it gives true when the time since then is `d` or more; a false
 *   sample ends the run and gives false. A run starts on its first true
 *   sample, so at `d` 0 or below every true sample gives true.
 * - `linger` keeps the time of the last true sample. A true sample gives true;
 *   a false one gives true while the time since the last true sample is less
 *   than `d`, so at `d` 0 or below only true samples give true.
 * - `cooldown` keeps the time of the last sample it passed. A true sample
 *   passes, gives true and is kept when none has passed since the reset or `d`
 *   or more has gone by since the last that did; any other sample gives false
 *   and keeps nothing.
 *
 * They run on the clock, not on a count of samples: a long gap between two
 * samples moves each by the whole time gone by. A duration that is not a
 * number gives false on that sample; `sustained` and `linger` keep what its
 * bit says as on any sample, and `cooldown` passes nothing. Each keeps its
 * state per call site, starts it again in `onPageEntered`, and starts it on
 * its first sample when that hook has not run.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type BrainSyncFunctionEntry,
  CoreHostActions,
  createF32ProfileNumerics,
  createF64ProfileNumerics,
  type ExecutionContext,
  FALSE_VALUE,
  mkNumberValue,
  NIL_VALUE,
  type PlatformServices,
  type ProfileNumerics,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

/** The registered host function of the core shaper `key`. */
function entryOf(key: string): BrainSyncFunctionEntry {
  const entry = services.runtime.functions.get(key);
  assert.ok(entry, `function '${key}' not found in registry`);
  assert.equal(entry.isAsync, false);
  return entry as BrainSyncFunctionEntry;
}

/** A context at call site `callSiteId` over `platform`, by default fresh test platform services. */
function mkCtx(callSiteId: number, platform: PlatformServices = __test__createPlatformServices()): ExecutionContext {
  const overrides: Partial<ExecutionContext> = { currentCallSiteId: callSiteId };
  return { services: platform, fiberId: 0, time: 0, dt: 0, currentTick: 0, ...overrides } as ExecutionContext;
}

const [T, F] = [TRUE_VALUE, FALSE_VALUE];
const LEFT_OUT = NIL_VALUE;
const seconds = (d: number): Value => mkNumberValue(d);

/**
 * A duration of 0.1 seconds as each profile holds it, and a context over that
 * profile's numerics. At f32, 0.1 is held as 0.100000001490116, so its
 * unrounded product with 1000 lies just past 100; rounded by the profile it is
 * 100, as at f64, and each boundary below falls on the sample at 100 ms.
 */
const tenthByPrecision = [
  { precision: "f32", tenth: seconds(Math.fround(0.1)), ctx: () => mkCtxAt(createF32ProfileNumerics()) },
  { precision: "f64", tenth: seconds(0.1), ctx: () => mkCtxAt(createF64ProfileNumerics()) },
] as const;

/** A context at call site 1 whose platform computes by `numerics`. */
function mkCtxAt(numerics: ProfileNumerics): ExecutionContext {
  return mkCtx(1, __test__createPlatformServices({ app: { numerics } }));
}

/** One sample: the time in milliseconds, the bit, and the duration slot (nil when left out). */
type Sample = readonly [at: number, bit: Value, duration: Value];

/** The bits `entry` gives for each sample of `samples` in turn at the one call site of `ctx`. */
function run(entry: BrainSyncFunctionEntry, samples: readonly Sample[], ctx: ExecutionContext): boolean[] {
  return samples.map(([at, bit, duration]) => {
    ctx.time = at;
    const result = entry.fn.exec(ctx, List.from([bit, duration]));
    assert.ok(result === TRUE_VALUE || result === FALSE_VALUE, "a Boolean");
    return result === TRUE_VALUE;
  });
}

/** The bits `entry` gives for `samples` at one call site entered afresh. */
function shaped(entry: BrainSyncFunctionEntry, samples: readonly Sample[], ctx = mkCtx(1)): boolean[] {
  entry.fn.onPageEntered?.(ctx);
  return run(entry, samples, ctx);
}

/** The samples of `timed`, each a time in milliseconds and a bit, all with the duration slot `duration`. */
function at(duration: Value, timed: readonly [number, Value][]): Sample[] {
  return timed.map(([time, bit]) => [time, bit, duration]);
}

describe("sustained", () => {
  let entry: BrainSyncFunctionEntry;

  before(() => {
    entry = entryOf(CoreHostActions.Sustained.key);
  });

  test("left out, d is 1 second: true once the run of true samples has lasted 1000 ms, at exactly 1000 included", () => {
    const samples = at(LEFT_OUT, [
      [0, T],
      [400, T],
      [999, T],
      [1000, T],
      [1600, T],
    ]);
    assert.deepEqual(shaped(entry, samples), [false, false, false, true, true]);
  });

  test("a false sample ends the run and gives false; the next true sample begins a new one", () => {
    const samples = at(seconds(1), [
      [0, T],
      [1000, T],
      [1100, F],
      [1200, T],
      [2100, T],
      [2200, T],
    ]);
    assert.deepEqual(shaped(entry, samples), [false, true, false, false, false, true]);
  });

  test("a bit true on the first sample begins the run at that sample", () => {
    assert.deepEqual(
      shaped(
        entry,
        at(LEFT_OUT, [
          [5000, T],
          [5999, T],
          [6000, T],
        ])
      ),
      [false, false, true]
    );
  });

  test("the clock moves it, not the count of samples: a gap between two samples counts whole", () => {
    assert.deepEqual(
      shaped(
        entry,
        at(seconds(2), [
          [0, T],
          [9000, T],
        ])
      ),
      [false, true]
    );
  });

  test("with d at 0 or below every true sample gives true, the first included; a false one gives false", () => {
    for (const d of [0, -2]) {
      const samples = at(seconds(d), [
        [0, T],
        [16, F],
        [32, T],
      ]);
      assert.deepEqual(shaped(entry, samples), [true, false, true], `d ${d}`);
    }
  });

  test("a fraction is compared as it is: 0.25 seconds is 250 ms", () => {
    const samples = at(seconds(0.25), [
      [0, T],
      [249, T],
      [250, T],
    ]);
    assert.deepEqual(shaped(entry, samples), [false, false, true]);
  });

  test("0.1 seconds is 100 ms at either precision: true on the sample exactly 100 ms into the run", () => {
    for (const { precision, tenth, ctx } of tenthByPrecision) {
      const samples = at(tenth, [
        [0, T],
        [99, T],
        [100, T],
      ]);
      assert.deepEqual(shaped(entry, samples, ctx()), [false, false, true], precision);
    }
  });

  test("a duration that is not a number gives false, and the bit begins or ends the run as on any sample", () => {
    for (const notANumber of [mkNumberValue(Number.NaN), FALSE_VALUE]) {
      // The run begins under the duration that is no number, so it has lasted 1000 ms at 1000.
      assert.deepEqual(
        shaped(entry, [
          [0, T, notANumber],
          [500, T, notANumber],
          [1000, T, seconds(1)],
        ]),
        [false, false, true]
      );
      // A false sample under it ends the run.
      assert.deepEqual(
        shaped(entry, [
          [0, T, seconds(1)],
          [500, F, notANumber],
          [1000, T, seconds(1)],
        ]),
        [false, false, false]
      );
    }
  });

  test("d is read on every sample: a run is judged by the d of the sample", () => {
    const samples: Sample[] = [
      [0, T, seconds(5)],
      [1000, T, seconds(5)],
      [1000, T, seconds(1)],
      [1500, T, seconds(2)],
    ];
    assert.deepEqual(shaped(entry, samples), [false, false, true, false]);
  });

  test("a signal that is no Boolean reads as false", () => {
    const samples = at(seconds(0), [
      [0, NIL_VALUE],
      [16, mkNumberValue(1)],
    ]);
    assert.deepEqual(shaped(entry, samples), [false, false]);
  });

  test("entering the page ends the run", () => {
    const ctx = mkCtx(1);
    assert.deepEqual(shaped(entry, at(LEFT_OUT, [[0, T]]), ctx), [false]);
    assert.deepEqual(shaped(entry, at(LEFT_OUT, [[1000, T]]), ctx), [false]);
    assert.deepEqual(run(entry, at(LEFT_OUT, [[2000, T]]), ctx), [true]);
  });

  test("each call site keeps its own run, and one whose hook has not run starts with none", () => {
    const platform = __test__createPlatformServices();
    const [first, second] = [mkCtx(1, platform), mkCtx(2, platform)];
    assert.deepEqual(run(entry, at(LEFT_OUT, [[0, T]]), first), [false]);
    assert.deepEqual(run(entry, at(LEFT_OUT, [[500, T]]), second), [false]);
    assert.deepEqual(run(entry, at(LEFT_OUT, [[1000, T]]), first), [true]);
    assert.deepEqual(run(entry, at(LEFT_OUT, [[1000, T]]), second), [false]);
  });
});

describe("linger", () => {
  let entry: BrainSyncFunctionEntry;

  before(() => {
    entry = entryOf(CoreHostActions.Linger.key);
  });

  test("left out, d is 1 second: true on a true sample and for less than 1000 ms after the last one, ended at 1000", () => {
    const samples = at(LEFT_OUT, [
      [0, T],
      [500, F],
      [999, F],
      [1000, F],
      [3000, F],
    ]);
    assert.deepEqual(shaped(entry, samples), [true, true, true, false, false]);
  });

  test("each true sample starts the window again", () => {
    const samples = at(seconds(1), [
      [0, T],
      [800, F],
      [900, T],
      [1800, F],
      [1900, F],
    ]);
    assert.deepEqual(shaped(entry, samples), [true, true, true, true, false]);
  });

  test("a false bit on the first sample gives false; a true one starts the window at that sample", () => {
    assert.deepEqual(shaped(entry, at(LEFT_OUT, [[0, F]])), [false]);
    assert.deepEqual(
      shaped(
        entry,
        at(LEFT_OUT, [
          [7000, T],
          [7999, F],
          [8000, F],
        ])
      ),
      [true, true, false]
    );
  });

  test("the clock moves it, not the count of samples: a gap between two samples counts whole", () => {
    assert.deepEqual(
      shaped(
        entry,
        at(seconds(3), [
          [0, T],
          [5000, F],
        ])
      ),
      [true, false]
    );
  });

  test("with d at 0 or below only true samples give true", () => {
    for (const d of [0, -1]) {
      const samples = at(seconds(d), [
        [0, T],
        [0, F],
        [16, F],
      ]);
      assert.deepEqual(shaped(entry, samples), [true, false, false], `d ${d}`);
    }
  });

  test("a fraction is compared as it is: 0.25 seconds is 250 ms", () => {
    const samples = at(seconds(0.25), [
      [0, T],
      [249, F],
      [250, F],
    ]);
    assert.deepEqual(shaped(entry, samples), [true, true, false]);
  });

  test("0.1 seconds is 100 ms at either precision: false on the sample exactly 100 ms after the last true one", () => {
    for (const { precision, tenth, ctx } of tenthByPrecision) {
      const samples = at(tenth, [
        [0, T],
        [99, F],
        [100, F],
      ]);
      assert.deepEqual(shaped(entry, samples, ctx()), [true, true, false], precision);
    }
  });

  test("a duration that is not a number gives false, and a true bit is kept as the last true sample", () => {
    for (const notANumber of [mkNumberValue(Number.NaN), FALSE_VALUE]) {
      assert.deepEqual(
        shaped(entry, [
          [0, T, notANumber],
          [500, F, notANumber],
          [900, F, seconds(1)],
          [1000, F, seconds(1)],
        ]),
        [false, false, true, false]
      );
    }
  });

  test("d is read on every sample: the window is judged by the d of the sample", () => {
    const samples: Sample[] = [
      [0, T, seconds(1)],
      [1500, F, seconds(2)],
      [1500, F, seconds(1)],
      [1700, F, seconds(2)],
    ];
    assert.deepEqual(shaped(entry, samples), [true, true, false, true]);
  });

  test("a signal that is no Boolean reads as false", () => {
    assert.deepEqual(
      shaped(
        entry,
        at(LEFT_OUT, [
          [0, NIL_VALUE],
          [16, mkNumberValue(1)],
        ])
      ),
      [false, false]
    );
  });

  test("entering the page forgets the last true sample", () => {
    const ctx = mkCtx(1);
    assert.deepEqual(shaped(entry, at(LEFT_OUT, [[0, T]]), ctx), [true]);
    assert.deepEqual(shaped(entry, at(LEFT_OUT, [[100, F]]), ctx), [false]);
  });

  test("each call site keeps its own last true sample, and one whose hook has not run starts with none", () => {
    const platform = __test__createPlatformServices();
    const [first, second] = [mkCtx(1, platform), mkCtx(2, platform)];
    assert.deepEqual(run(entry, at(LEFT_OUT, [[0, T]]), first), [true]);
    assert.deepEqual(run(entry, at(LEFT_OUT, [[500, F]]), second), [false]);
    assert.deepEqual(run(entry, at(LEFT_OUT, [[500, F]]), first), [true]);
  });
});

describe("cooldown", () => {
  let entry: BrainSyncFunctionEntry;

  before(() => {
    entry = entryOf(CoreHostActions.Cooldown.key);
  });

  test("left out, d is 1 second: a held bit passes once every 1000 ms, at exactly 1000 included", () => {
    const samples = at(LEFT_OUT, [
      [0, T],
      [500, T],
      [999, T],
      [1000, T],
      [1500, T],
      [2000, T],
    ]);
    assert.deepEqual(shaped(entry, samples), [true, false, false, true, false, true]);
  });

  test("a false sample gives false, and a dropped true sample does not move the window", () => {
    const samples = at(seconds(1), [
      [0, T],
      [300, F],
      [600, T],
      [700, F],
      [1000, T],
    ]);
    assert.deepEqual(shaped(entry, samples), [true, false, false, false, true]);
  });

  test("a bit true on the first sample passes", () => {
    assert.deepEqual(
      shaped(
        entry,
        at(LEFT_OUT, [
          [4000, T],
          [4016, T],
        ])
      ),
      [true, false]
    );
  });

  test("the clock moves it, not the count of samples: a gap between two samples counts whole", () => {
    assert.deepEqual(
      shaped(
        entry,
        at(seconds(5), [
          [0, T],
          [16, T],
          [8000, T],
        ])
      ),
      [true, false, true]
    );
  });

  test("with d at 0 or below every true sample passes", () => {
    for (const d of [0, -4]) {
      const samples = at(seconds(d), [
        [0, T],
        [0, T],
        [16, F],
        [32, T],
      ]);
      assert.deepEqual(shaped(entry, samples), [true, true, false, true], `d ${d}`);
    }
  });

  test("a fraction is compared as it is: 0.25 seconds is 250 ms", () => {
    const samples = at(seconds(0.25), [
      [0, T],
      [249, T],
      [250, T],
    ]);
    assert.deepEqual(shaped(entry, samples), [true, false, true]);
  });

  test("0.1 seconds is 100 ms at either precision: a sample exactly 100 ms after the last passed one passes", () => {
    for (const { precision, tenth, ctx } of tenthByPrecision) {
      const samples = at(tenth, [
        [0, T],
        [99, T],
        [100, T],
      ]);
      assert.deepEqual(shaped(entry, samples, ctx()), [true, false, true], precision);
    }
  });

  test("a duration that is not a number gives false and passes nothing", () => {
    for (const notANumber of [mkNumberValue(Number.NaN), FALSE_VALUE]) {
      assert.deepEqual(
        shaped(entry, [
          [0, T, notANumber],
          [100, T, seconds(1)],
          [200, T, notANumber],
          [1100, T, seconds(1)],
        ]),
        [false, true, false, true]
      );
    }
  });

  test("d is read on every sample: the time since the last passed sample is judged by the d of the sample", () => {
    const samples: Sample[] = [
      [0, T, seconds(1)],
      [500, T, seconds(1)],
      [500, T, seconds(0.5)],
      [900, T, seconds(0.5)],
    ];
    assert.deepEqual(shaped(entry, samples), [true, false, true, false]);
  });

  test("a signal that is no Boolean reads as false", () => {
    assert.deepEqual(
      shaped(
        entry,
        at(LEFT_OUT, [
          [0, NIL_VALUE],
          [16, mkNumberValue(1)],
        ])
      ),
      [false, false]
    );
  });

  test("entering the page forgets the last passed sample", () => {
    const ctx = mkCtx(1);
    assert.deepEqual(shaped(entry, at(LEFT_OUT, [[0, T]]), ctx), [true]);
    assert.deepEqual(shaped(entry, at(LEFT_OUT, [[100, T]]), ctx), [true]);
  });

  test("each call site keeps its own last passed sample, and one whose hook has not run has passed none", () => {
    const platform = __test__createPlatformServices();
    const [first, second] = [mkCtx(1, platform), mkCtx(2, platform)];
    assert.deepEqual(run(entry, at(LEFT_OUT, [[0, T]]), first), [true]);
    assert.deepEqual(run(entry, at(LEFT_OUT, [[500, T]]), second), [true]);
    assert.deepEqual(run(entry, at(LEFT_OUT, [[500, T]]), first), [false]);
  });
});
