/**
 * The host body of core's `mapped`, called directly with a context of test
 * platform services, one sample per call.
 *
 * `mapped` reads a number `x` and remaps it from the input range (`from`,
 * 0 left out, to the input `to`) onto the output range (`as`, 0 left out, to
 * the output `to`, 1 left out). With `r` the profile's result rounding:
 *
 * ```
 * span = r(inHigh - inLow)
 * if span == 0: outLow
 * t = r(r(x - inLow) / span)
 * if t <= 0: outLow
 * if t >= 1: outHigh
 * else: r(outLow + r(t * r(outHigh - outLow)))
 * ```
 *
 * Testing `t` first makes both end points exact, and an input past either end
 * reads as that end. A reversed range on either side inverts the mapping. A
 * not-a-number follows the arithmetic. An input `to` not placed gives nothing.
 * It keeps no state.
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
  type ExecutionContext,
  getSlotId,
  isNumberValue,
  mkNumberValue,
  mkParameterTileId,
  NIL_VALUE,
  type ProfileNumerics,
  type Value,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

/** The parameters of one `mapped` call, each left out where undefined. */
interface Ranges {
  readonly from?: number;
  readonly inTo?: number;
  readonly as?: number;
  readonly outTo?: number;
}

let entry: BrainSyncFunctionEntry;
let slots: Record<keyof Ranges, number>;

before(() => {
  const found = __test__createBrainServices().runtime.functions.get(CoreHostActions.Mapped.key);
  assert.ok(found, "the mapped function is registered");
  assert.equal(found.isAsync, false);
  entry = found as BrainSyncFunctionEntry;
  const slot = (id: CoreParameterId) => getSlotId(entry.callDef, mkParameterTileId(id));
  slots = {
    from: slot(CoreParameterId.From),
    inTo: slot(CoreParameterId.InputTo),
    as: slot(CoreParameterId.As),
    outTo: slot(CoreParameterId.OutputTo),
  };
});

/** The raw result `mapped` gives for `x` with `ranges`, computing by `numerics` (f64 when left out). */
function mappedValue(x: number, ranges: Ranges, numerics: ProfileNumerics = createF64ProfileNumerics()): Value {
  const overrides: Partial<ExecutionContext> = { currentCallSiteId: 1 };
  const services = __test__createPlatformServices({ app: { numerics } });
  const ctx = { services, fiberId: 0, time: 0, dt: 0, currentTick: 0, ...overrides } as ExecutionContext;
  const args = List.from<Value>([mkNumberValue(x), NIL_VALUE, NIL_VALUE, NIL_VALUE, NIL_VALUE]);
  for (const key of ["from", "inTo", "as", "outTo"] as const) {
    const value = ranges[key];
    if (value !== undefined) args.set(slots[key], mkNumberValue(value));
  }
  return entry.fn.exec(ctx, args);
}

/** What `mapped` gives for each input of `inputs` with `ranges`, computing by `numerics`. */
function mapped(inputs: readonly number[], ranges: Ranges, numerics?: ProfileNumerics): number[] {
  return inputs.map((x) => {
    const result = mappedValue(x, ranges, numerics);
    assert.ok(isNumberValue(result), `a number for ${x}`);
    return result.v;
  });
}

