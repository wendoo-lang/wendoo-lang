/**
 * A shaper tile: its declared domains, its placement, its call definition and
 * its identity (`docs/specs/shapers.md`, "What a shaper is").
 *
 * A shaper declares what it reads and what it produces, each a bit or a typed
 * value, in a `ShaperSignature` on its action descriptor. Three pairs exist:
 * bit to bit, bit to value, value to value. Reading a value declares
 * `inputType`, producing a value declares `outputType`, and a bit-producing
 * shaper returns a Boolean, which `mkShaperActionDescriptor` writes as the
 * descriptor's `outputType`. The type of `ShaperSignature` admits no other
 * declaration, which the `@ts-expect-error` lines of
 * `kSignaturesTheTypeRefuses` hold the type check to. `BrainTileShaperDef`
 * refuses what the types cannot state: a descriptor of another kind, one with
 * no signature, one whose `outputType` is not the signature's, and one whose
 * call definition has no signal slot.
 *
 * Placement follows from what the shaper produces: a bit-producing shaper
 * stands on a WHEN side, a value-producing one on either side, and neither is
 * `TilePlacement.Inline`, which marks a tile that begins a value.
 *
 * A shaper declares whether it can repeat (`canRepeat`), which the tile picker
 * reads (invariant 26 of `tile-suggestions.instructions.md`); it cannot unless
 * it declares so, and none of core's shapers does.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isActionTileDef, isHeadOnlyTileDef, isInlineTileDef, TilePlacement } from "@wendoo/core/brain";
import { __test__createBrainServices, __test__mkShaperTileDef } from "@wendoo/core/brain/__test__";
import { BrainTileShaperDef, shaperPlacement } from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  bag,
  CoreHostActions,
  CoreTypeIds,
  mkCallDef,
  mkShaperActionDescriptor,
  mkShaperCallDef,
  NIL_VALUE,
  parseTileId,
  type ShaperSignature,
} from "@wendoo/core/runtime";

const kBitToBit: ShaperSignature = { reads: "bit", produces: "bit" };
const kBitToValue: ShaperSignature = { reads: "bit", produces: "value", outputType: CoreTypeIds.Number };
const kValueToValue: ShaperSignature = {
  reads: "value",
  inputType: CoreTypeIds.Number,
  produces: "value",
  outputType: CoreTypeIds.Boolean,
};

/** The shaper descriptor `mkShaperActionDescriptor` builds for `signature`, with no arguments. */
function shaperAction(key: string, signature: ShaperSignature): ActionDescriptor {
  const callDef = mkShaperCallDef(bag());
  const fnEntry = { id: 0, name: key, callDef, isAsync: false as const, fn: { exec: () => NIL_VALUE } };
  return mkShaperActionDescriptor(fnEntry, signature);
}

describe("the domains a shaper declares", () => {
  test("bit to bit returns a Boolean", () => {
    const tile = __test__mkShaperTileDef("domains.bit-bit", kBitToBit);
    assert.deepEqual(tile.signature, kBitToBit);
    assert.deepEqual(tile.action.shaper, kBitToBit);
    assert.equal(tile.action.outputType, CoreTypeIds.Boolean);
  });

  test("bit to value returns its declared output type", () => {
    const tile = __test__mkShaperTileDef("domains.bit-value", kBitToValue);
    assert.deepEqual(tile.signature, kBitToValue);
    assert.equal(tile.action.outputType, CoreTypeIds.Number);
  });

  test("value to value reads its input type and returns its output type, which may differ", () => {
    const tile = __test__mkShaperTileDef("domains.value-value", kValueToValue);
    assert.deepEqual(tile.signature, kValueToValue);
    assert.equal(tile.action.outputType, CoreTypeIds.Boolean);
  });
});

/**
 * Declarations the `ShaperSignature` type refuses. Each line fails the type
 * check unless the type rejects it; nothing runs them.
 */
export const kSignaturesTheTypeRefuses: Record<string, ShaperSignature> = {
  // @ts-expect-error A shaper that reads a value produces a value.
  "a value read into a bit": { reads: "value", inputType: CoreTypeIds.Number, produces: "bit" },
  // @ts-expect-error A value-reading shaper declares its input type.
  "a value read without an input type": { reads: "value", produces: "value", outputType: CoreTypeIds.Number },
  // @ts-expect-error A value-producing shaper declares its output type.
  "a value produced without an output type": { reads: "bit", produces: "value" },
  // @ts-expect-error A bit-reading shaper declares no input type.
  "a bit read with an input type": { reads: "bit", inputType: CoreTypeIds.Number, produces: "bit" },
  // @ts-expect-error A bit-producing shaper declares no output type.
  "a bit produced with an output type": { reads: "bit", produces: "bit", outputType: CoreTypeIds.Number },
  // @ts-expect-error A domain is a bit or a value.
  "a domain other than bit or value": { reads: "signal", produces: "bit" },
};

