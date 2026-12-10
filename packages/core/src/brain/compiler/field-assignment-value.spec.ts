/**
 * An assignment to a field stores the value it is given, converted to the
 * field's type as type inference annotated, and evaluates to the stored value
 * wherever its value is read: as an operand, inside a group, as the value of
 * another assignment. An assignment to a field of an object that is falsy
 * stores nothing and evaluates to nothing. A field stored by name (`SET_FIELD`,
 * taken when the object's static type is not a struct type the registry
 * holds) follows the same rule.
 *
 * Fixture: `Vec`, a struct type with the fields `x` (number), `s` (string) and
 * `f` (boolean), starting at `x` = 3, `s` = "" and `f` = true; `$vec` and
 * `$lost`, variables of `Vec`, `$lost` set to nothing before the rule runs;
 * `$phantom`, a variable of a struct type no registry holds, with an accessor
 * `x` of its own, nothing unless a test sets it; `$out`, a variable of the
 * `any` type, set to 99 before the rule runs so a stored nothing shows; and
 * `$flag`, a boolean variable. Each test runs one DO side on the VM and reads
 * the variables back.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment, List, type WendooModule } from "@wendoo/core";
import {
  CoreControlFlowId,
  type IBrainTileDef,
  mkAccessorTileId,
  mkControlFlowTileId,
  mkOperatorTileId,
} from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { parseBrainTiles, valueTypeOf } from "@wendoo/core/brain/compiler";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileAccessorDef, BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreOpId,
  CoreTypeIds,
  type ErrorValue,
  FALSE_VALUE,
  mkClosedStructValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type StructValue,
  TRUE_VALUE,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";

const kVecTypeId = mkTypeId(NativeType.Struct, "AssignValueVec");
const kPhantomTypeId = mkTypeId(NativeType.Struct, "AssignValuePhantom");
const kX = 0;
const kS = 1;
const kF = 2;

/** A `Vec` holding `x`, `s` and `f`. */
function mkVec(x: number, s: string, f: boolean): StructValue {
  return mkClosedStructValue(
    kVecTypeId,
    List.from<Value>([mkNumberValue(x), mkStringValue(s), f ? TRUE_VALUE : FALSE_VALUE])
  );
}

/** The variables a test reads back after its rule ran, and the faults the VM raised. */
interface Outcome {
  readonly vec: Value | undefined;
  readonly lost: Value | undefined;
  readonly phantom: Value | undefined;
  readonly out: Value | undefined;
  readonly flag: Value | undefined;
  readonly faults: ErrorValue[];
}

/** An environment holding `Vec`, a one-rule brain, and the side tokens of this file. */
function newBrain() {
  const module: WendooModule = {
    id: "field-assignment-value-spec-host",
    install(api): void {
      api.defineType({
        coreType: NativeType.Struct,
        typeId: kVecTypeId,
        name: "AssignValueVec",
        atomId: 1040,
        fields: List.from([
          { name: "x", typeId: CoreTypeIds.Number, fieldIndex: kX },
          { name: "s", typeId: CoreTypeIds.String, fieldIndex: kS },
          { name: "f", typeId: CoreTypeIds.Boolean, fieldIndex: kF },
        ]),
        zero: mkVec(3, "", true),
        accessors: true,
      });
    },
  };
  const environment = createWendooEnvironment({ modules: [coreModule(), module] });
  const services = environment.brainServices;
  const brainDef = BrainDef.emptyBrainDef(services, "Field Assignment Value Brain");
  const rule = (brainDef.pages().get(0) as BrainPageDef).children().get(0) as BrainRuleDef;
  const register = <T extends IBrainTileDef>(tile: T): T => {
    brainDef.catalog().registerTileDef(tile);
    return tile;
  };
  const variable = (name: string, typeId: TypeId) =>
    register(new BrainTileVariableDef(`variable:assign-value.${name}`, name, typeId, `assign-value.${name}`));
  const tokens: Record<string, IBrainTileDef> = {
    $vec: variable("vec", kVecTypeId),
    $lost: variable("lost", kVecTypeId),
    $phantom: variable("phantom", kPhantomTypeId),
    $out: variable("out", CoreTypeIds.Any),
    $flag: variable("flag", CoreTypeIds.Boolean),
    x: services.edit.tiles.get(mkAccessorTileId(kVecTypeId, "x"))!,
    s: services.edit.tiles.get(mkAccessorTileId(kVecTypeId, "s"))!,
    f: services.edit.tiles.get(mkAccessorTileId(kVecTypeId, "f"))!,
    px: register(new BrainTileAccessorDef(kPhantomTypeId, "x", CoreTypeIds.Number)),
    "=": services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!,
    and: services.edit.tiles.get(mkOperatorTileId(CoreOpId.And))!,
    or: services.edit.tiles.get(mkOperatorTileId(CoreOpId.Or))!,
    "(": services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!,
    ")": services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!,
    true: register(new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, services)),
    false: register(new BrainTileLiteralDef(CoreTypeIds.Boolean, false, {}, services)),
    0: register(new BrainTileLiteralDef(CoreTypeIds.Number, 0, {}, services)),
    5: register(new BrainTileLiteralDef(CoreTypeIds.Number, 5, {}, services)),
    7: register(new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, services)),
    '"5"': register(new BrainTileLiteralDef(CoreTypeIds.String, "5", {}, services)),
    '"abc"': register(new BrainTileLiteralDef(CoreTypeIds.String, "abc", {}, services)),
  };
  for (const [token, tile] of Object.entries(tokens)) assert.ok(tile, `side token ${token}`);
  /** The tiles of `side`, tokens separated by spaces. */
  const tilesOf = (side: string): IBrainTileDef[] => side.split(" ").map((token) => tokens[token]);
  return { environment, services, brainDef, rule, tilesOf };
}

