/**
 * The tile picker and a run of shapers (invariant 26 of
 * `.github/instructions/tile-suggestions.instructions.md`).
 *
 * A run is the shapers that each read the one before it, from the signal of a
 * shaper placed at the position down to the first operand that is no shaper;
 * bit shapers and value shapers belong to one run. Parentheses directly around
 * a shaper are no node of the parse and do not end its run; any other
 * expression does, an accessor included, and a shaper inside another shaper's
 * argument value is not in that shaper's run. A shaper is matched by tile,
 * whatever its arguments. The picker does not offer a shaper that its run already
 * holds unless the shaper declares `canRepeat`; one that does is offered
 * without limit. It is the picker's rule alone: the parser, type checking and
 * the build take any repeat and report nothing. Every offer but a repeated
 * shaper is the one the other invariants give.
 *
 * The tiles are the shaper-chain fixture's (`../__fixtures__/shaper-chain.ts`,
 * whose header lists them), none of whose shapers can repeat, with the number
 * literal `1`, core's `+` and `<`, the parentheses, the accessor `.x` of the
 * struct `pos` reads, and four shapers this file adds, none taking an
 * argument: `pt` (Number to that struct), which cannot repeat, and three that
 * can, `brep` (bit to bit), `crep` (bit to Number) and `vrep` (Number to
 * Number).
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import {
  CoreControlFlowId,
  type IBrainTileDef,
  mkAccessorTileId,
  mkControlFlowTileId,
  mkOperatorTileId,
  RuleSide,
} from "@wendoo/core/brain";
import { parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainTileAccessorDef, BrainTileLiteralDef, BrainTileShaperDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreTypeIds,
  mkShaperActionDescriptor,
  mkShaperCallDef,
  NIL_VALUE,
  type ShaperSignature,
  type TypeId,
} from "@wendoo/core/runtime";
import { createShaperChainFixture, type ShaperChainFixture } from "../__fixtures__/shaper-chain";

let fixture: ShaperChainFixture;
let named: Record<string, IBrainTileDef>;

/** A shaper `key` with `signature`, taking no argument, that can repeat when `canRepeat` says so. */
function noArgShaper(key: string, signature: ShaperSignature, canRepeat: boolean): BrainTileShaperDef {
  const fnEntry = { id: 0, name: key, callDef: mkShaperCallDef(bag()), isAsync: false as const };
  const action = mkShaperActionDescriptor({ ...fnEntry, fn: { exec: () => NIL_VALUE } }, signature);
  return new BrainTileShaperDef(key, action, { canRepeat });
}

before(() => {
  fixture = createShaperChainFixture();
  const { services } = fixture;
  const core = (tileId: string): IBrainTileDef => {
    const tile = services.edit.tiles.get(tileId);
    assert.ok(tile, `core tile ${tileId}`);
    return tile;
  };
  const numberTo = (outputType: TypeId): ShaperSignature => ({
    reads: "value",
    inputType: CoreTypeIds.Number,
    produces: "value",
    outputType,
  });
  const pt = noArgShaper("pt", numberTo(fixture.pointTypeId), false);
  const brep = noArgShaper("brep", { reads: "bit", produces: "bit" }, true);
  const crep = noArgShaper("crep", { reads: "bit", produces: "value", outputType: CoreTypeIds.Number }, true);
  const vrep = noArgShaper("vrep", numberTo(CoreTypeIds.Number), true);
  for (const tile of [pt, brep, crep, vrep]) services.edit.tiles.registerTileDef(tile);
  const x =
    services.edit.tiles.get(mkAccessorTileId(fixture.pointTypeId, "x")) ??
    new BrainTileAccessorDef(fixture.pointTypeId, "x", CoreTypeIds.Number);
  if (!services.edit.tiles.has(x.tileId)) services.edit.tiles.registerTileDef(x);
  named = {
    ...fixture.tiles,
    pt,
    ".x": x,
    brep,
    crep,
    vrep,
    "1": new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services),
    "+": core(mkOperatorTileId(CoreOpId.Add)),
    "<": core(mkOperatorTileId(CoreOpId.LessThan)),
    "(": core(mkControlFlowTileId(CoreControlFlowId.OpenParen)),
    ")": core(mkControlFlowTileId(CoreControlFlowId.CloseParen)),
  };
});

/** The tiles a side spelled as space-separated tile names reads as. */
function tiles(spelled: string): IBrainTileDef[] {
  if (spelled === "") return [];
  return spelled.split(" ").map((name) => {
    const tile = named[name];
    assert.ok(tile, `tile ${name}`);
    return tile;
  });
}

