/**
 * The host body of core's `changed`, called directly with a context of test
 * platform services, one sample per call at one call site.
 *
 * `changed` reads a number, a Boolean, a string or an enum value and keeps
 * one value per call site. The first sample after a reset gives false and is
 * kept. After it:
 *
 * - Without `by`, or with `by` over an input that is not a number, a sample
 *   gives true when it is not the same value as the kept one, and is kept
 *   either way. Two values are the same when they are of one kind and equal:
 *   two numbers equal or both not-a-number (so `0` and `-0` are the same),
 *   two Booleans or two strings equal, two enum values of one enum type and
 *   one member.
 * - With `by <amount>` over a number, the kept value is the reference. A
 *   not-a-number reference is replaced by the input, and the sample gives
 *   false, as a first sample does. Else, with `r` the profile's rounding,
 *   `d = |r(input - reference)|`: a sample gives true when `d > 0` and
 *   `d >= amount`, and its input becomes the reference; else false, the
 *   reference kept. A not-a-number amount or input fails both comparisons.
 *
 * `onPageEntered` forgets the kept value, so the next sample is a first one.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type BrainSyncFunctionEntry,
  CoreHostActions,
  CoreParameterId,
  createF32ProfileNumerics,
  createF64ProfileNumerics,
  type EnumValue,
  type ExecutionContext,
  extractBooleanValue,
  FALSE_VALUE,
  getSlotId,
  mkNumberValue,
  mkParameterTileId,
  mkStringValue,
  NativeType,
  NIL_VALUE,
  type PlatformServices,
  type ProfileNumerics,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

let entry: BrainSyncFunctionEntry;
let bySlot: number;

before(() => {
  const found = __test__createBrainServices().runtime.functions.get(CoreHostActions.Changed.key);
  assert.ok(found, "the changed function is registered");
  assert.equal(found.isAsync, false);
  entry = found as BrainSyncFunctionEntry;
  bySlot = getSlotId(entry.callDef, mkParameterTileId(CoreParameterId.By));
});

/** A context at call site `callSiteId` over `platform`, by default fresh test platform services computing by `numerics`. */
function mkCtx(callSiteId: number, numerics?: ProfileNumerics, platform?: PlatformServices): ExecutionContext {
  const services =
    platform ?? __test__createPlatformServices({ app: { numerics: numerics ?? createF64ProfileNumerics() } });
  const overrides: Partial<ExecutionContext> = { currentCallSiteId: callSiteId };
  return { services, fiberId: 0, time: 0, dt: 0, currentTick: 0, ...overrides } as ExecutionContext;
}

/** One sample: the input, and the amount of `by`, left out where undefined. */
type Sample = Value | { input: Value; by: number };

/** The answer `changed` gives for one sample at the call site of `ctx`. */
function step(ctx: ExecutionContext, sample: Sample): boolean | undefined {
  const [input, by] = "input" in sample ? [sample.input, sample.by] : [sample, undefined];
  const args = List.from<Value>([input, by === undefined ? NIL_VALUE : mkNumberValue(by)]);
  return extractBooleanValue(entry.fn.exec(ctx, args));
}

/** What `changed` gives for each sample of `samples` in turn at one call site of `ctx`, entered afresh, as `0`s and `1`s. */
function answers(samples: readonly Sample[], ctx = mkCtx(1)): string {
  entry.fn.onPageEntered!(ctx);
  return samples.map((sample) => (step(ctx, sample) ? "1" : "0")).join("");
}

const n = mkNumberValue;
const s = mkStringValue;
const mood = (member: string): EnumValue => ({ t: NativeType.Enum, typeId: "enum:<Mood>", v: member });
const weather = (member: string): EnumValue => ({ t: NativeType.Enum, typeId: "enum:<Weather>", v: member });
/** Each sample of `inputs` with the amount `amount`. */
const by = (amount: number, inputs: readonly number[]): Sample[] => inputs.map((x) => ({ input: n(x), by: amount }));