describe("a shaper descriptor the tile refuses", () => {
  /** Descriptors that each differ from a well-formed one in a fact the types cannot state. */
  const kRefusedDescriptors: Record<string, ActionDescriptor> = {
    "an output type other than the signature's": {
      ...shaperAction("refused.output-type", kBitToValue),
      outputType: CoreTypeIds.String,
    },
    "no signature": { ...shaperAction("refused.no-signature", kBitToBit), shaper: undefined },
    "an action kind other than shaper": { ...shaperAction("refused.kind", kBitToBit), kind: "sensor" },
    "a call definition with no signal slot": {
      ...shaperAction("refused.no-signal", kBitToBit),
      callDef: mkCallDef(bag()),
    },
  };

  for (const [what, action] of Object.entries(kRefusedDescriptors)) {
    test(what, () => {
      assert.throws(() => new BrainTileShaperDef(action.key, action));
    });
  }
});

describe("a shaper's placement follows from what it produces", () => {
  test("a bit-producing shaper stands on a WHEN side", () => {
    const tile = __test__mkShaperTileDef("placement.bit-bit", kBitToBit);
    assert.equal(tile.placement, TilePlacement.WhenSide);
    assert.equal(shaperPlacement(kBitToBit), TilePlacement.WhenSide);
  });

  test("a value-producing shaper stands on either side", () => {
    for (const signature of [kBitToValue, kValueToValue]) {
      const tile = __test__mkShaperTileDef(`placement.${signature.reads}-value`, signature);
      assert.equal(tile.placement, TilePlacement.EitherSide);
    }
  });

  test("no shaper is inline or head-only", () => {
    for (const signature of [kBitToBit, kBitToValue, kValueToValue]) {
      const tile = __test__mkShaperTileDef(`placement.flags.${signature.reads}-${signature.produces}`, signature);
      assert.equal(isInlineTileDef(tile), false);
      assert.equal(isHeadOnlyTileDef(tile), false);
    }
  });

  test("a shaper tile takes no placement", () => {
    const action = shaperAction("placement.given", kBitToBit);
    const tile = new BrainTileShaperDef("placement.given", action, {
      // @ts-expect-error A shaper tile's placement follows from its domains.
      placement: TilePlacement.EitherSide,
    });
    assert.equal(tile.placement, TilePlacement.WhenSide);
  });
});

describe("a shaper tile's identity", () => {
  test("is a tile of kind shaper and area shaper, carrying its action descriptor", () => {
    const tile = __test__mkShaperTileDef("identity.once", kBitToBit);
    assert.equal(tile.kind, "shaper");
    assert.deepEqual(parseTileId(tile.tileId), { area: "shaper", id: "identity.once" });
    assert.equal(tile.shaperId, "identity.once");
    assert.equal(isActionTileDef(tile), true);
    assert.equal(tile.action.kind, "shaper");
  });
});

describe("whether a shaper can repeat", () => {
  test("a shaper that declares nothing cannot; one that declares it can", () => {
    assert.equal(__test__mkShaperTileDef("repeat.default", kBitToBit).canRepeat, false);
    const action = shaperAction("repeat.declared", kValueToValue);
    assert.equal(new BrainTileShaperDef("repeat.declared", action, { canRepeat: true }).canRepeat, true);
    assert.equal(new BrainTileShaperDef("repeat.refused", action, { canRepeat: false }).canRepeat, false);
  });

  test("none of core's shapers can repeat", () => {
    const tiles = __test__createBrainServices().edit.tiles.getAll().toArray();
    const shapers = tiles.filter((tile): tile is BrainTileShaperDef => tile instanceof BrainTileShaperDef);
    assert.ok(
      shapers.some((tile) => tile.shaperId === CoreHostActions.Once.key),
      "core registers its shapers"
    );
    for (const tile of shapers) assert.equal(tile.canRepeat, false, tile.shaperId);
  });
});
