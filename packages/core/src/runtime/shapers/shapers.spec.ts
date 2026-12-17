/**
 * The host bodies of core's value shapers, called directly with a context of
 * test platform services, one sample per call at one call site.
 *
 * - `count` reads a bit and gives the number of samples whose bit is true
 *   where the sample before was not. The bit before the first sample is
 *   false, so a bit already true then counts 1; a signal that is no Boolean
 *   reads as false.
 * - `threshold` reads a number and gives true at or above its rise bound
 *   (`above`, 0.5 left out), false at or below its fall bound (`below`, left
 *   out the rise bound less a tenth of its magnitude, each step rounded by the
 *   profile's numerics), and the side it held between them; the rise check wins
 *   a sample both claim, and the side held before the first sample is false.
 *   A NaN input makes both comparisons false, so the side holds; a NaN bound
 *   makes its own comparison false.
 *
 * Both keep their state per call site and start it again in `onPageEntered`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type BrainSyncFunctionEntry,
  CoreHostActions,
  CoreParameterId,
  createF32ProfileNumerics,
  createF64ProfileNumerics,
  type ExecutionContext,
  extractNumberValue,
  FALSE_VALUE,
  getSlotId,
  mkNumberValue,
  mkParameterTileId,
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

/** A context at call site `callSiteId` over `platform`, by default fresh test platform services computing in f64. */
function mkCtx(callSiteId: number, platform: PlatformServices = __test__createPlatformServices()): ExecutionContext {
  const overrides: Partial<ExecutionContext> = { currentCallSiteId: callSiteId };
  return { services: platform, fiberId: 0, time: 0, dt: 0, currentTick: 0, ...overrides } as ExecutionContext;
}

describe("count", () => {
  let entry: BrainSyncFunctionEntry;

  before(() => {
    entry = entryOf(CoreHostActions.Count.key);
  });

  /** What `count` gives for each signal of `signals` in turn at one call site of `ctx`, entered afresh. */
  function counts(signals: readonly Value[], ctx = mkCtx(1)): (number | undefined)[] {
    entry.fn.onPageEntered!(ctx);
    return signals.map((signal) => extractNumberValue(entry.fn.exec(ctx, List.from([signal]))));
  }

  test("it starts at 0 and counts each change to true, not each true sample", () => {
    const [t, f] = [TRUE_VALUE, FALSE_VALUE];
    assert.deepEqual(counts([f, t, t, f, t, f, f, t]), [0, 1, 1, 1, 2, 2, 2, 3]);
  });

  test("a bit already true on the first sample counts 1", () => {
    assert.deepEqual(counts([TRUE_VALUE, TRUE_VALUE]), [1, 1]);
  });

  test("a signal that is no Boolean reads as false", () => {
    assert.deepEqual(counts([TRUE_VALUE, NIL_VALUE, TRUE_VALUE, mkNumberValue(1), TRUE_VALUE]), [1, 1, 2, 2, 3]);
  });

  test("entering the page starts it at 0 again, with the bit before counted false", () => {
    const ctx = mkCtx(1);
    assert.deepEqual(counts([TRUE_VALUE, FALSE_VALUE, TRUE_VALUE], ctx), [1, 1, 2]);
    assert.deepEqual(counts([TRUE_VALUE], ctx), [1]);
  });

  test("each call site keeps its own count", () => {
    const platform = __test__createPlatformServices();
    const [first, second] = [mkCtx(1, platform), mkCtx(2, platform)];
    entry.fn.onPageEntered!(first);
    entry.fn.onPageEntered!(second);
    const step = (ctx: ExecutionContext, bit: Value) => extractNumberValue(entry.fn.exec(ctx, List.from([bit])));
    assert.equal(step(first, TRUE_VALUE), 1);
    assert.equal(step(first, FALSE_VALUE), 1);
    assert.equal(step(first, TRUE_VALUE), 2);
    assert.equal(step(second, TRUE_VALUE), 1);
  });
});