describe("mapped", () => {
  test("its slots follow the signal in call-spec order: from, the input to, as, the output to", () => {
    assert.deepEqual(slots, { from: 1, inTo: 2, as: 3, outTo: 4 });
  });

  test("it remaps the input range onto the output range proportionally", () => {
    assert.deepEqual(mapped([0, 50, 100, 20], { from: 0, inTo: 100, as: 0, outTo: 9 }), [0, 4.5, 9, 1.8]);
    assert.deepEqual(mapped([10, 30, 50], { from: 10, inTo: 50, as: 2, outTo: 4 }), [2, 3, 4]);
  });

  test("`from` and `as` left out are 0, and the output `to` left out is 1", () => {
    assert.deepEqual(mapped([0, 25, 50], { inTo: 50 }), [0, 0.5, 1]);
    assert.deepEqual(mapped([10, 30, 50], { inTo: 50, from: 10 }), [0, 0.5, 1]);
    assert.deepEqual(mapped([0, 25, 50], { inTo: 50, as: -1 }), [-1, 0, 1]);
    assert.deepEqual(mapped([0, 25, 50], { inTo: 50, outTo: 3 }), [0, 1.5, 3]);
  });

  test("an input past either end of the input range reads as that end of the output range", () => {
    assert.deepEqual(mapped([-10, -0.5, 100.5, 1000], { from: 0, inTo: 100, as: 0, outTo: 9 }), [0, 0, 9, 9]);
  });

  test("a reversed output range inverts the mapping, past either end included", () => {
    assert.deepEqual(mapped([-10, 0, 25, 100, 150], { from: 0, inTo: 100, as: 9, outTo: 0 }), [9, 9, 6.75, 0, 0]);
  });

  test("a reversed input range is the same line through the same two points", () => {
    assert.deepEqual(mapped([150, 100, 75, 0, -10], { from: 100, inTo: 0, as: 0, outTo: 9 }), [0, 0, 2.25, 9, 9]);
  });

  test("an input range of zero width gives the low end of the output range for every input", () => {
    assert.deepEqual(mapped([4, 5, 6], { from: 5, inTo: 5, as: 2, outTo: 7 }), [2, 2, 2]);
    // The output `to` is 9 here and the input `to` 1, as `mapped to 1 as 1 from 1 to 9` places them.
    assert.deepEqual(mapped([0, 1, 2], { inTo: 1, as: 1, from: 1, outTo: 9 }), [1, 1, 1]);
  });

  test("both end points are exact where the line through them rounds short of an end", () => {
    // -3 + (0.3 - -3) is 0.2999999999999998, and 1.1 + (0.1 - 1.1) is
    // 0.10000000000000009, both inside the output range: a body that does not
    // test `t` first gives those at the input range's high end.
    assert.deepEqual(mapped([0, 1], { inTo: 1, as: -3, outTo: 0.3 }), [-3, 0.3]);
    assert.deepEqual(mapped([0, 1], { inTo: 1, as: 1.1, outTo: 0.1 }), [1.1, 0.1]);
  });

  test("each step rounds by the profile, in the order the formula states", () => {
    // 1 of 0 to 3 onto 0 to 7: `t` is 1 / 3 rounded first, then times 7. At
    // f32 that is fround(fround(1 / 3) * 7), 2.3333335; dividing last, or
    // rounding only the result, gives fround(7 / 3), 2.3333333. At f64 the two
    // orders give 2.333333333333333 and 2.3333333333333335.
    const ranges = { inTo: 3, as: 0, outTo: 7 };
    const f32 = mapped([1], ranges, createF32ProfileNumerics());
    assert.deepEqual(f32, [Math.fround(Math.fround(1 / 3) * 7)]);
    assert.notEqual(f32[0], Math.fround(7 / 3));
    assert.deepEqual(mapped([1], ranges), [(1 / 3) * 7]);
    assert.notEqual((1 / 3) * 7, 7 / 3);
    // 33 of 0 to 100 onto 0 to 9 is fround(fround(0.33) * 9) at f32 and 0.33 * 9 at f64.
    const quarter = { from: 0, inTo: 100, as: 0, outTo: 9 };
    assert.deepEqual(mapped([33], quarter, createF32ProfileNumerics()), [Math.fround(Math.fround(0.33) * 9)]);
    assert.deepEqual(mapped([33], quarter), [0.33 * 9]);
  });

  test("a not-a-number input gives not-a-number", () => {
    assert.ok(Number.isNaN(mapped([Number.NaN], { from: 0, inTo: 100, as: 0, outTo: 9 })[0]));
    assert.ok(Number.isNaN(mapped([Number.NaN], { inTo: 50 }, createF32ProfileNumerics())[0]));
  });

  test("a not-a-number bound follows the arithmetic", () => {
    // A not-a-number span is not 0 and makes `t` not-a-number, which no end
    // test claims; the line's low end is read only where `t` reaches it.
    assert.ok(Number.isNaN(mapped([5], { inTo: Number.NaN })[0]));
    assert.ok(Number.isNaN(mapped([5], { inTo: 10, as: Number.NaN })[0]));
    assert.deepEqual(mapped([10], { inTo: 10, as: Number.NaN }), [1]);
  });

  test("with the input `to` not placed it gives nothing", () => {
    assert.equal(mappedValue(5, { from: 0, as: 0, outTo: 9 }), NIL_VALUE);
  });

  test("it keeps no state: one call site gives the same for the same input", () => {
    const ranges = { inTo: 10 };
    assert.deepEqual(mapped([5, 10, 5, 0, 5], ranges), [0.5, 1, 0.5, 0, 0.5]);
    assert.equal(entry.fn.onPageEntered, undefined);
  });
});