/** The names of the tiles offered on `side` after the tiles `spelled`, or at `index` of them. */
function offered(side: RuleSide, spelled: string, index?: number): string[] {
  const offer = suggestTiles(
    buildInsertionContext({ side, existingTiles: List.from(tiles(spelled)), positionIndex: index }),
    fixture.catalogs,
    fixture.services
  );
  return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => {
    const name = Object.keys(named).find((key) => named[key].tileId === s.tileDef.tileId);
    return name ?? s.tileDef.tileId;
  });
}

/** The names of the catalog's bit shapers, in catalog order, but those `except` names. */
function bitShapersBut(...except: string[]): string[] {
  return fixture.services.edit.tiles
    .getAll()
    .toArray()
    .filter((tile) => tile instanceof BrainTileShaperDef && tile.signature.produces === "bit")
    .map((tile) => Object.keys(named).find((key) => named[key].tileId === tile.tileId) ?? tile.tileId)
    .filter((name) => !except.includes(name));
}

/** The names of the shapers offered on a WHEN side after the tiles `spelled`. */
function shapersAfter(spelled: string): string[] {
  return offered(RuleSide.When, spelled).filter((name) => named[name]?.kind === "shaper");
}

/** Every diagnostic code the editor's check gives a rule whose WHEN side is `when` and DO side `doSide`. */
function problems(when: string, doSide = ""): number[] {
  const { services } = fixture;
  const result = parseRule(
    List.from(tiles(when)),
    List.from(tiles(doSide)),
    fixture.catalogs,
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
  return [
    ...result.whenParseResult.diags.toArray(),
    ...result.doParseResult.diags.toArray(),
    ...result.typeInfo.diags.toArray().filter((d) => d.code !== TypeDiagCode.DataTypeConverted),
  ].map((d) => d.code);
}

describe("a shaper that cannot repeat is not offered in a run that holds it", () => {
  test("a shaper declares nothing and cannot repeat; none of the fixture's can", () => {
    for (const name of ["once", "inv", "gate", "count", "threshold", "smooth", "plus"]) {
      assert.equal((named[name] as BrainTileShaperDef).canRepeat, false, name);
    }
  });

  test("after a bit shaper, every bit shaper but that one; after two, every one but those two", () => {
    assert.deepEqual(shapersAfter("src once"), bitShapersBut("once"));
    assert.deepEqual(shapersAfter("src once inv"), bitShapersBut("once", "inv"));
  });

  test("after a value shaper, the value shapers but that one and the bit shapers", () => {
    const after = shapersAfter("src smooth");
    assert.ok(!after.includes("smooth"), "src smooth: no smooth");
    for (const name of ["plus", "threshold", "count", "once", "vrep"]) assert.ok(after.includes(name), name);
  });

  test("bit shapers and value shapers belong to one run, through a shaper of either kind", () => {
    // `count` reads a bit and gives a number, `threshold` reads that number.
    const after = shapersAfter("src count threshold");
    assert.ok(!after.includes("count") && !after.includes("threshold"), "src count threshold: neither");
    assert.ok(after.includes("bitNumber") && after.includes("once"), "src count threshold: bitNumber and once");
    const chain = shapersAfter("src smooth threshold once");
    assert.ok(!chain.includes("once"), "src smooth threshold once: no once");
    assert.ok(chain.includes("inv"), "src smooth threshold once: inv");
  });

  test("a shaper is matched by tile, whatever its arguments", () => {
    assert.ok(!shapersAfter("src gate 1").includes("gate"), "src gate 1: no gate");
    assert.ok(!shapersAfter("src plus 1").includes("plus"), "src plus 1: no plus");
  });
});

describe("where a run ends", () => {
  test("parentheses directly around a shaper do not end its run", () => {
    assert.ok(!shapersAfter("( src smooth )").includes("smooth"), "( src smooth )");
    assert.ok(!shapersAfter("( src count ) threshold").includes("count"), "( src count ) threshold");
  });

  test("any other expression does: a group around a sum, a sum, a comparison", () => {
    for (const side of ["( src smooth + 1 )", "src smooth + 1", "src smooth < src"]) {
      assert.ok(shapersAfter(side).includes("smooth"), side);
    }
    assert.ok(shapersAfter("src count < 1").includes("once"), "src count < 1: once");
  });

  test("an accessor between two shapers ends the run", () => {
    // `.x` reads the struct `pt` gives; a `pt` after it reads the number.
    assert.ok(!shapersAfter("src pt").includes("pt"), "src pt: no pt");
    assert.ok(shapersAfter("src pt .x").includes("pt"), "src pt .x: pt");
  });

  test("a shaper inside another shaper's argument value is not in that shaper's run", () => {
    // `smooth` after the group ends `plus`'s value and reads `plus`'s call.
    assert.ok(shapersAfter("src plus ( src smooth )").includes("smooth"), "src plus ( src smooth )");
    assert.ok(!shapersAfter("src plus ( src smooth )").includes("plus"), "src plus ( src smooth ): no plus");
  });

  test("a position is judged by the tiles before it alone", () => {
    // At `inv`'s index the tiles before it are `src once`: `inv` stands later.
    const at = offered(RuleSide.When, "src once inv", 2);
    assert.ok(at.includes("inv") && !at.includes("once"), "at the index of inv in src once inv");
    assert.ok(offered(RuleSide.When, "src once once", 1).includes("once"), "at the index of the first once");
  });
});

describe("a shaper that can repeat is offered without limit", () => {
  test("a bit shaper, after itself twice and with another shaper between", () => {
    for (const side of ["src brep", "src brep brep", "src brep brep brep", "src brep once", "src brep once brep"]) {
      assert.ok(shapersAfter(side).includes("brep"), side);
    }
    assert.ok(!shapersAfter("src brep once brep").includes("once"), "src brep once brep: no once");
  });

  test("a value shaper reading a bit, after itself twice and with another shaper between", () => {
    for (const side of ["src crep", "src crep crep", "src crep smooth", "src crep smooth crep"]) {
      assert.ok(shapersAfter(side).includes("crep"), side);
    }
    assert.ok(!shapersAfter("src crep smooth crep").includes("smooth"), "src crep smooth crep: no smooth");
  });

  test("a value shaper reading a value, after itself twice and with another shaper between, on either side", () => {
    for (const side of ["src vrep", "src vrep vrep", "src vrep smooth", "src vrep smooth vrep"]) {
      assert.ok(shapersAfter(side).includes("vrep"), side);
    }
    assert.ok(offered(RuleSide.Do, "set src vrep vrep").includes("vrep"), "DO set src vrep vrep");
    assert.ok(!offered(RuleSide.Do, "set src smooth").includes("smooth"), "DO set src smooth: no smooth");
  });
});

describe("the picker's rule alone", () => {
  test("the editor's check takes a repeat and reports nothing", () => {
    for (const when of [
      "src once once",
      "src smooth smooth",
      "( src smooth ) smooth",
      "src gate 1 gate 1",
      "src count count",
    ]) {
      assert.deepEqual(problems(when, "rec"), [], `WHEN ${when}`);
    }
    assert.deepEqual(problems("", "set src smooth smooth"), [], "DO set src smooth smooth");
  });

  test("a brain holding a repeat builds and runs", () => {
    const { src, once, smooth, rec } = fixture.tiles;
    const { built } = fixture.build([[{ when: [src, smooth, smooth, once, once], do: [rec] }]]);
    assert.deepEqual(built.diagnostics.toArray(), []);
    const run = fixture.run([[{ when: [src, smooth, smooth, once, once], do: [rec] }]], { input: [0, 5, 6, 0, 7] });
    assert.deepEqual(
      run.map((think) => think.log.join(",") || "."),
      [".", "rec=5", ".", ".", "rec=7"]
    );
  });

  test("on a side holding a repeat, every other offer is the one the side gives with another shaper in its place", () => {
    // Appending offered tiles never reaches `src gate gate`; inserting an
    // offered `gate` before the one in `src gate` does. The second `gate`'s
    // arguments and the shapers its run does not hold are offered, as after
    // `src inv gate`.
    const others = (side: RuleSide, spelled: string) =>
      offered(side, spelled).filter((name) => named[name]?.kind !== "shaper");
    assert.deepEqual(others(RuleSide.When, "src gate gate"), others(RuleSide.When, "src inv gate"));
    assert.ok(others(RuleSide.When, "src gate gate").includes("by"), "src gate gate: gate's word by");
    assert.deepEqual(shapersAfter("src gate gate"), bitShapersBut("gate"));
    assert.deepEqual(others(RuleSide.When, "src plus plus"), others(RuleSide.When, "src smooth plus"));
    assert.deepEqual(others(RuleSide.Do, "set src plus plus"), others(RuleSide.Do, "set src smooth plus"));
    assert.ok(others(RuleSide.Do, "set src plus plus").includes("by"), "DO set src plus plus: plus's word by");
  });
});