/**
 * Builds a one-rule brain whose DO side is `side`, starts it, sets `$lost` to
 * nothing, `$out` to 99 and `$phantom` to `phantom`, runs one think, and reads
 * the variables back. Asserts the brain built with no error.
 */
function runDo(side: string, phantom: Value = NIL_VALUE): Outcome {
  const { environment, brainDef, rule, tilesOf } = newBrain();
  for (const tile of tilesOf(side)) __test__appendTile(rule.do(), tile);
  const build = environment.linkBrain(brainDef);
  assert.deepEqual(
    build.diagnostics
      .toArray()
      .filter((d) => d.severity === "error")
      .map((d) => d.code),
    [],
    `${side} builds`
  );
  const faults: ErrorValue[] = [];
  const brain = environment.createBrain(brainDef, {
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
    },
  });
  brain.startup();
  brain.setVariable("lost", NIL_VALUE);
  brain.setVariable("out", mkNumberValue(99));
  brain.setVariable("phantom", phantom);
  brain.think(16);
  return {
    vec: brain.getVariable("vec"),
    lost: brain.getVariable("lost"),
    phantom: brain.getVariable("phantom"),
    out: brain.getVariable("out"),
    flag: brain.getVariable("flag"),
    faults,
  };
}

/** The field `fieldIndex` of the struct `value`. */
function fieldOf(value: Value | undefined, fieldIndex: number): Value | undefined {
  return (value as StructValue | undefined)?.v?.at(fieldIndex);
}

/** The type type inference gives the expression `side` parses to. */
function typeOf(side: string): TypeId | undefined {
  const { services, tilesOf } = newBrain();
  const parsed = parseBrainTiles(
    List.from(tilesOf(side)),
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
  return valueTypeOf(parsed.exprs.get(0), services.shared.conversions, services.runtime.types);
}

describe("a field assignment whose value is read evaluates to the value it stores", () => {
  test("an operand that converts to a boolean converts the stored value, not the object", () => {
    for (const [value, expected, fieldIndex, stored] of [
      ['( $vec s = "abc" ) or false', TRUE_VALUE, kS, mkStringValue("abc")],
      ["true and ( $vec x = 0 )", FALSE_VALUE, kX, mkNumberValue(0)],
      ["( $vec x = 0 ) or false", FALSE_VALUE, kX, mkNumberValue(0)],
    ] as const) {
      assert.equal(typeOf(value), CoreTypeIds.Boolean, `${value} is a boolean`);
      const outcome = runDo(`$out = ${value}`);
      assert.deepEqual(outcome.out, expected, `${value} evaluates to its type's value`);
      assert.deepEqual(fieldOf(outcome.vec, fieldIndex), stored, `${value} stores its value`);
    }
  });

  test("a boolean field's stored value decides an `and`, and a boolean variable holds it", () => {
    assert.equal(typeOf("true and ( $vec f = false )"), CoreTypeIds.Boolean);
    const asValue = runDo("$out = true and ( $vec f = false )");
    assert.deepEqual(asValue.out, FALSE_VALUE);
    assert.deepEqual(fieldOf(asValue.vec, kF), FALSE_VALUE);

    const assigned = runDo("$flag = true and ( $vec f = false )");
    assert.deepEqual(assigned.flag, FALSE_VALUE, "the boolean variable holds a boolean");
  });

  test("the value is the one given, converted to the field's type", () => {
    const toText = runDo("$out = ( $vec s = 7 )");
    assert.deepEqual(toText.out, mkStringValue("7"));
    assert.deepEqual(fieldOf(toText.vec, kS), mkStringValue("7"));

    const toNumber = runDo('$out = ( $vec x = "5" )');
    assert.deepEqual(toNumber.out, mkNumberValue(5));
    assert.deepEqual(fieldOf(toNumber.vec, kX), mkNumberValue(5));
  });

  test("a falsy object stores nothing and the assignment evaluates to nothing", () => {
    const asValue = runDo("$out = ( $lost x = 5 )");
    assert.deepEqual(asValue.out, NIL_VALUE);
    assert.deepEqual(asValue.lost, NIL_VALUE, "nothing is stored");

    // Nothing is falsy: `and` evaluates to it.
    const asOperand = runDo("$out = true and ( $lost f = true )");
    assert.deepEqual(asOperand.out, NIL_VALUE);
    assert.deepEqual(asOperand.faults, []);
  });
});

describe("a field stored by name follows the same rule", () => {
  test("a falsy object stores nothing and does not fault, discarded or read", () => {
    const discarded = runDo("$phantom px = 5");
    assert.deepEqual(discarded.faults, [], "the store is skipped, not faulted");
    assert.deepEqual(discarded.phantom, NIL_VALUE);

    const read = runDo("$out = ( $phantom px = 5 )");
    assert.deepEqual(read.faults, []);
    assert.deepEqual(read.out, NIL_VALUE);
  });

  test("a present object stores the converted value and the assignment evaluates to it", () => {
    const discarded = runDo("$phantom px = 5", mkVec(3, "", true));
    assert.deepEqual(discarded.faults, []);
    assert.deepEqual(fieldOf(discarded.phantom, kX), mkNumberValue(5));

    const read = runDo('$out = ( $phantom px = "5" )', mkVec(3, "", true));
    assert.deepEqual(read.faults, []);
    assert.deepEqual(read.out, mkNumberValue(5));
    assert.deepEqual(fieldOf(read.phantom, kX), mkNumberValue(5));
  });
});
