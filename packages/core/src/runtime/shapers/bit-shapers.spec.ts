/**
 * The host bodies of core's bit-to-bit shapers `invert`, `latch`, `toggle`
 * and `nth`, called directly with a context of test platform services, one
 * sample per call at one call site. A signal that is no Boolean, which a
 * compiled brain never hands, reads as false.
 *
 * - `invert` gives true where the bit is false and false where it is true,
 *   and keeps nothing.
 * - `latch` gives true from the first sample whose bit is true, and on every
 *   sample after it.
 * - `toggle` holds a bit, false at first, and flips it on each sample whose
 *   bit is true where the one before was not; it gives the held bit.
 * - `nth` counts the samples whose bit is true where the one before was not;
 *   on the one that brings the count to its bare number `n` or more it gives
 *   true and starts the count at 0 again, and false on every other sample.
 *   `n` left out (a nil slot) is 2; an `n` that is not a number gives false
 *   and counts nothing.
 *
 * The bit before the first sample counts as false, so a bit already true then
 * is a rise. Each stateful one keeps its state per call site, starts it again
 * in `onPageEntered`, and starts it on its first sample when that hook has
 * not run.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type BrainSyncFunctionEntry,
  CoreHostActions,
  type ExecutionContext,
  FALSE_VALUE,
  mkNumberValue,
  NIL_VALUE,
  type PlatformServices,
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

/** The bits `entry` gives for each argument list of `samples` in turn at the one call site of `ctx`. */
function run(entry: BrainSyncFunctionEntry, samples: readonly Value[][], ctx: ExecutionContext): boolean[] {
  return samples.map((args) => {
    const result = entry.fn.exec(ctx, List.from(args));
    assert.ok(result === TRUE_VALUE || result === FALSE_VALUE, "a Boolean");
    return result === TRUE_VALUE;
  });
}

/** The bits `entry` gives for each signal of `signals` in turn at one call site entered afresh. */
function bits(entry: BrainSyncFunctionEntry, signals: readonly Value[], ctx = mkCtx(1)): boolean[] {
  entry.fn.onPageEntered?.(ctx);
  return run(
    entry,
    signals.map((signal) => [signal]),
    ctx
  );
}

describe("invert", () => {
  let entry: BrainSyncFunctionEntry;

  before(() => {
    entry = entryOf(CoreHostActions.Invert.key);
  });

  test("it gives true where the bit is false and false where it is true", () => {
    assert.deepEqual(bits(entry, [F, T, T, F]), [true, false, false, true]);
  });

  test("a signal that is no Boolean reads as false", () => {
    assert.deepEqual(bits(entry, [NIL_VALUE, mkNumberValue(1)]), [true, true]);
  });

  test("it keeps nothing, so it has no page hook", () => {
    assert.equal(entry.fn.onPageEntered, undefined);
  });
});

describe("latch", () => {
  let entry: BrainSyncFunctionEntry;

  before(() => {
    entry = entryOf(CoreHostActions.Latch.key);
  });

  test("it gives true from the first true bit on, whatever the bit does after", () => {
    assert.deepEqual(bits(entry, [F, F, T, F, T, F]), [false, false, true, true, true, true]);
  });

  test("a bit already true on the first sample holds at once", () => {
    assert.deepEqual(bits(entry, [T, F]), [true, true]);
  });

  test("entering the page lets go", () => {
    const ctx = mkCtx(1);
    assert.deepEqual(bits(entry, [T, F], ctx), [true, true]);
    assert.deepEqual(bits(entry, [F, T], ctx), [false, true]);
  });

  test("each call site keeps its own hold, and one whose hook has not run starts released", () => {
    const platform = __test__createPlatformServices();
    const [first, second] = [mkCtx(1, platform), mkCtx(2, platform)];
    assert.deepEqual(run(entry, [[T]], first), [true]);
    assert.deepEqual(run(entry, [[F], [F]], second), [false, false]);
    assert.deepEqual(run(entry, [[F]], first), [true]);
  });
});