describe("changed", () => {
  test("its one slot after the signal is `by`", () => {
    assert.equal(bySlot, 1);
  });

  describe("without `by`", () => {
    test("the first sample gives false, whatever its value", () => {
      for (const first of [n(5), TRUE_VALUE, FALSE_VALUE, s("a"), s(""), mood("calm")]) {
        assert.equal(answers([first]), "0");
      }
    });

    test("a number: true on each sample that differs from the one before", () => {
      assert.equal(answers([n(1), n(1), n(2), n(2), n(1), n(1.5)]), "001011");
    });

    test("a Boolean: true on each press and each release", () => {
      assert.equal(answers([FALSE_VALUE, TRUE_VALUE, TRUE_VALUE, FALSE_VALUE, FALSE_VALUE]), "01010");
    });

    test("a string: compared exactly, case and the empty string included", () => {
      assert.equal(answers([s("a"), s("a"), s("A"), s(""), s(""), s("a")]), "001101");
    });

    test("an enum value: the same member is the same; another member, or one member of another enum type, differs", () => {
      assert.equal(answers([mood("calm"), mood("calm"), mood("cross"), mood("cross")]), "0010");
      assert.equal(answers([mood("calm"), weather("calm"), weather("calm"), mood("calm")]), "0101");
    });

    test("not-a-number is the same as not-a-number, and differs from every number", () => {
      assert.equal(answers([n(Number.NaN), n(Number.NaN), n(1), n(Number.NaN), n(Number.NaN)]), "00110");
    });

    test("0 and -0 are the same", () => {
      assert.equal(answers([n(0), n(-0), n(0), n(-0)]), "0000");
    });
  });

  describe("with `by` over a number", () => {
    test("the first sample gives false and is the reference: true once the input is the amount from it", () => {
      assert.equal(answers(by(10, [100, 105, 109.5, 110])), "0001");
    });

    test("the reference moves to each input that reads true, in both directions", () => {
      // From 0: 10 reads true; from 10: 19 is 9 away, 0 is 10 away; from 0: -10.
      assert.equal(answers(by(10, [0, 10, 19, 0, -5, -10, -10])), "0101010");
    });

    test("an input that reads false leaves the reference: slow drift adds up to one true", () => {
      assert.equal(answers(by(10, [0, 4, 8, 12, 14])), "00010");
    });

    test("an amount of zero or below reads true exactly when the input differs from the reference", () => {
      for (const amount of [0, -5]) {
        assert.equal(answers(by(amount, [3, 3, 4, 4, 3.5])), "00101", `by ${amount}`);
      }
    });

    test("a not-a-number amount reads false and keeps the reference", () => {
      const samples: Sample[] = [
        { input: n(0), by: 10 },
        { input: n(50), by: Number.NaN },
        { input: n(50), by: Number.NaN },
        { input: n(50), by: 10 },
      ];
      assert.equal(answers(samples), "0001");
    });

    test("a not-a-number input reads false and keeps the reference", () => {
      assert.equal(answers(by(10, [0, Number.NaN, 5, Number.NaN, 10])), "00001");
    });

    test("a not-a-number reference gives way to the next input, which reads false as a first sample", () => {
      // NaN, then NaN again: each replaces the reference. 0 replaces it and
      // reads false; 5 is 5 from 0; 10 is 10 from 0.
      assert.equal(answers(by(10, [Number.NaN, Number.NaN, 0, 5, 10])), "00001");
      // A large first number after NaN reads false all the same.
      assert.equal(answers(by(10, [Number.NaN, 100, 100, 120])), "0001");
    });

    test("a not-a-number value kept by the exact comparison gives way to the next input under `by`", () => {
      const samples: Sample[] = [n(Number.NaN), { input: n(0), by: 10 }, { input: n(10), by: 10 }];
      assert.equal(answers(samples), "001");
    });

    test("with the f32 profile, `d` is the rounded difference a 32-bit target computes", () => {
      // 1e8 - 3 is 99999997, which f32 rounds to 1e8 itself, so it meets an
      // amount of 1e8; the f64 profile keeps it 3 under.
      for (const [numerics, expected] of [
        [createF32ProfileNumerics(), "01"],
        [createF64ProfileNumerics(), "00"],
      ] as const) {
        assert.equal(answers(by(1e8, [3, 1e8]), mkCtx(1, numerics)), expected);
      }
    });
  });

  test("`by` over an input that is not a number is ignored: the comparison is exact", () => {
    const samples: Sample[] = [s("a"), s("a"), s("b")].map((input) => ({ input, by: 5 }));
    assert.equal(answers(samples), "001");
    const flags: Sample[] = [TRUE_VALUE, TRUE_VALUE, FALSE_VALUE].map((input) => ({ input, by: 100 }));
    assert.equal(answers(flags), "001");
  });

  test("entering the page forgets the kept value: the next sample is a first one", () => {
    const ctx = mkCtx(1);
    assert.equal(answers([n(1), n(2)], ctx), "01");
    assert.equal(answers([n(3), n(3)], ctx), "00");
    assert.equal(answers(by(10, [50, 60]), ctx), "01");
    assert.equal(answers(by(10, [0, 5]), ctx), "00");
  });

  test("each call site keeps its own value", () => {
    const platform = __test__createPlatformServices();
    const [first, second] = [mkCtx(1, undefined, platform), mkCtx(2, undefined, platform)];
    entry.fn.onPageEntered!(first);
    entry.fn.onPageEntered!(second);
    assert.equal(step(first, n(1)), false);
    assert.equal(step(second, n(2)), false);
    assert.equal(step(first, n(1)), false);
    assert.equal(step(second, n(2)), false);
    assert.equal(step(first, n(2)), true);
  });
});
