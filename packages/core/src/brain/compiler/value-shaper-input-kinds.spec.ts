/**
 * A value shaper whose signature declares `inputKinds`, a list of native kinds
 * of type, in place of one `inputType`. It reads an operand as it is when the
 * native kind of the operand's type is one of them, a nullable type being of
 * its base type's kind. Else, among the core types Number, Boolean and String
 * whose kinds the list holds, it reads the operand converted to the one a
 * registered conversion reaches at the lowest total cost, the kind the list
 * names first on a tie, recorded and reported (`DataTypeConverted`) as for a
 * shaper of one input type. Any other operand, the nil literal and the failed
 * type aside, is one it cannot read, as for a shaper of one input type: one
 * `DataTypeMismatch` on the shaper, which has the failed type, its call left
 * out of the build while the rest of the rule builds and runs.
 *
 * The tiles are those of the shaper-chain fixture (`../__fixtures__/shaper-chain.ts`,
 * whose header lists them), with core's `changed`, which reads the kinds
 * Number, Boolean, String and Enum, in that order, and these, which this file
 * adds, each sensor reading a fixed value:
 * - `sky`: a sensor of a second enum type, `SkyWeather`, reading `clear`;
 * - `nums`: a sensor of the list-of-numbers type, reading an empty list;
 * - `anything`: a sensor of the `any` type, reading the number 1;
 * - `blank`: a sensor of the unknown type by its type name
 *   `CoreTypeNames.Unknown`, the spelling type inference stores;
 * - `unset`: a variable of the unknown type by its type id `CoreTypeIds.Unknown`;
 * - `either`: a sensor of the union of Number and String;
 * - `maybeNum` and `maybeSky`: sensors of the nullable Number and the
 *   nullable `SkyWeather`;
 * - `meters`: a sensor of `Meters`, a named number type;
 * - struct sensors, each of a struct type of its own name with the registered
 *   conversions given: `gauge` (`Gauge`, to Number at cost 1), `label`
 *   (`Label`, to String at cost 1), `dual` (`Dual`, to Number at cost 2 and to
 *   String at cost 1), `even` (`Even`, to Boolean and to Number, each at cost
 *   1, the Boolean one registered first), `tone` (`Tone`, to `SkyWeather` at
 *   cost 1: an enum type is not a type a value converts to for a kind);
 * - `tag`: a fixture shaper reading the kinds String and Enum, giving true;
 * - `flip`: a fixture shaper reading the kinds Boolean and Number, in that
 *   order, giving true.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import { CoreControlFlowId, type IBrainTileDef, mkControlFlowTileId, mkOperatorTileId } from "@wendoo/core/brain";
import { type BrainBuildDiagnostic, type DiagCode, parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import {
  BrainTileLiteralDef,
  BrainTileSensorDef,
  BrainTileShaperDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  bag,
  CoreOpId,
  CoreTypeIds,
  CoreTypeNames,
  type ExecutionContext,
  mkCallDef,
  mkListValue,
  mkNumberValue,
  mkShaperActionDescriptor,
  mkShaperCallDef,
  NativeType,
  NIL_VALUE,
  type StructValue,
  TRUE_VALUE,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";
import { createShaperChainFixture, type ShaperChainFixture } from "../__fixtures__/shaper-chain";

let fixture: ShaperChainFixture;
let named: Record<string, IBrainTileDef>;
let skyTypeId: TypeId;
let listTypeId: TypeId;

before(() => {
  fixture = createShaperChainFixture();
  const { services } = fixture;
  const types = services.runtime.types;
  skyTypeId = types.addEnumType("SkyWeather", {
    atomId: 2313,
    symbols: List.from([{ key: "clear", label: "clear", value: "clear" }]),
    defaultKey: "clear",
  });
  listTypeId = types.instantiate("List", List.from([CoreTypeIds.Number]));
  let nextId = 0;
  let nextConversionId = 0;
  const convert = (fromType: TypeId, toType: TypeId, cost: number): void => {
    const fn = { exec: () => NIL_VALUE };
    services.shared.conversions.register({ id: 29700 + nextConversionId++, fromType, toType, cost, fn });
  };
  const struct = (name: string, atomId: number, conversions: readonly [TypeId, number][]): TypeId => {
    const typeId = types.addStructType(name, { atomId, fields: List.empty() });
    for (const [toType, cost] of conversions) convert(typeId, toType, cost);
    return typeId;
  };
  const register = (descriptor: ActionDescriptor, exec: (ctx: ExecutionContext) => Value): void => {
    const id = 9500 + nextId++;
    services.runtime.functions.register(19000 + id, descriptor.key, false, { exec }, descriptor.callDef);
    services.runtime.actions.register({ binding: "host", descriptor, id, execSync: exec });
  };
  const sensor = (key: string, outputType: TypeId, read: () => Value): BrainTileSensorDef => {
    const descriptor: ActionDescriptor = { key, kind: "sensor", callDef: mkCallDef(bag()), isAsync: false, outputType };
    register(descriptor, read);
    const tile = new BrainTileSensorDef(key, descriptor);
    services.edit.tiles.registerTileDef(tile);
    return tile;
  };
  const sky = sensor("sky", skyTypeId, () => ({ t: NativeType.Enum, typeId: skyTypeId, v: "clear" }));
  const nums = sensor("nums", listTypeId, () => mkListValue(listTypeId, List.empty<Value>()));
  const anything = sensor("anything", CoreTypeIds.Any, () => mkNumberValue(1));
  const blank = sensor("blank", CoreTypeNames.Unknown, () => mkNumberValue(1));
  const unset = new BrainTileVariableDef("test.unset", "unset", CoreTypeIds.Unknown, "var-unset");
  services.edit.tiles.registerTileDef(unset);
  const eitherTypeId = types.getOrCreateUnionType(List.from([CoreTypeIds.Number, CoreTypeIds.String]));
  const either = sensor("either", eitherTypeId, () => mkNumberValue(1));
  const maybeNum = sensor("maybeNum", types.addNullableType(CoreTypeIds.Number), () => mkNumberValue(1));
  const maybeSky = sensor("maybeSky", types.addNullableType(skyTypeId), () => NIL_VALUE);
  const meters = sensor("meters", types.addNumberType("Meters", 2314), () => mkNumberValue(1));
  const structSensor = (key: string, typeId: TypeId) =>
    sensor(key, typeId, () => ({ t: NativeType.Struct, typeId }) as StructValue);
  const gauge = structSensor("gauge", struct("Gauge", 2315, [[CoreTypeIds.Number, 1]]));
  const label = structSensor("label", struct("Label", 2316, [[CoreTypeIds.String, 1]]));
  const dual = structSensor(
    "dual",
    struct("Dual", 2317, [
      [CoreTypeIds.Number, 2],
      [CoreTypeIds.String, 1],
    ])
  );
  const even = structSensor(
    "even",
    struct("Even", 2318, [
      [CoreTypeIds.Boolean, 1],
      [CoreTypeIds.Number, 1],
    ])
  );
  const tone = structSensor("tone", struct("Tone", 2319, [[skyTypeId, 1]]));
  const kindsShaper = (key: string, kinds: NativeType[]): BrainTileShaperDef => {
    const descriptor = mkShaperActionDescriptor(
      { id: 0, name: key, callDef: mkShaperCallDef(bag()), isAsync: false, fn: { exec: () => TRUE_VALUE } },
      { reads: "value", inputKinds: List.from(kinds), produces: "value", outputType: CoreTypeIds.Boolean }
    );
    register(descriptor, () => TRUE_VALUE);
    const tile = new BrainTileShaperDef(key, descriptor);
    services.edit.tiles.registerTileDef(tile);
    return tile;
  };
  const tag = kindsShaper("tag", [NativeType.String, NativeType.Enum]);
  const flip = kindsShaper("flip", [NativeType.Boolean, NativeType.Number]);
  named = {
    ...fixture.tiles,
    sky,
    nums,
    anything,
    blank,
    unset,
    either,
    maybeNum,
    maybeSky,
    meters,
    gauge,
    label,
    dual,
    even,
    tone,
    tag,
    flip,
    nil: new BrainTileLiteralDef(CoreTypeIds.Nil, undefined, {}, services),
    "1": new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services),
    "+": services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!,
    "(": services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!,
    ")": services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!,
  };
});

/** The tiles a side spelled as space-separated tile names reads as. */
function tiles(side: string): IBrainTileDef[] {
  if (side === "") return [];
  return side.split(" ").map((name) => {
    const tile = named[name];
    assert.ok(tile, `tile ${name}`);
    return tile;
  });
}