describe("toggle", () => {
  let entry: BrainSyncFunctionEntry;

  before(() => {
    entry = entryOf(CoreHostActions.Toggle.key);
  });

  test("each rise flips the held bit; a bit that stays true flips it once", () => {
    assert.deepEqual(bits(entry, [F, T, T, F, F, T, F, T]), [false, true, true, true, true, false, false, true]);
  });

  test("a bit already true on the first sample switches it on", () => {
    assert.deepEqual(bits(entry, [T, T, F]), [true, true, true]);
  });

  test("entering the page switches it off, with the bit before counted false", () => {
    const ctx = mkCtx(1);
    assert.deepEqual(bits(entry, [T], ctx), [true]);
    assert.deepEqual(bits(entry, [F, T], ctx), [false, true]);
    assert.deepEqual(bits(entry, [T], ctx), [true]);
  });

  test("each call site keeps its own bit, and one whose hook has not run starts off", () => {
    const platform = __test__createPlatformServices();
    const [first, second] = [mkCtx(1, platform), mkCtx(2, platform)];
    assert.deepEqual(run(entry, [[T], [F]], first), [true, true]);
    assert.deepEqual(run(entry, [[F], [T]], second), [false, true]);
    assert.deepEqual(run(entry, [[T]], first), [false]);
  });
});

describe("nth", () => {
  let entry: BrainSyncFunctionEntry;

  before(() => {
    entry = entryOf(CoreHostActions.Nth.key);
  });

  /** The bits `nth` gives for each `[bit, n]` of `samples` at one call site entered afresh; an `n` of nil is left out. */
  function pulses(samples: readonly [Value, Value][], ctx = mkCtx(1)): boolean[] {
    entry.fn.onPageEntered!(ctx);
    return run(
      entry,
      samples.map((sample) => [...sample]),
      ctx
    );
  }

  /** `signals` in turn, each with the same `n`. */
  const at = (n: Value, signals: readonly Value[]): [Value, Value][] => signals.map((bit) => [bit, n]);

  test("left out, n is 2: every other rise fires, for one sample, and the count starts again", () => {
    assert.deepEqual(pulses(at(NIL_VALUE, [F, T, F, T, T, F, T, F, T])), [
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  test("it counts rises, not samples whose bit is true", () => {
    assert.deepEqual(pulses(at(mkNumberValue(3), [T, T, T, F, T, T, F, T])), [
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  test("a bit already true on the first sample counts 1", () => {
    assert.deepEqual(pulses(at(mkNumberValue(2), [T, F, T])), [false, false, true]);
  });

  test("with n at 1, 0 or below every rise fires", () => {
    for (const n of [1, 0, -3]) {
      assert.deepEqual(pulses(at(mkNumberValue(n), [T, T, F, T])), [true, false, false, true], `n ${n}`);
    }
  });

  test("a fraction is compared as it is: 2.5 fires on the third rise", () => {
    assert.deepEqual(pulses(at(mkNumberValue(2.5), [T, F, T, F, T])), [false, false, false, false, true]);
  });

  test("an n that is not a number gives false and counts nothing, though the bit is read", () => {
    const nan = mkNumberValue(Number.NaN);
    const two = mkNumberValue(2);
    // The rise under NaN is not counted, and the bit it read stays true, so
    // the next sample is no rise either.
    assert.deepEqual(
      pulses([
        [T, nan],
        [T, two],
        [F, two],
        [T, two],
        [F, two],
        [T, two],
      ]),
      [false, false, false, false, false, true]
    );
    assert.deepEqual(pulses(at(FALSE_VALUE, [T, F, T])), [false, false, false]);
  });

  test("n is read on every sample: a count that reaches the n of its rise fires", () => {
    const [five, two] = [mkNumberValue(5), mkNumberValue(2)];
    // Two rises under 5, then a third under 2: 3 is 2 or more, so it fires.
    // On the sample before, n is lowered to the count, 2, with no rise: it
    // fires nothing, since only a rise is compared with n.
    assert.deepEqual(
      pulses([
        [T, five],
        [F, five],
        [T, five],
        [F, two],
        [T, two],
      ]),
      [false, false, false, false, true]
    );
  });

  test("entering the page starts the count at 0 again", () => {
    const ctx = mkCtx(1);
    assert.deepEqual(pulses(at(NIL_VALUE, [T]), ctx), [false]);
    assert.deepEqual(pulses(at(NIL_VALUE, [T, F, T]), ctx), [false, false, true]);
  });

  test("each call site keeps its own count, and one whose hook has not run starts at 0", () => {
    const platform = __test__createPlatformServices();
    const [first, second] = [mkCtx(1, platform), mkCtx(2, platform)];
    assert.deepEqual(run(entry, [[T, NIL_VALUE]], first), [false]);
    assert.deepEqual(run(entry, [[T, NIL_VALUE]], second), [false]);
    assert.deepEqual(
      run(
        entry,
        [
          [F, NIL_VALUE],
          [T, NIL_VALUE],
        ],
        first
      ),
      [false, true]
    );
  });
});