describe("threshold", () => {
  let entry: BrainSyncFunctionEntry;
  let aboveSlot: number;
  let belowSlot: number;

  before(() => {
    entry = entryOf(CoreHostActions.Threshold.key);
    aboveSlot = getSlotId(entry.callDef, mkParameterTileId(CoreParameterId.Above));
    belowSlot = getSlotId(entry.callDef, mkParameterTileId(CoreParameterId.Below));
  });

  /**
   * What `threshold` gives for each input of `inputs` in turn at one call
   * site entered afresh, with `above` and `below` as given (left out where
   * undefined), computing by `numerics`.
   */
  function sides(
    inputs: readonly number[],
    bounds: { above?: number; below?: number } = {},
    numerics?: ProfileNumerics
  ): boolean[] {
    const ctx = numerics === undefined ? mkCtx(1) : mkCtx(1, __test__createPlatformServices({ app: { numerics } }));
    entry.fn.onPageEntered!(ctx);
    const args = List.from<Value>([NIL_VALUE, NIL_VALUE, NIL_VALUE]);
    if (bounds.above !== undefined) args.set(aboveSlot, mkNumberValue(bounds.above));
    if (bounds.below !== undefined) args.set(belowSlot, mkNumberValue(bounds.below));
    return inputs.map((input) => {
      args.set(0, mkNumberValue(input));
      const result = entry.fn.exec(ctx, args);
      assert.ok(result === TRUE_VALUE || result === FALSE_VALUE, "a Boolean");
      return result === TRUE_VALUE;
    });
  }

  test("it goes true at or above `above`, false at or below `below`, and holds its side between", () => {
    assert.deepEqual(sides([50, 60, 50, 41, 40, 50, 70], { above: 60, below: 40 }), [
      false,
      true,
      true,
      true,
      false,
      false,
      true,
    ]);
  });

  test("the bounds may be given in either order", () => {
    const inputs = [50, 60, 50, 40, 50];
    assert.deepEqual(sides(inputs, { below: 40, above: 60 }), sides(inputs, { above: 60, below: 40 }));
  });

  test("the first sample takes its side from the rise check alone", () => {
    assert.deepEqual(sides([50], { above: 60, below: 40 }), [false]);
    assert.deepEqual(sides([60], { above: 60, below: 40 }), [true]);
  });

  test("`below` left out is `above` less a tenth of its magnitude", () => {
    assert.deepEqual(sides([59, 60, 55, 54, 59], { above: 60 }), [false, true, true, false, false]);
    assert.deepEqual(sides([-10, -10.5, -11, -10.5], { above: -10 }), [true, true, false, false]);
  });

  test("both left out, it turns on at 0.5 and off at 0.45", () => {
    assert.deepEqual(sides([0.4, 0.5, 0.46, 0.45, 0.49]), [false, true, true, false, false]);
  });

  test("`below` alone keeps `above` at 0.5", () => {
    assert.deepEqual(sides([0.4, 0.6, 0.4, 0.3, 0.4], { below: 0.3 }), [false, true, true, false, false]);
  });

  test("with `above` at 0 the band is empty: a plain at-or-above comparison", () => {
    assert.deepEqual(sides([-1, 0, -0.1, 1], { above: 0 }), [false, true, false, true]);
  });

  test("the rise check wins a sample both bounds claim", () => {
    assert.deepEqual(sides([9, 10, 15, 9], { above: 10, below: 20 }), [false, true, true, false]);
  });

  test("a NaN input holds the side", () => {
    assert.deepEqual(sides([60, Number.NaN, 30, Number.NaN], { above: 60, below: 40 }), [true, true, false, false]);
  });

  test("a NaN bound makes its comparison false", () => {
    assert.deepEqual(sides([70, 0], { above: Number.NaN, below: 40 }), [false, false]);
    assert.deepEqual(sides([70, 0, 50], { above: 60, below: Number.NaN }), [true, true, true]);
  });

  test("the derived `below` is rounded by the profile, so a 32-bit target meets it where its input stands", () => {
    // In 32 bits 0.1 and 0.09 are fround(0.1) and fround(0.09). The f32 profile
    // computes `below` as fround(0.09), which the input meets; unrounded, it lies
    // a little below.
    const [rise, input] = [Math.fround(0.1), Math.fround(0.09)];
    assert.deepEqual(sides([rise, input], { above: rise }, createF32ProfileNumerics()), [true, false]);
    assert.deepEqual(sides([rise, input], { above: rise }, createF64ProfileNumerics()), [true, true]);
  });

  test("entering the page holds the false side again", () => {
    const ctx = mkCtx(1);
    const args = List.from<Value>([mkNumberValue(70), mkNumberValue(60), NIL_VALUE]);
    entry.fn.onPageEntered!(ctx);
    assert.equal(entry.fn.exec(ctx, args), TRUE_VALUE);
    entry.fn.onPageEntered!(ctx);
    args.set(0, mkNumberValue(57));
    assert.equal(entry.fn.exec(ctx, args), FALSE_VALUE);
  });
});