/** The editor's check of a rule whose WHEN side is `when` and DO side `doSide`. */
function check(when: string, doSide: string) {
  const { services } = fixture;
  return parseRule(
    List.from(tiles(when)),
    List.from(tiles(doSide)),
    fixture.catalogs,
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
}

/** The type diagnostics of the editor's check of WHEN `when` DO `rec`, by code. */
function typeDiags(when: string): DiagCode[] {
  return check(when, "rec")
    .typeInfo.diags.toArray()
    .map((d) => d.code);
}

/** The type each conversion the editor's check of WHEN `when` DO `rec` records reaches, in the order reported. */
function convertedTo(when: string): (TypeId | undefined)[] {
  return check(when, "rec")
    .typeInfo.diags.toArray()
    .filter((d) => d.code === TypeDiagCode.DataTypeConverted)
    .map((d) => d.params?.expectedTypeIds?.get(0));
}

/** The type inference of the root of `when`'s parse: its type, and whether it failed. */
function rootType(when: string): { inferred: TypeId | undefined; failed: boolean } {
  const result = check(when, "rec");
  const info = result.typeInfo.typeEnv.get(result.whenParseResult.exprs.get(0).nodeId);
  return { inferred: info?.inferred, failed: info?.failed === true };
}

/** The diagnostics of the build of the one-rule brain WHEN `when` DO `doSide`, by code, and whether it gave a program. */
function build(when: string, doSide: string): { codes: DiagCode[]; program: boolean } {
  const { built } = fixture.build([[{ when: tiles(when), do: tiles(doSide) }]]);
  const codes = built.diagnostics.toArray().map((d: BrainBuildDiagnostic) => d.code);
  return { codes, program: built.program !== undefined };
}

describe("a shaper reading a list of kinds of type", () => {
  test("reads an operand of each listed kind as it is, enum values of two enum types included", () => {
    for (const side of ["src changed", "flag changed", "word changed", "mood changed", "sky changed"]) {
      assert.deepEqual(typeDiags(side), [], `WHEN ${side}`);
      assert.deepEqual(rootType(side), { inferred: CoreTypeIds.Boolean, failed: false }, `WHEN ${side}`);
      assert.deepEqual(build(side, "rec"), { codes: [], program: true }, `the build of WHEN ${side}`);
    }
    for (const side of ["word tag", "mood tag", "sky tag"]) {
      assert.deepEqual(typeDiags(side), [], `WHEN ${side}`);
    }
  });

  test("reads the nil literal, as a shaper of one input type does", () => {
    assert.deepEqual(typeDiags("nil changed"), []);
    assert.deepEqual(typeDiags("nil tag"), []);
  });

  test("reads a nullable number, a nullable enum and a named number type as they are", () => {
    for (const side of ["maybeNum changed", "maybeSky changed", "meters changed", "maybeSky tag"]) {
      assert.deepEqual(typeDiags(side), [], `WHEN ${side}`);
      assert.deepEqual(rootType(side), { inferred: CoreTypeIds.Boolean, failed: false }, `WHEN ${side}`);
    }
  });

  test("cannot read a value no registered conversion turns into a listed number, Boolean or string kind", () => {
    // `pos` is a struct with no conversion; `tone` converts to an enum type
    // alone, which no kind reaches by conversion; `gauge` converts to a number,
    // which `tag` does not list.
    for (const side of ["pos changed", "nums changed", "tone changed", "gauge tag"]) {
      assert.deepEqual(typeDiags(side), [TypeDiagCode.DataTypeMismatch], `WHEN ${side}`);
      assert.equal(rootType(side).failed, true, `WHEN ${side}`);
    }
  });

  test("cannot read a value of the `any` type, of the unknown type in either spelling, or of a union", () => {
    for (const side of ["anything changed", "blank changed", "unset changed", "either changed"]) {
      assert.deepEqual(typeDiags(side), [TypeDiagCode.DataTypeMismatch], `WHEN ${side}`);
      assert.equal(rootType(side).failed, true, `WHEN ${side}`);
    }
  });

  test("its problem names no expected type; the operand's type is named", () => {
    const result = check("pos changed", "rec");
    const diag = result.typeInfo.diags.get(0);
    assert.equal(diag.nodeId, result.whenParseResult.exprs.get(0).nodeId, "reported on the shaper");
    assert.equal(diag.params?.expectedTypeIds, undefined);
    assert.deepEqual(diag.params?.actualTypeIds?.toArray(), [fixture.pointTypeId]);
  });

  test("the build reports the problem by its code, leaves the shaper's call out, and builds the rest of the rule", () => {
    for (const [when, doSide] of [
      ["nums changed", "rec"],
      ["anything changed", "rec"],
      ["src", "set pos changed"],
    ]) {
      const { codes, program } = build(when, doSide);
      assert.ok(codes.includes(TypeDiagCode.DataTypeMismatch), `the build of WHEN ${when} DO ${doSide}`);
      assert.equal(program, true, `the build of WHEN ${when} DO ${doSide} gives a program`);
    }
    // The rule runs: its WHEN side reads nothing, and `src` fires the second rule.
    const pages = [
      [
        { when: tiles("pos changed"), do: tiles("rec") },
        { when: tiles("src"), do: tiles("child") },
      ],
    ];
    const observed = fixture.run(pages, { input: [5, 5] }).map((think) => think.log.join(","));
    assert.deepEqual(observed, ["child=5", "child=5"]);
  });

  test("over an operand of the failed type it has the failed type and reports no problem of its own", () => {
    assert.deepEqual(typeDiags("( pos + 1 ) changed"), [TypeDiagCode.NoOverloadForBinaryOp]);
    assert.equal(rootType("( pos + 1 ) changed").failed, true);
  });

  test("over a sensor reading nothing it is not called, and keeps its value", () => {
    const observed = fixture.run([[{ when: tiles("word changed"), do: tiles("rec") }]], { input: [1, null, 1, 2] });
    assert.deepEqual(
      observed.map((think) => think.log.join(",") || "."),
      [".", ".", ".", "rec=true"]
    );
  });
});

describe("a shaper reading a list of kinds of type, over a value of another kind", () => {
  test("reads a value with a registered conversion to a listed kind, converted to it", () => {
    assert.deepEqual(convertedTo("gauge changed"), [CoreTypeIds.Number]);
    assert.deepEqual(convertedTo("label changed"), [CoreTypeIds.String]);
    // A number and a Boolean each convert to a string, which `tag` reads.
    assert.deepEqual(convertedTo("src tag"), [CoreTypeIds.String]);
    assert.deepEqual(convertedTo("flag tag"), [CoreTypeIds.String]);
    for (const side of ["gauge changed", "label changed", "src tag", "flag tag"]) {
      assert.deepEqual(typeDiags(side), [TypeDiagCode.DataTypeConverted], `WHEN ${side}`);
      assert.deepEqual(rootType(side), { inferred: CoreTypeIds.Boolean, failed: false }, `WHEN ${side}`);
    }
  });

  test("converts to the listed kind reached at the lowest cost, whatever the order the list names them", () => {
    // `Dual` reaches a number at cost 2 and a string at cost 1; `changed`
    // names Number before String.
    assert.deepEqual(convertedTo("dual changed"), [CoreTypeIds.String]);
  });

  test("on a tie of cost converts to the kind the list names first", () => {
    // `Even` reaches a Boolean and a number at cost 1 each. `changed` names
    // Number first and `flip` names Boolean first.
    assert.deepEqual(convertedTo("even changed"), [CoreTypeIds.Number]);
    assert.deepEqual(convertedTo("even flip"), [CoreTypeIds.Boolean]);
  });

  test("a struct read by its conversion to a number builds, runs, and compares the converted numbers", () => {
    // A fixture of its own: `pos` reads a `ChainPoint` `{x: input}`, which a
    // conversion registered here turns into its `x`. Two struct values are
    // never the same value, so only the converted numbers give 0 on think 2.
    const own = createShaperChainFixture();
    own.services.shared.conversions.register({
      id: 29790,
      fromType: own.pointTypeId,
      toType: CoreTypeIds.Number,
      cost: 1,
      fn: { exec: (_ctx: ExecutionContext, args) => (args.get(0) as StructValue).v?.get(0) ?? NIL_VALUE },
    });
    const pages = [[{ when: [own.tiles.pos, own.tiles.changed], do: [own.tiles.rec] }]];
    const { built } = own.build(pages);
    assert.deepEqual(
      built.diagnostics.toArray().map((d: BrainBuildDiagnostic) => d.code),
      [TypeDiagCode.DataTypeConverted]
    );
    assert.ok(built.program, "the build gives a program");
    const observed = own.run(pages, { input: [5, 5, 6, 6, 4] });
    assert.deepEqual(
      observed.map((think) => think.log.join(",") || "."),
      [".", ".", "rec=true", ".", "rec=true"]
    );
  });
});
