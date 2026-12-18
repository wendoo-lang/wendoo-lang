/**
 * Tile suggestion language service tests.
 *
 * Verifies that suggestTiles returns the correct tile suggestions based on
 * insertion context, rule side, type constraints, action call specs,
 * operator overloads, parentheses depth, and capability requirements. Every
 * environment's catalog holds none of core's value shapers
 * (`__test__removeCoreValueShapers`).
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { coreModule, createWendooEnvironment, List, type ReadonlyList, UniqueSet } from "@wendoo/core";
import {
  type BrainServices,
  CoreCapabilityBits,
  CoreControlFlowId,
  type IBrainTileDef,
  type ITileCatalog,
  isHeadOnlyTileDef,
  mkAccessorTileId,
  mkControlFlowTileId,
  mkLiteralTileId,
  mkOperatorTileId,
  mkVariableTileId,
  RuleSide,
  RuleTriggerMode,
  TilePlacement,
} from "@wendoo/core/brain";
import {
  __test__appendTile,
  __test__createBrainServices,
  __test__removeCoreValueShapers,
} from "@wendoo/core/brain/__test__";
import type { ActuatorExpr, Expr } from "@wendoo/core/brain/compiler";
import {
  beginsOperand,
  diagnosticSeverity,
  getRuleWhenResultType,
  ParseDiagCode,
  parseBrainTiles,
  parseRule,
  ruleSideSurroundings,
  runBrainLinkPipeline,
  TypeDiagCode,
} from "@wendoo/core/brain/compiler";
import {
  type __test__GrammarHarness,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import {
  availableTriggerModes,
  buildInsertionContext,
  countUnclosedParens,
  getTileOutputType,
  type InsertionContext,
  suggestTiles,
  TileCompatibility,
  type TileSuggestionResult,
} from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileModifierDef,
  type BrainTileOperatorDef,
  BrainTileOutputDef,
  BrainTilePageDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileShaperDef,
  BrainTileVariableDef,
  TileCatalog,
} from "@wendoo/core/brain/tiles";
import type { BrainActionCallSpec, ExecutionContext } from "@wendoo/core/runtime";
import {
  bag,
  CoreHostActions,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  CoreTypeNames,
  choice,
  conditional,
  type IConversionRegistry,
  type ITypeRegistry,
  isDeclaredArgSlot,
  mkActionDescriptor,
  mkActuatorTileId,
  mkCallDef,
  mkModifierTileId,
  mkParameterTileId,
  mkSensorTileId,
  mkShaperTileId,
  mod,
  NIL_VALUE,
  optional,
  param,
  repeated,
  seq,
  TRUE_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";

// ---- Initialize ----

let services: BrainServices;

before(() => {
  services = __test__removeCoreValueShapers(__test__createBrainServices());
});

let nextTypeAtomId = 20000;

function mkTestAtomId(): number {
  return nextTypeAtomId++;
}

// ---- Helpers ----

/** The first expression the parser reads from `tiles`, an empty node for no tiles. */
function firstExprOf(tiles: ReadonlyList<IBrainTileDef>, conversions: IConversionRegistry, types: ITypeRegistry): Expr {
  if (tiles.size() === 0) return { nodeId: 0, kind: "empty" };
  return parseBrainTiles(tiles, conversions, types, services.app.localizer).exprs.get(0);
}

function catalogList(): List<ITileCatalog> {
  return List.from([services.edit.tiles]);
}

/** The tile ids of the catalog's shapers that read and produce a bit, in catalog order. */
function bitShaperIds(): string[] {
  return services.edit.tiles
    .getAll()
    .toArray()
    .filter((tile) => tile instanceof BrainTileShaperDef && tile.signature.produces === "bit")
    .map((tile) => tile.tileId);
}

/** The insertion point in place of the tile at `positionIndex` of `tiles` on `side`. */
function replacing(side: RuleSide, tiles: ReadonlyList<IBrainTileDef>, positionIndex: number): InsertionContext {
  return buildInsertionContext({
    side,
    existingTiles: tiles,
    positionIndex,
  });
}

function listFind<T>(list: List<T>, predicate: (item: T) => boolean): T | undefined {
  for (let i = 0; i < list.size(); i++) {
    const item = list.get(i);
    if (predicate(item)) return item;
  }
  return undefined;
}

function listEvery<T>(list: List<T>, predicate: (item: T) => boolean): boolean {
  for (let i = 0; i < list.size(); i++) {
    if (!predicate(list.get(i))) return false;
  }
  return true;
}

function resultContains(result: TileSuggestionResult, tileId: string): boolean {
  return listFind(result.exact, (s) => s.tileDef.tileId === tileId) !== undefined;
}

let nextProviderFnId = 4940;

/**
 * A rule whose WHEN side holds one no-argument Boolean sensor giving
 * `capabilities` and the output keys of `outputs`. A tile placed on the rule's
 * DO side sees that sensor, which stands on the rule's own WHEN side (see
 * `sideSurroundings`): a context naming this rule and `RuleSide.Do` places a
 * tile in the sensor's scope.
 */
function ruleWithWhenProvider(capabilities: BitSet, outputs: BrainTileOutputDef[] = []): BrainRuleDef {
  const id = `test-when-provider-${nextProviderFnId}`;
  const fnEntry = services.runtime.functions.register(
    nextProviderFnId++,
    id,
    false,
    { exec: () => NIL_VALUE },
    mkCallDef(bag())
  );
  const provider = new BrainTileSensorDef(id, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean), {
    metadata: { label: id },
    capabilities,
    providedOutputs: List.from(outputs.map((output) => output.outputKey)),
  });
  const brain = BrainDef.emptyBrainDef(services, id);
  const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
  __test__appendTile(rule.when(), provider);
  return rule;
}

// ---- Test 1: No type constraint, WHEN side ----

test("Test 1: Expression position, WHEN side, no type constraint", () => {
  const ctx: InsertionContext = { ruleSide: RuleSide.When };
  const result = suggestTiles(ctx, catalogList(), services);

  const hasSensor = listFind(result.exact, (s) => s.tileDef.kind === "sensor") !== undefined;
  assert.ok(hasSensor, "Should include sensor tiles on WHEN side");

  const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
  assert.ok(!hasActuator, "Should NOT include actuator tiles on WHEN side");

  const hasParam = listFind(result.exact, (s) => s.tileDef.kind === "parameter") !== undefined;
  const hasMod = listFind(result.exact, (s) => s.tileDef.kind === "modifier") !== undefined;
  assert.ok(!hasParam, "Should NOT include parameter tiles outside action context");
  assert.ok(!hasMod, "Should NOT include modifier tiles outside action context");

  const allUnchecked = listEvery(result.exact, (s) => s.compatibility === TileCompatibility.Unchecked);
  assert.ok(allUnchecked, "All exact results should be Unchecked when no expectedType");

  assert.equal(result.withConversion.size(), 0, "No conversion results when no type constraint");
});

// ---- Test 2: Expected Number type, Either side ----

test("Test 2: Expression position, Either side, expected Number", () => {
  const ctx: InsertionContext = {
    ruleSide: RuleSide.Either,
    expectedType: CoreTypeIds.Number,
  };
  const result = suggestTiles(ctx, catalogList(), services);

  const hasFactory =
    listFind(
      result.exact,
      (s) => s.tileDef.kind === "factory" && getTileOutputType(s.tileDef) === CoreTypeIds.Number
    ) !== undefined;
  assert.ok(hasFactory, "Should include Number factory as exact match");

  const hasRandom =
    listFind(
      result.exact,
      (s) => s.tileDef.kind === "sensor" && getTileOutputType(s.tileDef) === CoreTypeIds.Number
    ) !== undefined;
  assert.ok(hasRandom, "Should include Random sensor as exact match for Number");

  const boolConversion = listFind(result.withConversion, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Boolean);
  assert.ok(boolConversion !== undefined, "Boolean tiles should be in withConversion for Number");
  if (boolConversion) {
    assert.ok(boolConversion.conversionCost > 0, "Conversion cost should be > 0");
  }

  const strConversion = listFind(result.withConversion, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.String);
  assert.ok(strConversion !== undefined, "String tiles should be in withConversion for Number");
});

// ---- Test 3: DO side placement filtering ----

test("Test 3: Expression position, DO side, no type constraint", () => {
  const ctx: InsertionContext = { ruleSide: RuleSide.Do };
  const result = suggestTiles(ctx, catalogList(), services);

  const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
  assert.ok(hasActuator, "Should include actuator tiles on DO side");

  const hasInfixOp =
    listFind(
      result.exact,
      (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"
    ) !== undefined;
  assert.ok(!hasInfixOp, "Should NOT include infix operators at expression start");

  const hasCompare =
    listFind(result.exact, (s) => s.tileDef.kind === "operator" && s.tileDef.tileId.includes("eq")) !== undefined;
  assert.ok(!hasCompare, "Should NOT include comparison operators on DO side");
});

// ---- Test 4: Action call context (switch-page actuator) ----

test("Test 4: Action call context for switch-page actuator", () => {
  const switchPageTileId = mkActuatorTileId(CoreHostActions.SwitchPage.key);
  const switchPageTile = services.edit.tiles.get(switchPageTileId) as BrainTileActuatorDef;
  assert.ok(switchPageTile !== undefined, "switch-page actuator exists in catalog");

  if (switchPageTile) {
    const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: List.from<IBrainTileDef>([switchPageTile]) };
    const result = suggestTiles(ctx, catalogList(), services);

    const hasNumberMatch =
      listFind(result.exact, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Number) !== undefined;
    const hasStringMatch =
      listFind(result.exact, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.String) !== undefined;
    assert.ok(hasNumberMatch, "Should suggest Number-typed tiles for switch-page anonymous slot");
    assert.ok(hasStringMatch, "Should suggest String-typed tiles for switch-page anonymous slot");

    const boolInConversion =
      listFind(result.withConversion, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Boolean) !== undefined;
    assert.ok(boolInConversion, "Boolean tiles should be in withConversion for switch-page");
  }
});

// ---- Test 5: Expected Boolean type ----

test("Test 5: Expression position, WHEN side, expected Boolean", () => {
  const ctx: InsertionContext = {
    ruleSide: RuleSide.When,
    expectedType: CoreTypeIds.Boolean,
  };
  const result = suggestTiles(ctx, catalogList(), services);

  const hasTrueLit =
    listFind(
      result.exact,
      (s) => s.tileDef.kind === "literal" && getTileOutputType(s.tileDef) === CoreTypeIds.Boolean
    ) !== undefined;
  assert.ok(hasTrueLit, "Should include Boolean literals as exact match");

  const numInConv =
    listFind(result.withConversion, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Number) !== undefined;
  assert.ok(numInConv, "Number tiles should be in withConversion for Boolean");
});

// ---- Test 6: getTileOutputType utility ----

test("Test 6: getTileOutputType helper", () => {
  const allTiles = services.edit.tiles.getAll();
  let checkedCount = 0;
  for (let i = 0; i < allTiles.size(); i++) {
    const tileDef = allTiles.get(i);
    const outputType = getTileOutputType(tileDef);
    if (tileDef.kind === "literal" || tileDef.kind === "variable" || tileDef.kind === "sensor") {
      assert.ok(
        outputType !== undefined,
        `getTileOutputType should return a type for ${tileDef.kind} tile ${tileDef.tileId}`
      );
      checkedCount++;
    }
  }
  assert.ok(checkedCount > 0, "Should have checked at least some tiles");
});

// ---- Test 7: Complete value expr -> infix operators only ----

test("Test 7: Complete value expr (literal) -> infix operators only", () => {
  const litTileDef = new BrainTileLiteralDef(CoreTypeIds.Number, 42, {}, services);
  const ctx: InsertionContext = { ruleSide: RuleSide.Either, tilesBefore: List.from<IBrainTileDef>([litTileDef]) };
  const result = suggestTiles(ctx, catalogList(), services);

  const allOperators = listEvery(result.exact, (s) => s.tileDef.kind === "operator");
  assert.ok(allOperators, "Complete value expr should only suggest operator tiles");
  assert.ok(result.exact.size() > 0, "Should suggest at least some infix operators");

  const hasNot = listFind(result.exact, (s) => s.tileDef.tileId.includes("not")) !== undefined;
  const hasNegate = listFind(result.exact, (s) => s.tileDef.tileId.includes("neg")) !== undefined;
  assert.ok(!hasNot, "Should NOT include prefix-only 'not' operator");
  assert.ok(!hasNegate, "Should NOT include prefix-only 'negate' operator");

  const hasAdd = listFind(result.exact, (s) => s.tileDef.tileId.includes("add")) !== undefined;
  assert.ok(hasAdd, "Should include infix 'add' operator");

  assert.equal(result.withConversion.size(), 0, "No conversion results for infix operators");
});

// ---- Test 8: Complete actuator -> nothing ----

test("Test 8: Complete actuator (all slots filled) -> nothing", () => {
  const halt = new BrainTileModifierDef("complete-actuator.halt");
  const fn = services.runtime.functions.register(
    4209,
    "complete-actuator",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(optional(mod("complete-actuator.halt")))
  );
  const actuator = new BrainTileActuatorDef("complete-actuator", mkActionDescriptor("actuator", fn));
  services.edit.tiles.registerTileDef(halt);
  services.edit.tiles.registerTileDef(actuator);

  const ctx = buildInsertionContext({
    side: RuleSide.Do,
    existingTiles: List.from<IBrainTileDef>([actuator, halt]),
  });
  const result = suggestTiles(ctx, catalogList(), services);

  assert.equal(result.exact.size(), 0, "Complete actuator should suggest nothing (exact)");
  assert.equal(result.withConversion.size(), 0, "Complete actuator should suggest nothing (conversion)");
});

// ---- Test 9: Parameter needing value -> value tiles ----

test("Test 9: Actuator with parameter needing value -> value tiles", () => {
  const priorityParamDef = new BrainTileParameterDef("test.priority.9", CoreTypeIds.Number, {
    metadata: { label: "priority" },
  });
  services.edit.tiles.registerTileDef(priorityParamDef);
  const priorityFn = services.runtime.functions.register(
    4213,
    "test-priority-9",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(optional(param("test.priority.9")))
  );
  const priorityActuator = new BrainTileActuatorDef("test-priority-9", mkActionDescriptor("actuator", priorityFn));
  services.edit.tiles.registerTileDef(priorityActuator);

  {
    // The actuator at 0 and the word at 1; the value is missing at 2, the end of the tiles.
    const ctx: InsertionContext = {
      ruleSide: RuleSide.Do,
      tilesBefore: List.from<IBrainTileDef>([priorityActuator, priorityParamDef]),
    };
    const result = suggestTiles(ctx, catalogList(), services);

    const hasNumberMatch =
      listFind(result.exact, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Number) !== undefined;
    assert.ok(hasNumberMatch, "Should suggest Number-typed tiles for parameter needing value");

    const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
    assert.ok(!hasActuator, "Should NOT suggest actuators for parameter value");

    const hasPrefixOp =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "prefix"
      ) !== undefined;
    assert.ok(hasPrefixOp, "Should suggest prefix operators for parameter value");

    const hasInfixOp =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"
      ) !== undefined;
    assert.ok(!hasInfixOp, "Should NOT suggest infix operators for parameter value");

    const boolConversion = listFind(result.withConversion, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Boolean);
    assert.ok(boolConversion !== undefined, "Boolean tiles should be in withConversion for Number parameter");
  }
});

// ---- Test 10: Integration -- parse [actuator, parameter] -> suggest values ----

test("Test 10: Integration -- parse [actuator, priority] -> suggest value tiles", () => {
  const testParamId = "test.priority.10";
  const testParamDef = new BrainTileParameterDef(testParamId, CoreTypeIds.Number, { metadata: { label: "priority" } });
  services.edit.tiles.registerTileDef(testParamDef);

  const testCallDef = mkCallDef(bag(optional(param(testParamId))));
  const testFnEntry = services.runtime.functions.register(
    4001,
    "test-move-10",
    false,
    { exec: () => VOID_VALUE },
    testCallDef
  );
  const testActuatorDef = new BrainTileActuatorDef("test-move-10", mkActionDescriptor("actuator", testFnEntry), {
    metadata: { label: "move" },
  });
  services.edit.tiles.registerTileDef(testActuatorDef);

  const tileSequence = List.from([testActuatorDef as IBrainTileDef, testParamDef as IBrainTileDef]);
  const expr = firstExprOf(tileSequence, services.shared.conversions, services.runtime.types);

  assert.equal(expr.kind, "actuator", "Parsed expr should be an ActuatorExpr");
  if (expr.kind === "actuator") {
    assert.equal(expr.parameters.size(), 1, "Should have 1 filled parameter slot");
    const paramSlotExpr = expr.parameters.get(0).expr;
    assert.equal(paramSlotExpr.kind, "parameter", "Parameter slot should contain a ParameterExpr");
    if (paramSlotExpr.kind === "parameter") {
      assert.equal(paramSlotExpr.value, undefined, "A parameter word with no value after it is lone");
    }

    const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: tileSequence };
    const result = suggestTiles(ctx, catalogList(), services);

    const hasNumberMatch =
      listFind(result.exact, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Number) !== undefined;
    assert.ok(hasNumberMatch, "Integration: should suggest Number tiles after [move] [priority]");

    const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
    assert.ok(!hasActuator, "Integration: should NOT suggest actuators for parameter value");

    const hasBoolConv =
      listFind(result.withConversion, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Boolean) !== undefined;
    assert.ok(hasBoolConv, "Integration: Boolean should be in withConversion for Number parameter");
  }
});

// ---- Test 11-17: Replace operand tests ----

describe("Replace operand/operator in binary expression", () => {
  test("Test 11: Replace left operand in [lit] [+] [lit] -> value tiles", () => {
    const litTileDef = services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal") as BrainTileLiteralDef;
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;

    const ctx = buildInsertionContext({
      side: RuleSide.Either,
      existingTiles: List.from<IBrainTileDef>([litTileDef, addOpDef, litTileDef]),
      positionIndex: 0,
    });
    const result = suggestTiles(ctx, catalogList(), services);

    const hasLiteral =
      listFind(result.exact, (s) => s.tileDef.kind === "literal") !== undefined ||
      listFind(result.withConversion, (s) => s.tileDef.kind === "literal") !== undefined;
    assert.ok(hasLiteral, "Replace left operand should include literal tiles");

    const hasOperator = listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined;
    assert.ok(hasOperator, "Replace value operand should include operators (prefix ops start expressions)");

    const hasParam = listFind(result.exact, (s) => s.tileDef.kind === "parameter") !== undefined;
    assert.ok(!hasParam, "Replace left operand should NOT include parameter tiles");
  });

  test("Test 12: Replace operator in [lit] [+] [lit] -> infix operators only", () => {
    const litTileDef = new BrainTileLiteralDef(CoreTypeIds.Number, 42, {}, services);
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;

    const ctx = buildInsertionContext({
      side: RuleSide.Either,
      existingTiles: List.from<IBrainTileDef>([litTileDef, addOpDef, litTileDef]),
      positionIndex: 1,
    });
    const result = suggestTiles(ctx, catalogList(), services);

    const allOperators = listEvery(result.exact, (s) => s.tileDef.kind === "operator");
    assert.ok(allOperators, "Replace operator position should only suggest operators");
    assert.ok(result.exact.size() > 0, "Should suggest at least some infix operators");

    const hasSub =
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Subtract)) !== undefined;
    assert.ok(hasSub, "Should include subtract operator");

    const hasNot = listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Not)) !== undefined;
    const hasNegate =
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Negate)) !== undefined;
    assert.ok(!hasNot, "Should NOT include prefix-only 'not' in infix position");
    assert.ok(!hasNegate, "Should NOT include prefix-only 'negate' in infix position");

    assert.equal(result.withConversion.size(), 0, "No conversion results for infix operator position");
  });

  test("Test 14: Replace operand in [not] [lit] -> value tiles", () => {
    const litTileDef = services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal") as BrainTileLiteralDef;
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;

    const ctx = buildInsertionContext({
      side: RuleSide.Either,
      existingTiles: List.from<IBrainTileDef>([notOpDef, litTileDef]),
      positionIndex: 1,
    });
    const result = suggestTiles(ctx, catalogList(), services);

    const hasLiteral = listFind(result.exact, (s) => s.tileDef.kind === "literal") !== undefined;
    assert.ok(hasLiteral, "Replace operand should include literal tiles");

    const hasOperator = listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined;
    assert.ok(hasOperator, "Replace value operand should include operators (prefix ops start expressions)");
  });

  test("Test 15: Replace parameter value in [test-move] [priority] [42] -> Number", () => {
    const testParamId = "test.priority.15";
    const testParamDef = new BrainTileParameterDef(testParamId, CoreTypeIds.Number, {
      metadata: { label: "priority" },
    });
    services.edit.tiles.registerTileDef(testParamDef);
    const testCallDef = mkCallDef(bag(optional(param(testParamId))));
    const testFnEntry = services.runtime.functions.register(
      4002,
      "test-move-15",
      false,
      { exec: () => VOID_VALUE },
      testCallDef
    );
    const testActuatorDef = new BrainTileActuatorDef("test-move-15", mkActionDescriptor("actuator", testFnEntry), {
      metadata: { label: "move" },
    });
    services.edit.tiles.registerTileDef(testActuatorDef);

    const litTileDef = services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal") as BrainTileLiteralDef;

    const ctx = buildInsertionContext({
      side: RuleSide.Do,
      existingTiles: List.from<IBrainTileDef>([testActuatorDef, testParamDef, litTileDef]),
      positionIndex: 2,
    });
    const result = suggestTiles(ctx, catalogList(), services);

    const hasNumberMatch =
      listFind(result.exact, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Number) !== undefined;
    assert.ok(hasNumberMatch, "Replace param value should suggest Number tiles");

    const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
    assert.ok(!hasActuator, "Replace param value should NOT include actuators");

    const boolConv =
      listFind(result.withConversion, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Boolean) !== undefined;
    assert.ok(boolConv, "Boolean should be in withConversion for Number parameter value");
  });

  test("Test 16: Replace action tile itself -> expression tiles", () => {
    const testActuatorDef = services.edit.tiles.get(mkActuatorTileId("test-move-15")) as BrainTileActuatorDef;
    const testParamDef = services.edit.tiles.get(mkParameterTileId("test.priority.15")) as BrainTileParameterDef;

    if (testActuatorDef && testParamDef) {
      const ctx = buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: List.from<IBrainTileDef>([testActuatorDef, testParamDef]),
        positionIndex: 0,
      });
      const result = suggestTiles(ctx, catalogList(), services);

      const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
      assert.ok(hasActuator, "Replace action tile should include other actuators");

      const hasParam = listFind(result.exact, (s) => s.tileDef.kind === "parameter") !== undefined;
      const hasMod = listFind(result.exact, (s) => s.tileDef.kind === "modifier") !== undefined;
      assert.ok(!hasParam, "Replace action tile should NOT include parameter tiles");
      assert.ok(!hasMod, "Replace action tile should NOT include modifier tiles");
    }
  });

  test("Test 17: Replace parameter tile in action call -> other arg tiles", () => {
    const testActuatorDef = services.edit.tiles.get(mkActuatorTileId("test-move-15")) as BrainTileActuatorDef;
    const testParamDef = services.edit.tiles.get(mkParameterTileId("test.priority.15")) as BrainTileParameterDef;

    if (testActuatorDef && testParamDef) {
      const ctx = buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: List.from<IBrainTileDef>([testActuatorDef, testParamDef]),
        positionIndex: 1,
      });
      const result = suggestTiles(ctx, catalogList(), services);

      const hasOperator = listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined;
      assert.ok(!hasOperator, "Replace param tile in action call should NOT include operators");
    }
  });
});

// ---- Test 18-23: Parameter value expression tests ----

describe("Parameter value expression chains", () => {
  let testActuatorDef: BrainTileActuatorDef;
  let testParamDef: BrainTileParameterDef;
  let numLitDef: BrainTileLiteralDef;

  before(() => {
    const id = "test.priority.18";
    testParamDef = new BrainTileParameterDef(id, CoreTypeIds.Number, { metadata: { label: "priority" } });
    services.edit.tiles.registerTileDef(testParamDef);
    const callDef = mkCallDef(bag(optional(param(id))));
    const fnEntry = services.runtime.functions.register(
      4008,
      "test-move-18",
      false,
      { exec: () => VOID_VALUE },
      callDef
    );
    testActuatorDef = new BrainTileActuatorDef("test-move-18", mkActionDescriptor("actuator", fnEntry), {
      metadata: { label: "move" },
    });
    services.edit.tiles.registerTileDef(testActuatorDef);

    numLitDef = new BrainTileLiteralDef(CoreTypeIds.Number, "1", { metadata: { label: "1" } }, services);
    services.edit.tiles.registerTileDef(numLitDef);
  });

  test("Test 18: [move] [priority] [1] -> infix operators", () => {
    const tiles = List.from<IBrainTileDef>([testActuatorDef, testParamDef, numLitDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "actuator");
    if (expr.kind === "actuator") {
      const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: tiles };
      const result = suggestTiles(ctx, catalogList(), services);

      const hasOperator = listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined;
      assert.ok(hasOperator, "[move] [priority] [1] should offer infix operators");

      const hasLiteral = listFind(result.exact, (s) => s.tileDef.kind === "literal") !== undefined;
      assert.ok(!hasLiteral, "[move] [priority] [1] should NOT offer literal tiles");
    }
  });

  test("Test 19: [move] [priority] [1] [+] -> value tiles", () => {
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([testActuatorDef, testParamDef, numLitDef, addOpDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "actuator");
    if (expr.kind === "actuator") {
      const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: tiles };
      const result = suggestTiles(ctx, catalogList(), services);

      const hasNumberValue =
        listFind(result.exact, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Number) !== undefined;
      assert.ok(hasNumberValue, "[move] [priority] [1] [+] should offer Number value tiles");

      const hasPrefixOp =
        listFind(
          result.exact,
          (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "prefix"
        ) !== undefined;
      assert.ok(hasPrefixOp, "[move] [priority] [1] [+] should offer prefix operators");

      const hasInfixOp =
        listFind(
          result.exact,
          (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"
        ) !== undefined;
      assert.ok(!hasInfixOp, "[move] [priority] [1] [+] should NOT offer infix operators");
    }
  });

  test("Test 20: [move] [priority] [1] [+] [1] -> infix operators", () => {
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([testActuatorDef, testParamDef, numLitDef, addOpDef, numLitDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "actuator");
    if (expr.kind === "actuator") {
      const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: tiles };
      const result = suggestTiles(ctx, catalogList(), services);

      const hasOperator = listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined;
      assert.ok(hasOperator, "[move] [priority] [1] [+] [1] should offer infix operators");

      const hasLiteral = listFind(result.exact, (s) => s.tileDef.kind === "literal") !== undefined;
      assert.ok(!hasLiteral, "[move] [priority] [1] [+] [1] should NOT offer literal tiles");
    }
  });

  test("Test 21: Top-level [1] [+] -> value tiles, not operators", () => {
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;
    const localNumLit = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;

    const tiles = List.from<IBrainTileDef>([localNumLit, addOpDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "binaryOp");
    if (expr.kind === "binaryOp") {
      assert.equal(expr.right.kind, "errorExpr");
    }

    const ctx: InsertionContext = { ruleSide: RuleSide.Either, tilesBefore: tiles };
    const result = suggestTiles(ctx, catalogList(), services);

    const hasValueTile =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "literal" || s.tileDef.kind === "sensor" || s.tileDef.kind === "factory"
      ) !== undefined;
    assert.ok(hasValueTile, "Top-level [1] [+] should offer value tiles");

    const hasPrefixOp =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "prefix"
      ) !== undefined;
    assert.ok(hasPrefixOp, "Top-level [1] [+] should offer prefix operators");

    const hasInfixOp =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"
      ) !== undefined;
    assert.ok(!hasInfixOp, "Top-level [1] [+] should NOT offer infix operators");
  });

  test("Test 22: [move] [priority] -> includes prefix operators", () => {
    const tiles = List.from<IBrainTileDef>([testActuatorDef, testParamDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "actuator");
    if (expr.kind === "actuator") {
      const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: tiles };
      const result = suggestTiles(ctx, catalogList(), services);

      const hasNumberValue =
        listFind(result.exact, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Number) !== undefined;
      assert.ok(hasNumberValue, "[move] [priority] should offer Number value tiles");

      const hasPrefixOp =
        listFind(
          result.exact,
          (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "prefix"
        ) !== undefined;
      assert.ok(hasPrefixOp, "[move] [priority] should offer prefix operators");

      const hasInfixOp =
        listFind(
          result.exact,
          (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"
        ) !== undefined;
      assert.ok(!hasInfixOp, "[move] [priority] should NOT offer infix operators");
    }
  });

  test("Test 23: [move] [priority] [negative] [1] -> infix operators", () => {
    const negOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Negate)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([testActuatorDef, testParamDef, negOpDef, numLitDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "actuator");
    if (expr.kind === "actuator") {
      const paramExpr = expr.parameters.get(0).expr;
      assert.equal(paramExpr.kind, "parameter");
      if (paramExpr.kind === "parameter") {
        assert.equal(paramExpr.value?.kind, "unaryOp");
      }

      const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: tiles };
      const result = suggestTiles(ctx, catalogList(), services);

      const hasInfixOp =
        listFind(
          result.exact,
          (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"
        ) !== undefined;
      assert.ok(hasInfixOp, "[move] [priority] [negative] [1] should offer infix operators");

      const hasLiteral = listFind(result.exact, (s) => s.tileDef.kind === "literal") !== undefined;
      assert.ok(!hasLiteral, "[move] [priority] [negative] [1] should NOT offer literal tiles");
    }
  });

  test("Test 77: [move] [priority] _ -> open paren suggested", () => {
    const tiles = List.from<IBrainTileDef>([testActuatorDef, testParamDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "actuator");
    if (expr.kind === "actuator") {
      const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: tiles };
      const result = suggestTiles(ctx, catalogList(), services);

      const openParenId = mkControlFlowTileId(CoreControlFlowId.OpenParen);
      const hasOpenParen = listFind(result.exact, (s) => s.tileDef.tileId === openParenId) !== undefined;
      assert.ok(hasOpenParen, "[move] [priority] should offer open paren");
    }
  });
});

// ---- Test 24-29: Call spec constraint tests ----

describe("Call spec constraints (choice, repeat, conditional)", () => {
  let richActuatorDef: BrainTileActuatorDef;
  let richCallDef: ReturnType<typeof mkCallDef>;
  let modADef: BrainTileModifierDef;
  let modBDef: BrainTileModifierDef;
  let modCDef: BrainTileModifierDef;
  let modFastDef: BrainTileModifierDef;
  let modSlowDef: BrainTileModifierDef;

  /** The tiles of a `rich` call: its tile, then `mods`, then each of `params` with its value. */
  function richTiles(
    mods: BrainTileModifierDef[],
    params: { tileDef: BrainTileParameterDef; value: IBrainTileDef }[]
  ): List<IBrainTileDef> {
    const tiles = List.from<IBrainTileDef>([richActuatorDef, ...mods]);
    for (const p of params) {
      tiles.push(p.tileDef);
      tiles.push(p.value);
    }
    return tiles;
  }

  before(() => {
    modADef = new BrainTileModifierDef("test.modA", { metadata: { label: "A" } });
    modBDef = new BrainTileModifierDef("test.modB", { metadata: { label: "B" } });
    modCDef = new BrainTileModifierDef("test.modC", { metadata: { label: "C" } });
    modFastDef = new BrainTileModifierDef("test.fast", { metadata: { label: "fast" } });
    modSlowDef = new BrainTileModifierDef("test.slow", { metadata: { label: "slow" } });
    services.edit.tiles.registerTileDef(modADef);
    services.edit.tiles.registerTileDef(modBDef);
    services.edit.tiles.registerTileDef(modCDef);
    services.edit.tiles.registerTileDef(modFastDef);
    services.edit.tiles.registerTileDef(modSlowDef);

    const priorityId = "test.priority.24";
    const priorityDef = new BrainTileParameterDef(priorityId, CoreTypeIds.Number, { metadata: { label: "priority" } });
    services.edit.tiles.registerTileDef(priorityDef);

    richCallDef = mkCallDef(
      bag(
        choice(mod("test.modA"), mod("test.modB"), mod("test.modC")),
        choice(repeated(mod("test.fast"), { max: 2 }), repeated(mod("test.slow"), { max: 2 })),
        optional(param(priorityId))
      )
    );
    const richFnEntry = services.runtime.functions.register(
      4003,
      "test-rich",
      false,
      { exec: () => VOID_VALUE },
      richCallDef
    );
    richActuatorDef = new BrainTileActuatorDef("test-rich", mkActionDescriptor("actuator", richFnEntry), {
      metadata: { label: "rich" },
    });
    services.edit.tiles.registerTileDef(richActuatorDef);
  });

  test("Test 24: Choice -- no selection -> all options available", () => {
    const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: richTiles([], []) };
    const result = suggestTiles(ctx, catalogList(), services);

    assert.ok(resultContains(result, modADef.tileId), "modA should be available");
    assert.ok(resultContains(result, modBDef.tileId), "modB should be available");
    assert.ok(resultContains(result, modCDef.tileId), "modC should be available");
    assert.ok(resultContains(result, modFastDef.tileId), "modFast should be available");
    assert.ok(resultContains(result, modSlowDef.tileId), "modSlow should be available");
  });

  test("Test 25: Choice -- modA selected -> modB/modC excluded", () => {
    const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: richTiles([modADef], []) };
    const result = suggestTiles(ctx, catalogList(), services);

    assert.ok(!resultContains(result, modADef.tileId), "modA should NOT be available (already placed)");
    assert.ok(!resultContains(result, modBDef.tileId), "modB should NOT be available (excluded by choice)");
    assert.ok(!resultContains(result, modCDef.tileId), "modC should NOT be available (excluded by choice)");
    assert.ok(resultContains(result, modFastDef.tileId), "modFast should still be available");
    assert.ok(resultContains(result, modSlowDef.tileId), "modSlow should still be available");
  });

  test("Test 26: Choice+Repeat -- modFast x1 -> modSlow excluded, modFast available", () => {
    const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: richTiles([modFastDef], []) };
    const result = suggestTiles(ctx, catalogList(), services);

    assert.ok(resultContains(result, modFastDef.tileId), "modFast should still be available (max 2, placed 1)");
    assert.ok(!resultContains(result, modSlowDef.tileId), "modSlow should NOT be available (excluded by choice)");
  });

  test("Test 27: Repeat max -- modFast x2 -> modFast exhausted", () => {
    const ctx: InsertionContext = { ruleSide: RuleSide.Do, tilesBefore: richTiles([modFastDef, modFastDef], []) };
    const result = suggestTiles(ctx, catalogList(), services);

    assert.ok(!resultContains(result, modFastDef.tileId), "modFast should NOT be available (max 2, placed 2)");
    assert.ok(!resultContains(result, modSlowDef.tileId), "modSlow should NOT be available (excluded by choice)");
  });

  test("Test 28: Optional parameter -- not placed -> available; placed -> not available", () => {
    const priorityTileId = mkParameterTileId("test.priority.24");

    // Not placed
    const result1 = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: richTiles([], []) }, catalogList(), services);
    assert.ok(resultContains(result1, priorityTileId), "optional priority param should be available when not placed");

    // Placed
    const priorityParamDef = services.edit.tiles.get(priorityTileId) as BrainTileParameterDef;
    const litDef = services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal") as BrainTileLiteralDef;
    const tiles2 = richTiles([], [{ tileDef: priorityParamDef, value: litDef }]);
    const result2 = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles2 }, catalogList(), services);
    assert.ok(!resultContains(result2, priorityTileId), "optional priority param should NOT be available when placed");
  });

  test("Test 29: Conditional -- args available only when condition met", () => {
    const modXDef = new BrainTileModifierDef("test.modX", { metadata: { label: "X" } });
    const modYDef = new BrainTileModifierDef("test.modY", { metadata: { label: "Y" } });
    services.edit.tiles.registerTileDef(modXDef);
    services.edit.tiles.registerTileDef(modYDef);

    const testCondParamId = "test.condValue";
    const testCondParamDef = new BrainTileParameterDef(testCondParamId, CoreTypeIds.Number, {
      metadata: { label: "val" },
    });
    services.edit.tiles.registerTileDef(testCondParamDef);

    const condCallDef = mkCallDef(
      bag(
        param(testCondParamId, { name: "theValue", required: true, anonymous: true }),
        conditional("theValue", optional(choice(mod("test.modX"), mod("test.modY"))))
      )
    );
    const condFnEntry = services.runtime.functions.register(
      4004,
      "test-cond",
      false,
      { exec: () => VOID_VALUE },
      condCallDef
    );
    const condActuatorDef = new BrainTileActuatorDef("test-cond", mkActionDescriptor("actuator", condFnEntry), {
      metadata: { label: "cond" },
    });
    services.edit.tiles.registerTileDef(condActuatorDef);

    // No value -> condition not met
    {
      const tiles = List.from<IBrainTileDef>([condActuatorDef]);
      const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);
      assert.ok(!resultContains(result, modXDef.tileId), "modX should NOT be available when condition not met");
      assert.ok(!resultContains(result, modYDef.tileId), "modY should NOT be available when condition not met");
    }

    // Value placed -> condition met
    {
      const litDef = services.edit.tiles
        .getAll()
        .toArray()
        .find((t) => t.kind === "literal") as BrainTileLiteralDef;
      const tiles = List.from<IBrainTileDef>([condActuatorDef, litDef]);
      const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);
      assert.ok(resultContains(result, modXDef.tileId), "modX should be available when condition met");
      assert.ok(resultContains(result, modYDef.tileId), "modY should be available when condition met");
    }

    // Value placed + modX -> modY excluded by choice
    {
      const litDef = services.edit.tiles
        .getAll()
        .toArray()
        .find((t) => t.kind === "literal") as BrainTileLiteralDef;
      const tiles = List.from<IBrainTileDef>([condActuatorDef, litDef, modXDef]);
      const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);
      assert.ok(!resultContains(result, modXDef.tileId), "modX should NOT be available (already placed)");
      assert.ok(!resultContains(result, modYDef.tileId), "modY should NOT be available (excluded by choice)");
    }
  });
});

// ---- Test 30: Head-only sensor tests ----

/**
 * Whether the offers of `result`, in both lists, are infix operators and the
 * catalog's bit shapers, each of which is among them: what follows a complete
 * WHEN side, whose trailing chain takes a bit shaper.
 */
function offersInfixOperatorsAndBitShapers(result: TileSuggestionResult): boolean {
  const isInfix = (tile: IBrainTileDef) =>
    tile.kind === "operator" && (tile as BrainTileOperatorDef).op.parse.fixity === "infix";
  const offers = [...result.exact.toArray(), ...result.withConversion.toArray()].map((s) => s.tileDef);
  const shapers = offers.filter((tile) => tile.kind === "shaper").map((tile) => tile.tileId);
  return offers.every((tile) => isInfix(tile) || tile.kind === "shaper") && shapers.join() === bitShaperIds().join();
}

describe("Head-only sensor operator suggestions", () => {
  test("Test 30: Head-only sensor with satisfied choice -> the infix operators that take its result and the bit shapers", () => {
    const modPDef = new BrainTileModifierDef("test.modP", { metadata: { label: "P" } });
    const modQDef = new BrainTileModifierDef("test.modQ", { metadata: { label: "Q" } });
    services.edit.tiles.registerTileDef(modPDef);
    services.edit.tiles.registerTileDef(modQDef);

    const sensorCallDef = mkCallDef(choice(mod("test.modP"), mod("test.modQ")));
    const sensorFnEntry = services.runtime.functions.register(
      4005,
      "test-sense",
      false,
      { exec: () => VOID_VALUE },
      sensorCallDef
    );
    const testSensorDef = new BrainTileSensorDef(
      "test-sense",
      mkActionDescriptor("sensor", sensorFnEntry, CoreTypeIds.Number),
      {
        metadata: { label: "sense" },
        headOnly: true,
      }
    );
    services.edit.tiles.registerTileDef(testSensorDef);

    const tiles = List.from<IBrainTileDef>([testSensorDef, modPDef]);
    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    assert.ok(resultContains(result, mkOperatorTileId(CoreOpId.Add)), "add takes the head-only sensor's Number");
    assert.ok(!resultContains(result, modQDef.tileId), "modQ should NOT be available (excluded by choice)");
    assert.ok(
      offersInfixOperatorsAndBitShapers(result),
      "a completed head-only sensor is followed by infix operators and the bit shapers alone"
    );
  });

  test("Test 30b: Inline sensor (no args) -> infix operators offered", () => {
    const randomSensorDef = services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "sensor") as BrainTileSensorDef;
    if (randomSensorDef) {
      const tiles = List.from<IBrainTileDef>([randomSensorDef]);
      const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);
      const hasInfixOp = listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined;
      assert.ok(hasInfixOp, "Inline sensor (no args) should offer infix operators");
    }
  });

  test("Test 30c: Head-only sensor at max capacity -> the infix operators that take its result and the bit shapers", () => {
    const modRDef = new BrainTileModifierDef("test.modR", { metadata: { label: "R" } });
    const modSDef = new BrainTileModifierDef("test.modS", { metadata: { label: "S" } });
    const modNrDef = new BrainTileModifierDef("test.modNr", { metadata: { label: "Near" } });
    const modFrDef = new BrainTileModifierDef("test.modFr", { metadata: { label: "Far" } });
    services.edit.tiles.registerTileDef(modRDef);
    services.edit.tiles.registerTileDef(modSDef);
    services.edit.tiles.registerTileDef(modNrDef);
    services.edit.tiles.registerTileDef(modFrDef);

    const senseCallDef = mkCallDef(
      bag(
        choice(mod("test.modR"), mod("test.modS")),
        choice(repeated(mod("test.modNr"), { max: 3 }), repeated(mod("test.modFr"), { max: 3 }))
      )
    );
    const senseFnEntry = services.runtime.functions.register(
      4006,
      "test-sense2",
      false,
      { exec: () => VOID_VALUE },
      senseCallDef
    );
    const senseDef = new BrainTileSensorDef(
      "test-sense2",
      mkActionDescriptor("sensor", senseFnEntry, CoreTypeIds.Boolean),
      {
        metadata: { label: "sense2" },
        headOnly: true,
      }
    );
    services.edit.tiles.registerTileDef(senseDef);

    const tiles = List.from<IBrainTileDef>([senseDef, modRDef, modNrDef, modNrDef, modNrDef]);
    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    assert.ok(resultContains(result, mkOperatorTileId(CoreOpId.And)), "and takes the head-only sensor's Boolean");
    assert.ok(!resultContains(result, modNrDef.tileId), "the repeat at its max takes no further word");
    assert.ok(
      offersInfixOperatorsAndBitShapers(result),
      "a fully filled head-only sensor is followed by infix operators and the bit shapers alone"
    );
  });

  test("Test 30d: Complete head-only sensor (no args) -> the infix operators that take its result and the bit shapers", () => {
    const plainFnEntry = services.runtime.functions.register(
      4014,
      "test-sense-plain",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    const plainSensorDef = new BrainTileSensorDef(
      "test-sense-plain",
      mkActionDescriptor("sensor", plainFnEntry, CoreTypeIds.Number),
      { metadata: { label: "sense plain" }, headOnly: true }
    );
    services.edit.tiles.registerTileDef(plainSensorDef);

    const sideTiles = List.from<IBrainTileDef>([plainSensorDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "sensor");
    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(resultContains(result, mkOperatorTileId(CoreOpId.Add)), "add takes the head-only sensor's Number");
    assert.ok(
      offersInfixOperatorsAndBitShapers(result),
      "a complete head-only sensor is followed by infix operators and the bit shapers alone"
    );
  });

  test("Test 30f: a head-only sensor off the head of a WHEN side leaves nothing to offer", () => {
    const fnEntry = services.runtime.functions.register(
      4016,
      "test-sense-off-head",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    const offHeadDef = new BrainTileSensorDef(
      "test-sense-off-head",
      mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Number),
      { metadata: { label: "sense off head" }, headOnly: true }
    );
    services.edit.tiles.registerTileDef(offHeadDef);
    const one = services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number)!;
    const op = (id: string) => services.edit.tiles.get(mkOperatorTileId(id))!;
    for (const before of [
      [one, op(CoreOpId.Add), offHeadDef],
      [one, op(CoreOpId.Add), offHeadDef, op(CoreOpId.Add)],
      [op(CoreOpId.Not), one, op(CoreOpId.LessThan), offHeadDef],
    ]) {
      const result = suggestTiles(
        { ruleSide: RuleSide.When, tilesBefore: List.from<IBrainTileDef>(before) },
        catalogList(),
        services
      );
      assert.equal(result.exact.size() + result.withConversion.size(), 0, before.map((t) => t.tileId).join(" "));
    }
  });

  test("Test 30e: Complete inline sensor (no args) -> infix operators offered", () => {
    const inlineFnEntry = services.runtime.functions.register(
      4015,
      "test-sense-inline",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    const inlineSensorDef = new BrainTileSensorDef(
      "test-sense-inline",
      mkActionDescriptor("sensor", inlineFnEntry, CoreTypeIds.Number),
      { metadata: { label: "sense inline" } }
    );
    services.edit.tiles.registerTileDef(inlineSensorDef);

    const sideTiles = List.from<IBrainTileDef>([inlineSensorDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "sensor");
    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Add)),
      "Complete inline sensor should offer the add infix operator"
    );
  });
});

// ---- Test 31-34: Operator overload filtering ----

describe("Operator overload filtering", () => {
  test("Test 31: Number LHS -> operators filtered by overload", () => {
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;

    const sideTiles = List.from<IBrainTileDef>([numLitDef]);
    const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Add)) !== undefined,
      "add should be in exact"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Subtract)) !== undefined,
      "sub should be in exact"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.EqualTo)) !== undefined,
      "eq should be in exact"
    );

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Assign)) === undefined,
      "assign should NOT be in exact (literal is not l-value)"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.And)) === undefined,
      "and should NOT be suggested for Number LHS"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Or)) === undefined,
      "or should NOT be suggested for Number LHS"
    );
    assert.ok(
      listFind(result.withConversion, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.And)) === undefined,
      "and should NOT be in withConversion"
    );
    assert.ok(
      listFind(result.withConversion, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Or)) === undefined,
      "or should NOT be in withConversion"
    );
  });

  test("Test 32: Boolean LHS -> operators filtered by overload", () => {
    const boolLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Boolean
      ) as BrainTileLiteralDef;

    const sideTiles = List.from<IBrainTileDef>([boolLitDef]);
    const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.And)) !== undefined,
      "and should be in exact"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Or)) !== undefined,
      "or should be in exact"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.EqualTo)) !== undefined,
      "eq should be in exact"
    );

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Assign)) === undefined,
      "assign should NOT be in exact"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Add)) === undefined,
      "add should NOT be suggested for Boolean LHS"
    );
    assert.ok(
      listFind(result.withConversion, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Add)) === undefined,
      "add should NOT be in withConversion"
    );
  });

  test("Test 34: Replace operator with LHS type awareness", () => {
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;

    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Either,
        existingTiles: List.from<IBrainTileDef>([numLitDef, addOpDef, numLitDef]),
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Multiply)) !== undefined,
      "mul should be in exact"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.And)) === undefined,
      "and should NOT be suggested"
    );
    assert.ok(
      listFind(result.withConversion, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.And)) === undefined,
      "and should NOT be in withConversion"
    );
  });
});

// ---- Test 35-37: Incomplete expressions and type-constrained suggestions ----

describe("Incomplete expression type constraints", () => {
  test("Test 35: [say] ['hi'] [+] -> suggests string-producing value tiles", () => {
    const anonStringSpec = param(CoreParameterId.AnonymousString, { name: "anonStr", required: true, anonymous: true });
    const sayCallDef = mkCallDef(bag(anonStringSpec));
    const sayFnEntry = services.runtime.functions.register(
      4009,
      "test-say",
      false,
      { exec: () => VOID_VALUE },
      sayCallDef
    );
    const sayDef = new BrainTileActuatorDef("test-say", mkActionDescriptor("actuator", sayFnEntry), {
      metadata: { label: "say" },
    });
    services.edit.tiles.registerTileDef(sayDef);

    const strLitDef = new BrainTileLiteralDef(CoreTypeIds.String, "hi", { metadata: { label: "hi" } }, services);
    services.edit.tiles.registerTileDef(strLitDef);
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;

    const tiles = List.from<IBrainTileDef>([sayDef, strLitDef, addOpDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "actuator");
    if (expr.kind === "actuator") {
      const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);

      const hasStringLit = listFind(
        result.exact,
        (s) => s.tileDef.kind === "literal" && getTileOutputType(s.tileDef) === CoreTypeIds.String
      );
      assert.ok(hasStringLit !== undefined, "Should suggest String literal as exact match");

      const numInConv = listFind(result.withConversion, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Number);
      assert.ok(numInConv !== undefined, "Number tiles should be in withConversion for String");

      const hasPrefixOp = listFind(
        result.exact,
        (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "prefix"
      );
      assert.ok(hasPrefixOp === undefined, "Should NOT include prefix operators (none produce String)");

      const hasInfixOp = listFind(
        result.exact,
        (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"
      );
      assert.ok(hasInfixOp === undefined, "Should NOT suggest infix operators when value is needed");
    }
  });

  test("Test 36: Variable LHS -> assign suggested; literal LHS -> assign excluded", () => {
    const numVarDef = new BrainTileVariableDef("test.numVar", "score", CoreTypeIds.Number, "var-score-1");
    services.edit.tiles.registerTileDef(numVarDef);

    const assignTileId = mkOperatorTileId(CoreOpId.Assign);

    // Variable LHS
    const varTiles = List.from<IBrainTileDef>([numVarDef]);
    const varResult = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: varTiles }, catalogList(), services);
    assert.ok(
      listFind(varResult.exact, (s) => s.tileDef.tileId === assignTileId) !== undefined,
      "assign should be in exact for variable LHS"
    );

    // Literal LHS
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;
    const litTiles = List.from<IBrainTileDef>([numLitDef]);
    const litResult = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: litTiles }, catalogList(), services);
    assert.ok(
      listFind(litResult.exact, (s) => s.tileDef.tileId === assignTileId) === undefined,
      "assign should NOT be in exact for literal LHS"
    );

    // Sensor LHS
    const randomSensorDef = services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "sensor") as BrainTileSensorDef;
    if (randomSensorDef) {
      const sensorTiles = List.from<IBrainTileDef>([randomSensorDef]);
      const sensorResult = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: sensorTiles }, catalogList(), services);
      assert.ok(
        listFind(sensorResult.exact, (s) => s.tileDef.tileId === assignTileId) === undefined,
        "assign should NOT be in exact for sensor LHS"
      );
    }

    // BinaryOp LHS
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;
    const binaryTiles = List.from<IBrainTileDef>([numLitDef, addOpDef, numLitDef]);
    const binResult = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: binaryTiles }, catalogList(), services);
    assert.ok(
      listFind(binResult.exact, (s) => s.tileDef.tileId === assignTileId) === undefined,
      "assign should NOT be in exact for binaryOp LHS"
    );
  });

  test("Test 37: Number expected -> negate suggested", () => {
    const anonNumSpec = param(CoreParameterId.AnonymousNumber, { name: "anonNum", required: true, anonymous: true });
    const numActCallDef = mkCallDef(bag(anonNumSpec));
    const numActFnEntry = services.runtime.functions.register(
      4007,
      "test-numact",
      false,
      { exec: () => VOID_VALUE },
      numActCallDef
    );
    const numActDef = new BrainTileActuatorDef("test-numact", mkActionDescriptor("actuator", numActFnEntry), {
      metadata: { label: "numact" },
    });
    services.edit.tiles.registerTileDef(numActDef);

    const numLitDef = services.edit.tiles.get(
      services.edit.tiles
        .getAll()
        .toArray()
        .find((t) => t.kind === "literal" && getTileOutputType(t) === CoreTypeIds.Number)!.tileId
    )!;
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;
    const negateTileId = mkOperatorTileId(CoreOpId.Negate);

    const numTiles = List.from<IBrainTileDef>([numActDef, numLitDef, addOpDef]);
    const numExpr = firstExprOf(numTiles, services.shared.conversions, services.runtime.types);
    assert.equal(numExpr.kind, "actuator");
    if (numExpr.kind === "actuator") {
      const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: numTiles }, catalogList(), services);
      const negateInExact = listFind(result.exact, (s) => s.tileDef.tileId === negateTileId);
      assert.ok(negateInExact !== undefined, "negate should be suggested when Number is expected");
    }
  });
});

// ---- Test 38-46: Accessor / struct field tests ----

describe("Accessor / struct field suggestions", () => {
  let posStructTypeId: string;
  let accessorXDef: BrainTileAccessorDef;
  let accessorYDef: BrainTileAccessorDef;
  let accessorMagDef: BrainTileAccessorDef;
  let posVarDef: BrainTileVariableDef;

  before(() => {
    posStructTypeId = services.runtime.types.addStructType("Position", {
      atomId: mkTestAtomId(),
      fields: List.from([
        { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 },
        { name: "y", typeId: CoreTypeIds.Number, fieldIndex: 1 },
        { name: "mag", typeId: CoreTypeIds.Number, fieldIndex: 2 },
      ]),
    });
    accessorXDef = new BrainTileAccessorDef(posStructTypeId, "x", CoreTypeIds.Number, { metadata: { label: "x" } });
    accessorYDef = new BrainTileAccessorDef(posStructTypeId, "y", CoreTypeIds.Number, { metadata: { label: "y" } });
    accessorMagDef = new BrainTileAccessorDef(posStructTypeId, "mag", CoreTypeIds.Number, {
      metadata: { label: "mag" },
      readOnly: true,
    });
    services.edit.tiles.registerTileDef(accessorXDef);
    services.edit.tiles.registerTileDef(accessorYDef);
    services.edit.tiles.registerTileDef(accessorMagDef);

    posVarDef = new BrainTileVariableDef("test.posVar", "my_position", posStructTypeId, "var-pos-1");
    services.edit.tiles.registerTileDef(posVarDef);
  });

  test("Test 38: Struct variable -> accessor tiles suggested", () => {
    const varTiles = List.from<IBrainTileDef>([posVarDef]);
    const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: varTiles }, catalogList(), services);

    assert.ok(resultContains(result, accessorXDef.tileId), "accessor 'x' should be suggested");
    assert.ok(resultContains(result, accessorYDef.tileId), "accessor 'y' should be suggested");

    const hasOperator = listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined;
    assert.ok(hasOperator, "Infix operators should also be suggested");
  });

  test("Test 39: Number variable -> accessor tiles NOT suggested", () => {
    const numVarDef2 = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "variable" && (t as BrainTileVariableDef).varType === CoreTypeIds.Number
      ) as BrainTileVariableDef;

    if (numVarDef2) {
      const varTiles = List.from<IBrainTileDef>([numVarDef2]);
      const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: varTiles }, catalogList(), services);
      const hasAccessor = listFind(result.exact, (s) => s.tileDef.kind === "accessor") !== undefined;
      assert.ok(!hasAccessor, "Accessor tiles should NOT be suggested after Number variable");
    }
  });

  test("Test 40: Empty expression -> accessor tiles NOT suggested", () => {
    const result = suggestTiles({ ruleSide: RuleSide.Either }, catalogList(), services);
    const hasAccessor = listFind(result.exact, (s) => s.tileDef.kind === "accessor") !== undefined;
    assert.ok(!hasAccessor, "Accessor tiles should NOT be suggested in empty expression position");
  });

  test("Test 41: [$pos] [x] -> assignment operator suggested (l-value)", () => {
    const fieldAccessTiles = List.from<IBrainTileDef>([posVarDef, accessorXDef]);
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: fieldAccessTiles }, catalogList(), services);

    const assignTileId = mkOperatorTileId(CoreOpId.Assign);
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === assignTileId) !== undefined,
      "assign should be suggested after field access"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Add)) !== undefined,
      "add should be suggested after field access"
    );
  });

  test("Test 42: the parse of [$pos] [x] -> fieldAccess expr", () => {
    const tiles = List.from<IBrainTileDef>([posVarDef, accessorXDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "fieldAccess");
    if (expr.kind === "fieldAccess") {
      assert.equal(expr.object.kind, "variable");
      assert.equal(expr.accessor.fieldName, "x");

      const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: tiles }, catalogList(), services);
      const hasInfixOp = listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined;
      assert.ok(hasInfixOp, "[$pos] [x] should offer infix operators");

      const doResult = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);
      assert.ok(
        listFind(doResult.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Assign)) !== undefined,
        "[$pos] [x] on DO side should offer assign"
      );
    }
  });

  test("Test 43: [$pos] [x] [=] -> value tiles for assignment RHS", () => {
    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([posVarDef, accessorXDef, assignOpDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "assignment");
    if (expr.kind === "assignment") {
      assert.equal(expr.target.kind, "fieldAccess");
      assert.equal(expr.value.kind, "errorExpr");

      const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);

      const hasValueTile =
        listFind(
          result.exact,
          (s) => s.tileDef.kind === "literal" || s.tileDef.kind === "variable" || s.tileDef.kind === "factory"
        ) !== undefined;
      assert.ok(hasValueTile, "[$pos] [x] [=] should offer value tiles for RHS");

      const hasInfixOp =
        listFind(
          result.exact,
          (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"
        ) !== undefined;
      assert.ok(!hasInfixOp, "[$pos] [x] [=] should NOT offer infix operators");
    }
  });

  test("Test 44: [$pos] [x] [=] [1] -> infix ops to extend value", () => {
    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;

    const tiles = List.from<IBrainTileDef>([posVarDef, accessorXDef, assignOpDef, numLitDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "assignment");
    if (expr.kind === "assignment") {
      const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);

      const hasInfixOp = listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined;
      assert.ok(hasInfixOp, "[$pos] [x] [=] [1] should offer infix operators");

      const hasLiteral = listFind(result.exact, (s) => s.tileDef.kind === "literal") !== undefined;
      assert.ok(!hasLiteral, "[$pos] [x] [=] [1] should NOT offer literal tiles");
    }
  });

  test("Test 45: Replace accessor tile -> the struct's accessors and infix operators", () => {
    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Either,
        existingTiles: List.from<IBrainTileDef>([posVarDef, accessorXDef]),
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    assert.ok(resultContains(result, accessorXDef.tileId), "Replace accessor should suggest Position.x");
    assert.ok(resultContains(result, accessorYDef.tileId), "Replace accessor should suggest Position.y");

    const hasValueTile =
      listFind(result.exact, (s) => s.tileDef.kind === "literal" || s.tileDef.kind === "variable") !== undefined;
    assert.ok(!hasValueTile, "Replace accessor should NOT suggest value tiles");

    const operators = result.exact.toArray().filter((s) => s.tileDef.kind === "operator");
    assert.ok(operators.length > 0, "Replace accessor should suggest the operators the struct value takes");
    assert.ok(
      operators.every((s) => (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"),
      "Replace accessor should suggest infix operators only"
    );
  });

  test("Test 46: Different struct type -> only matching accessors suggested", () => {
    const velStructTypeId = services.runtime.types.addStructType("Velocity", {
      atomId: mkTestAtomId(),
      fields: List.from([
        { name: "dx", typeId: CoreTypeIds.Number, fieldIndex: 0 },
        { name: "dy", typeId: CoreTypeIds.Number, fieldIndex: 1 },
      ]),
    });
    const accessorDxDef = new BrainTileAccessorDef(velStructTypeId, "dx", CoreTypeIds.Number, {
      metadata: { label: "dx" },
    });
    const accessorDyDef = new BrainTileAccessorDef(velStructTypeId, "dy", CoreTypeIds.Number, {
      metadata: { label: "dy" },
    });
    services.edit.tiles.registerTileDef(accessorDxDef);
    services.edit.tiles.registerTileDef(accessorDyDef);

    const velVarDef = new BrainTileVariableDef("test.velVar", "my_velocity", velStructTypeId, "var-vel-1");
    services.edit.tiles.registerTileDef(velVarDef);

    // Position variable -> Position accessors only
    {
      const varTiles = List.from<IBrainTileDef>([posVarDef]);
      const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: varTiles }, catalogList(), services);
      assert.ok(resultContains(result, accessorXDef.tileId), "Position var should suggest Position.x");
      assert.ok(resultContains(result, accessorYDef.tileId), "Position var should suggest Position.y");
      assert.ok(!resultContains(result, accessorDxDef.tileId), "Position var should NOT suggest Velocity.dx");
      assert.ok(!resultContains(result, accessorDyDef.tileId), "Position var should NOT suggest Velocity.dy");
    }

    // Velocity variable -> Velocity accessors only
    {
      const varTiles = List.from<IBrainTileDef>([velVarDef]);
      const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: varTiles }, catalogList(), services);
      assert.ok(!resultContains(result, accessorXDef.tileId), "Velocity var should NOT suggest Position.x");
      assert.ok(resultContains(result, accessorDxDef.tileId), "Velocity var should suggest Velocity.dx");
      assert.ok(resultContains(result, accessorDyDef.tileId), "Velocity var should suggest Velocity.dy");
    }
  });

  test("Test 77: [$pos] [=] [$pos2] -> accessors filtered by assignment target type", () => {
    // When the assignment is complete and the RHS type matches the target type,
    // adding an accessor would change the RHS to an incompatible type.
    // No Position accessors should be suggested since they all produce Number,
    // which does not match the Position target type.
    const posVarDef2 = new BrainTileVariableDef("test.posVar2", "other_position", posStructTypeId, "var-pos-2");
    services.edit.tiles.registerTileDef(posVarDef2);

    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([posVarDef, assignOpDef, posVarDef2]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "assignment");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);

    // All Position accessors produce Number, which is not Position -- all filtered out
    const hasAccessor = listFind(result.exact, (s) => s.tileDef.kind === "accessor") !== undefined;
    assert.ok(!hasAccessor, "[$pos] [=] [$pos2] should NOT suggest accessors (field types incompatible with target)");
  });

  test("Test 78: [$numVar] [=] [$pos] -> accessors filtered to Number fields only", () => {
    // When the assignment target is Number and the RHS is a struct,
    // accessors producing Number should be suggested.
    const numVarDef = new BrainTileVariableDef("test.numVar78", "my_number", CoreTypeIds.Number, "var-num-78");
    services.edit.tiles.registerTileDef(numVarDef);

    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([numVarDef, assignOpDef, posVarDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "assignment");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);

    // Position.x and Position.y produce Number -> should be suggested
    assert.ok(resultContains(result, accessorXDef.tileId), "x accessor should be suggested (Number matches target)");
    assert.ok(resultContains(result, accessorYDef.tileId), "y accessor should be suggested (Number matches target)");
  });

  test("Test 79: [$pos] standalone -> all accessors still suggested (no enclosing constraint)", () => {
    // A standalone struct variable with no enclosing assignment or operator
    // should still suggest all accessors for that struct type.
    const varTiles = List.from<IBrainTileDef>([posVarDef]);
    const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: varTiles }, catalogList(), services);

    assert.ok(resultContains(result, accessorXDef.tileId), "standalone [$pos] should suggest Position.x");
    assert.ok(resultContains(result, accessorYDef.tileId), "standalone [$pos] should suggest Position.y");
    assert.ok(resultContains(result, accessorMagDef.tileId), "standalone [$pos] should suggest Position.mag");
  });

  test("Test 80: Replace [=] after struct variable -> struct accessors offered", () => {
    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([posVarDef, assignOpDef]);
    assert.equal(firstExprOf(tiles, services.shared.conversions, services.runtime.types).kind, "assignment");

    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: tiles,
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    assert.ok(resultContains(result, accessorXDef.tileId), "Replacing [=] should offer Position.x");
    assert.ok(resultContains(result, accessorYDef.tileId), "Replacing [=] should offer Position.y");
    assert.ok(resultContains(result, accessorMagDef.tileId), "Replacing [=] should offer Position.mag");

    // The assignment operator is still offered where valid (l-value target).
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Assign)) !== undefined,
      "Replacing [=] should still offer the assignment operator"
    );
  });

  test("Test 81: Replace operator after NON-struct left -> no accessors offered", () => {
    const numVarDef = new BrainTileVariableDef("test.numVar81", "num81", CoreTypeIds.Number, "var-num-81");
    services.edit.tiles.registerTileDef(numVarDef);
    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([numVarDef, assignOpDef]);
    assert.equal(firstExprOf(tiles, services.shared.conversions, services.runtime.types).kind, "assignment");

    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: tiles,
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    const hasAccessor = listFind(result.exact, (s) => s.tileDef.kind === "accessor") !== undefined;
    assert.ok(!hasAccessor, "Replacing an operator after a Number left should NOT offer accessors");
  });

  test("Test 82: Replace binaryOp operator with struct left -> struct accessors offered", () => {
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;

    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Either,
        existingTiles: List.from<IBrainTileDef>([posVarDef, addOpDef, posVarDef]),
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    assert.ok(resultContains(result, accessorXDef.tileId), "Replacing binaryOp operator should offer Position.x");
    assert.ok(resultContains(result, accessorYDef.tileId), "Replacing binaryOp operator should offer Position.y");
  });

  test("Value slot after [$pos] [x] [=] applies the output-identity gate both ways", () => {
    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    // A Number-typed output tile whose declaring sensor may or may not be in scope.
    const receivedValueOut = new BrainTileOutputDef(CoreTypeIds.Number, "receivedValue", {
      metadata: { label: "received value" },
    });
    services.edit.tiles.registerTileDef(receivedValueOut);

    const tiles = List.from<IBrainTileDef>([posVarDef, accessorXDef, assignOpDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "assignment");

    // No rule and no tile before the position provide the key. The output
    // tile is type-compatible (Number matches the x field) but must be
    // filtered because no declaring sensor is in scope.
    const suppressed = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);
    assert.ok(
      !resultContains(suppressed, receivedValueOut.tileId),
      "output tile must not leak into the value slot without a declaring sensor"
    );

    // The gate did not over-filter: plain Number value tiles are still offered.
    const hasNumberValue =
      listFind(
        suppressed.exact,
        (s) =>
          (s.tileDef.kind === "literal" || s.tileDef.kind === "variable" || s.tileDef.kind === "factory") &&
          getTileOutputType(s.tileDef) === CoreTypeIds.Number
      ) !== undefined;
    assert.ok(hasNumberValue, "type-compatible non-output value tiles remain offered in the value slot");

    // Declaring sensor in scope (on the rule's WHEN side): the same tile surfaces.
    const withKey = suggestTiles(
      {
        ruleSide: RuleSide.Do,
        tilesBefore: tiles,
        ruleDef: ruleWithWhenProvider(new BitSet(), [receivedValueOut]),
      },
      catalogList(),
      services
    );
    assert.ok(
      resultContains(withKey, receivedValueOut.tileId),
      "output tile must surface in the value slot when its declaring sensor is in scope"
    );

    services.edit.tiles.delete(receivedValueOut.tileId);
  });

  test("Value slot after [$pos] [x] [=] applies capability gating both ways", () => {
    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    const requireBit = 7;
    const guardedLit = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      { t: 3, v: 77 },
      {
        metadata: { label: "cap-guarded-77" },
        persist: false,
        valueLabel: "cap-guarded-77",
        requirements: new BitSet().set(requireBit),
      },
      services
    );
    services.edit.tiles.registerTileDef(guardedLit);

    const tiles = List.from<IBrainTileDef>([posVarDef, accessorXDef, assignOpDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "assignment");

    const withoutCap = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);
    assert.ok(
      !resultContains(withoutCap, guardedLit.tileId),
      "capability-gated value tile is filtered when its capability is unavailable"
    );

    const withCap = suggestTiles(
      { ruleSide: RuleSide.Do, tilesBefore: tiles, ruleDef: ruleWithWhenProvider(new BitSet().set(requireBit)) },
      catalogList(),
      services
    );
    assert.ok(
      resultContains(withCap, guardedLit.tileId),
      "capability-gated value tile is offered when its capability is available"
    );

    services.edit.tiles.delete(guardedLit.tileId);
  });

  test("Replacing the value tile in [$pos] [x] [=] [1] applies the output-identity gate both ways", () => {
    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;
    const rssiOut = new BrainTileOutputDef(CoreTypeIds.Number, "signalStrength", {
      metadata: { label: "signal strength" },
    });
    services.edit.tiles.registerTileDef(rssiOut);

    const tiles = List.from<IBrainTileDef>([posVarDef, accessorXDef, assignOpDef, numLitDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "assignment");

    // In place of the RHS literal (index 3): what fits after [$pos] [x] [=].
    const suppressed = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: tiles,
        positionIndex: 3,
      }),
      catalogList(),
      services
    );
    assert.ok(
      !resultContains(suppressed, rssiOut.tileId),
      "output tile must not leak when replacing the value with no declaring sensor in scope"
    );

    // With the declaring sensor in scope, the same position offers the tile.
    const withKey = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: tiles,
        positionIndex: 3,
        ruleDef: ruleWithWhenProvider(new BitSet(), [rssiOut]),
      }),
      catalogList(),
      services
    );
    assert.ok(
      resultContains(withKey, rssiOut.tileId),
      "output tile must surface when replacing the value with its declaring sensor in scope"
    );

    services.edit.tiles.delete(rssiOut.tileId);
  });
});

// ---- Accessor suggestions after value sensors ----

describe("Accessor suggestions after value sensors", () => {
  let readingStructTypeId: string;
  let accValueDef: BrainTileAccessorDef;
  let accDataDef: BrainTileAccessorDef;
  let readingSensorDef: BrainTileSensorDef;
  let writableReadingSensorDef: BrainTileSensorDef;
  let readingVarDef: BrainTileVariableDef;
  let observeNumberDef: BrainTileActuatorDef;
  let senseNumberDef: BrainTileSensorDef;
  let notOpDef: BrainTileOperatorDef;

  before(() => {
    // A struct with a Number field and a Buffer field. Buffer does not convert
    // to Number, so a Number-typed slot excludes the Buffer accessor -- letting
    // the restriction tests distinguish "filtered" from "offered".
    readingStructTypeId = services.runtime.types.addStructType("Reading", {
      atomId: mkTestAtomId(),
      fields: List.from([
        { name: "value", typeId: CoreTypeIds.Number, fieldIndex: 0 },
        { name: "data", typeId: CoreTypeIds.Buffer, fieldIndex: 1 },
      ]),
    });
    accValueDef = new BrainTileAccessorDef(readingStructTypeId, "value", CoreTypeIds.Number, {
      metadata: { label: "value" },
    });
    accDataDef = new BrainTileAccessorDef(readingStructTypeId, "data", CoreTypeIds.Buffer, {
      metadata: { label: "data" },
    });
    services.edit.tiles.registerTileDef(accValueDef);
    services.edit.tiles.registerTileDef(accDataDef);

    // A complete no-arg inline value sensor that returns the struct, mirroring
    // a gamepad's `stick position` sensor.
    const readFn = services.runtime.functions.register(
      4300,
      "test-reading-sensor",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    readingSensorDef = new BrainTileSensorDef(
      "test-reading-sensor",
      mkActionDescriptor("sensor", readFn, readingStructTypeId),
      { metadata: { label: "reading" } }
    );
    services.edit.tiles.registerTileDef(readingSensorDef);

    // The same struct-returning no-arg sensor, but opted into a writable result:
    // field writes on its result are permitted.
    const writableReadFn = services.runtime.functions.register(
      4303,
      "test-writable-reading-sensor",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    writableReadingSensorDef = new BrainTileSensorDef(
      "test-writable-reading-sensor",
      mkActionDescriptor("sensor", writableReadFn, readingStructTypeId),
      {
        metadata: { label: "writable reading" },
        writableResult: true,
      }
    );
    services.edit.tiles.registerTileDef(writableReadingSensorDef);

    readingVarDef = new BrainTileVariableDef("test.readingVar", "my_reading", readingStructTypeId, "var-reading-1");
    services.edit.tiles.registerTileDef(readingVarDef);

    // An actuator with a single anonymous Number value slot, mirroring `observe x`.
    const anonNumberSpec = param(CoreParameterId.AnonymousNumber, {
      name: "anonNum",
      required: true,
      anonymous: true,
    });
    const observeFn = services.runtime.functions.register(
      4301,
      "test-observe-number",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag(anonNumberSpec))
    );
    observeNumberDef = new BrainTileActuatorDef("test-observe-number", mkActionDescriptor("actuator", observeFn), {
      metadata: { label: "observe number" },
    });
    services.edit.tiles.registerTileDef(observeNumberDef);

    // An inline sensor with one anonymous Number slot; a test below places a
    // struct value in it.
    const senseFn = services.runtime.functions.register(
      4302,
      "test-sense-number",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag(anonNumberSpec))
    );
    senseNumberDef = new BrainTileSensorDef(
      "test-sense-number",
      mkActionDescriptor("sensor", senseFn, CoreTypeIds.Number),
      { metadata: { label: "sense number" } }
    );
    services.edit.tiles.registerTileDef(senseNumberDef);

    notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
  });

  test("no-arg value sensor -> its struct accessors are offered", () => {
    const sideTiles = List.from<IBrainTileDef>([readingSensorDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "sensor");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(resultContains(result, accValueDef.tileId), "[reading] should offer the 'value' accessor");
    assert.ok(resultContains(result, accDataDef.tileId), "[reading] should offer the 'data' accessor");
  });

  test("no-arg head-only value sensor at the head of a WHEN side -> its struct accessors are offered", () => {
    const plainReadFn = services.runtime.functions.register(
      4304,
      "test-reading-sensor-plain",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    const plainReadingSensorDef = new BrainTileSensorDef(
      "test-reading-sensor-plain",
      mkActionDescriptor("sensor", plainReadFn, readingStructTypeId),
      { metadata: { label: "plain reading" }, headOnly: true }
    );
    services.edit.tiles.registerTileDef(plainReadingSensorDef);

    const sideTiles = List.from<IBrainTileDef>([plainReadingSensorDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "sensor");
    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(resultContains(result, accValueDef.tileId), "[plain reading] should offer the 'value' accessor");
    assert.ok(resultContains(result, accDataDef.tileId), "[plain reading] should offer the 'data' accessor");
  });

  test("[not] [value sensor] -> the struct accessors whose field `not` resolves over are offered", () => {
    // The struct stands as the operand of `not`, which takes no struct: it waits for an accessor whose field type
    // `not` resolves over, a Number through its conversion to Boolean, and no Buffer, which nothing converts.
    const sideTiles = List.from<IBrainTileDef>([notOpDef, readingSensorDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "unaryOp");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(resultContains(result, accValueDef.tileId), "[not] [reading] should offer the 'value' accessor");
    assert.ok(!resultContains(result, accDataDef.tileId), "[not] [reading] should not offer the 'data' accessor");
  });

  test("struct value in an actuator Number slot -> only accessors the slot accepts", () => {
    const sideTiles = List.from<IBrainTileDef>([observeNumberDef, readingSensorDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "actuator");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(resultContains(result, accValueDef.tileId), "'value' (Number) accessor should be offered");
    assert.ok(
      !resultContains(result, accDataDef.tileId),
      "'data' (Buffer) accessor should NOT be offered -- the slot wants Number"
    );
  });

  test("struct value in a sensor Number slot -> only accessors the slot accepts", () => {
    const sideTiles = List.from<IBrainTileDef>([senseNumberDef, readingSensorDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "sensor");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(resultContains(result, accValueDef.tileId), "'value' (Number) accessor should be offered");
    assert.ok(
      !resultContains(result, accDataDef.tileId),
      "'data' (Buffer) accessor should NOT be offered -- the slot wants Number"
    );
  });

  test("value sensor as an assignment RHS -> no accessors (whole struct assigned)", () => {
    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    const sideTiles = List.from<IBrainTileDef>([readingVarDef, assignOpDef, readingSensorDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "assignment");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);

    const hasAccessor = listFind(result.exact, (s) => s.tileDef.kind === "accessor") !== undefined;
    assert.ok(!hasAccessor, "[$reading] [:=] [reading] should NOT offer accessors -- the whole struct is assigned");
  });

  test("[reading] [value] -> assign NOT offered (sensor result is read-only)", () => {
    const sideTiles = List.from<IBrainTileDef>([readingSensorDef, accValueDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "fieldAccess");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);

    const assignTileId = mkOperatorTileId(CoreOpId.Assign);
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === assignTileId) === undefined,
      "assign should NOT be offered after a field access on a read-only sensor result"
    );
  });

  test("[writable reading] [value] -> assign offered (writableResult sensor)", () => {
    const sideTiles = List.from<IBrainTileDef>([writableReadingSensorDef, accValueDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "fieldAccess");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);

    const assignTileId = mkOperatorTileId(CoreOpId.Assign);
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === assignTileId) !== undefined,
      "assign should be offered after a field access on a writableResult sensor result"
    );
  });

  test("[writable output] [value] -> assign offered; [output] [value] -> assign NOT offered", () => {
    const writableOutput = new BrainTileOutputDef(readingStructTypeId, "found", { writableResult: true });
    const readOnlyOutput = new BrainTileOutputDef(readingStructTypeId, "seen");
    const assignTileId = mkOperatorTileId(CoreOpId.Assign);

    const writableExprTiles = List.from<IBrainTileDef>([writableOutput, accValueDef]);
    const writableExpr = firstExprOf(writableExprTiles, services.shared.conversions, services.runtime.types);
    assert.equal(writableExpr.kind, "fieldAccess");
    const writable = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: writableExprTiles }, catalogList(), services);
    assert.ok(
      listFind(writable.exact, (s) => s.tileDef.tileId === assignTileId) !== undefined,
      "assign should be offered after a field access on a writableResult output"
    );

    const readOnlyExprTiles = List.from<IBrainTileDef>([readOnlyOutput, accValueDef]);
    const readOnlyExpr = firstExprOf(readOnlyExprTiles, services.shared.conversions, services.runtime.types);
    assert.equal(readOnlyExpr.kind, "fieldAccess");
    const readOnly = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: readOnlyExprTiles }, catalogList(), services);
    assert.ok(
      listFind(readOnly.exact, (s) => s.tileDef.tileId === assignTileId) === undefined,
      "assign should NOT be offered after a field access on an output not declared writableResult"
    );
  });

  test("[$reading] [value] -> assign offered (variable base, unchanged)", () => {
    const sideTiles = List.from<IBrainTileDef>([readingVarDef, accValueDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "fieldAccess");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);

    const assignTileId = mkOperatorTileId(CoreOpId.Assign);
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === assignTileId) !== undefined,
      "assign should still be offered after a field access on a variable"
    );
  });
});

// ---- Test 47-58: Sub-expression filtering, prefix ops, head-only sensors ----

describe("Sub-expression filtering", () => {
  test("Test 47: ['hello'] [!=] _ -> type-constrained String, no head-only sensors", () => {
    const strLitDef = new BrainTileLiteralDef(
      CoreTypeIds.String,
      "hello",
      {
        persist: false,
        metadata: { label: "hello" },
      },
      services
    );
    services.edit.tiles.registerTileDef(strLitDef);
    const neOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.NotEqualTo)) as BrainTileOperatorDef;

    const tiles = List.from<IBrainTileDef>([strLitDef, neOpDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "binaryOp");
    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    const hasStringValue =
      listFind(result.exact, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.String) !== undefined;
    assert.ok(hasStringValue, "Should offer String value tiles as exact");

    const hasHeadOnlySensor =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "sensor" && (s.tileDef.placement === undefined || (s.tileDef.placement! & 16) === 0)
      ) !== undefined;
    assert.ok(!hasHeadOnlySensor, "Should NOT include head-only sensors off the head");

    const hasNegate =
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Negate)) !== undefined;
    assert.ok(!hasNegate, "Should NOT include [negate] when expected type is String");

    const numConversion = listFind(result.withConversion, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Number);
    assert.ok(numConversion !== undefined, "Number tiles should be in withConversion for String");

    const boolConversion = listFind(result.withConversion, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Boolean);
    assert.ok(boolConversion !== undefined, "Boolean tiles should be in withConversion for String");
  });

  test("Test 48: Top-level empty expr includes head-only sensors", () => {
    const result = suggestTiles({ ruleSide: RuleSide.When }, catalogList(), services);
    const hasHeadOnlySensor =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "sensor" && (s.tileDef.placement === undefined || (s.tileDef.placement! & 16) === 0)
      ) !== undefined;
    assert.ok(hasHeadOnlySensor, "Top-level should include head-only sensors");
  });

  test("Test 49: [1] [+] _ without overloads -- prefix ops still offered", () => {
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;

    const tiles = List.from<IBrainTileDef>([numLitDef, addOpDef]);

    const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: tiles }, catalogList(), services);

    const hasPrefixOp =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "prefix"
      ) !== undefined;
    assert.ok(hasPrefixOp, "[1] [+] _ without overloads should still offer prefix operators");

    const hasHeadOnlySensor =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "sensor" && (s.tileDef.placement === undefined || (s.tileDef.placement! & 16) === 0)
      ) !== undefined;
    assert.ok(!hasHeadOnlySensor, "[1] [+] _ should NOT include head-only sensors");
  });

  test("Test 50: [1] [+] _ with overloads -> [negate] offered, [not] excluded", () => {
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;

    const tiles = List.from<IBrainTileDef>([numLitDef, addOpDef]);

    const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: tiles }, catalogList(), services);

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Negate)) !== undefined,
      "[negate] should be offered (Number result matches)"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Not)) === undefined,
      "[not] should NOT be offered (Boolean result doesn't match Number)"
    );
  });

  test("Test 51: [not] [on-page-entered] -> UnaryOp(NOT, SensorExpr)", () => {
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const sensorDef = services.edit.tiles.get(mkSensorTileId(CoreHostActions.OnPageEntered.key)) as BrainTileSensorDef;

    const tiles = List.from<IBrainTileDef>([notOpDef, sensorDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "unaryOp");
    if (expr.kind === "unaryOp") {
      assert.equal(expr.operator.op.id, CoreOpId.Not);
      assert.equal(expr.operand.kind, "sensor");
      if (expr.operand.kind === "sensor") {
        assert.equal(expr.operand.tileDef.sensorId, CoreHostActions.OnPageEntered.key);
      }
    }
  });

  test("Test 52: Incomplete [not] at the head -> head-only sensors suggested", () => {
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([notOpDef]);

    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    assert.ok(
      listFind(result.exact, (s) => isHeadOnlyTileDef(s.tileDef)) !== undefined,
      "[not] _ at the head should include head-only sensors"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.kind === "sensor") !== undefined,
      "[not] _ should include inline sensors"
    );
    assert.ok(!listFind(result.exact, (s) => s.tileDef.kind === "actuator"), "[not] _ should NOT include actuators");
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.kind === "literal") !== undefined,
      "[not] _ should include literals"
    );
  });

  test("Test 53: Complete [not] [on-page-entered] -> Boolean infix operators", () => {
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const sensorDef = services.edit.tiles.get(mkSensorTileId(CoreHostActions.OnPageEntered.key)) as BrainTileSensorDef;

    const tiles = List.from<IBrainTileDef>([notOpDef, sensorDef]);

    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.And)) !== undefined,
      "Should offer [and]"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Or)) !== undefined,
      "Should offer [or]"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.EqualTo)) !== undefined,
      "Should offer [==]"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Add)) === undefined,
      "Should NOT offer [+]"
    );
  });

  test("Test 54: [not] [sensor-with-args] -> call spec tiles suggested", () => {
    const modNearDef = new BrainTileModifierDef("test.near54", { metadata: { label: "near" } });
    const modFarDef = new BrainTileModifierDef("test.far54", { metadata: { label: "far" } });
    services.edit.tiles.registerTileDef(modNearDef);
    services.edit.tiles.registerTileDef(modFarDef);

    const callDef54 = mkCallDef(bag(choice(mod("test.near54"), mod("test.far54"))));
    const fnEntry54 = services.runtime.functions.register(
      4010,
      "test-see54",
      false,
      { exec: () => TRUE_VALUE },
      callDef54
    );
    const seeDef = new BrainTileSensorDef("test-see54", mkActionDescriptor("sensor", fnEntry54, CoreTypeIds.Boolean), {
      headOnly: true,
      metadata: { label: "see" },
    });
    services.edit.tiles.registerTileDef(seeDef);

    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([notOpDef, seeDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "unaryOp");
    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === modNearDef.tileId) !== undefined,
      "Should offer [near] modifier"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === modFarDef.tileId) !== undefined,
      "Should offer [far] modifier"
    );
  });

  test("Test 55: [not] [sensor] [near] -> [far] excluded, Boolean infix ops offered", () => {
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const seeDef = services.edit.tiles.get(mkSensorTileId("test-see54")) as BrainTileSensorDef;
    const modNearDef = services.edit.tiles.get(mkModifierTileId("test.near54")) as BrainTileModifierDef;

    const tiles = List.from<IBrainTileDef>([notOpDef, seeDef, modNearDef]);

    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    const modFarDef = services.edit.tiles.get(mkModifierTileId("test.far54")) as BrainTileModifierDef;
    assert.ok(
      !listFind(result.exact, (s) => s.tileDef.tileId === modFarDef.tileId),
      "[far] should be excluded by choice"
    );

    // The operand sensor's required choice is satisfied, so the expression
    // is complete and the parser accepts an infix continuation on the whole
    // unary expression (Boolean).
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.And)) !== undefined,
      "Should offer [and] after the completed operand sensor"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Add)) === undefined,
      "Should NOT offer [+] (no Boolean overload)"
    );
  });

  test("Test 56: Replace operand in [not] [sensor] -> Boolean tiles exact, convertible tiles offered too", () => {
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const sensorDef = services.edit.tiles.get(mkSensorTileId(CoreHostActions.OnPageEntered.key)) as BrainTileSensorDef;

    // An inline Boolean sensor: a valid operand for `not`.
    const boolReadFn = services.runtime.functions.register(
      4056,
      "test-bool-read-56",
      false,
      { exec: () => TRUE_VALUE },
      mkCallDef(bag())
    );
    const boolReadDef = new BrainTileSensorDef(
      "test-bool-read-56",
      mkActionDescriptor("sensor", boolReadFn, CoreTypeIds.Boolean),
      { metadata: { label: "bool reading" } }
    );
    services.edit.tiles.registerTileDef(boolReadDef);

    const tiles = List.from<IBrainTileDef>([notOpDef, sensorDef]);

    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.When,
        existingTiles: tiles,
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    // Types the `not` overloads accept directly (Boolean or nil) are exact
    // matches; convertible types (Number -> Boolean) are offered too, matching
    // the compiler's unary operand conversions.
    assert.ok(
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "literal" && getTileOutputType(s.tileDef) === CoreTypeIds.Boolean
      ) !== undefined,
      "Should include Boolean literals"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === boolReadDef.tileId) !== undefined,
      "Should include the inline Boolean sensor"
    );
    const randomTileId = mkSensorTileId(CoreHostActions.Random.key);
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === randomTileId) !== undefined ||
        listFind(result.withConversion, (s) => s.tileDef.tileId === randomTileId) !== undefined,
      "Should include the Number-typed random sensor"
    );

    services.edit.tiles.delete(boolReadDef.tileId);
  });

  test("Test 57: Replace modifier inside [not] [sensor] [mod] -> action call arg tiles", () => {
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const seeDef = services.edit.tiles.get(mkSensorTileId("test-see54")) as BrainTileSensorDef;
    const modNearDef = services.edit.tiles.get(mkModifierTileId("test.near54")) as BrainTileModifierDef;

    const tiles = List.from<IBrainTileDef>([notOpDef, seeDef, modNearDef]);

    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.When,
        existingTiles: tiles,
        positionIndex: 2,
      }),
      catalogList(),
      services
    );

    const modFarDef = services.edit.tiles.get(mkModifierTileId("test.far54")) as BrainTileModifierDef;
    assert.ok(listFind(result.exact, (s) => s.tileDef.tileId === modFarDef.tileId) !== undefined, "Should offer [far]");
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === modNearDef.tileId) !== undefined,
      "Should offer [near]"
    );
  });

  test("Test 58: [1] [+] _ on a WHEN side excludes head-only sensors", () => {
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;

    const tiles = List.from<IBrainTileDef>([numLitDef, addOpDef]);

    const headOnlyFn = services.runtime.functions.register(
      4017,
      "test-head-only-number",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    const headOnlyDef = new BrainTileSensorDef(
      "test-head-only-number",
      mkActionDescriptor("sensor", headOnlyFn, CoreTypeIds.Number),
      { metadata: { label: "head-only number" }, headOnly: true }
    );
    services.edit.tiles.registerTileDef(headOnlyDef);

    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    const hasHeadOnlySensor =
      listFind(result.exact, (s) => s.tileDef.tileId === headOnlyDef.tileId) !== undefined ||
      listFind(result.withConversion, (s) => s.tileDef.tileId === headOnlyDef.tileId) !== undefined;
    assert.ok(!hasHeadOnlySensor, "[1] [+] _ should NOT include head-only sensors");
  });
});

// ---- Test 59-61: Capability requirements ----

describe("Capability requirements filtering", () => {
  test("Test 59: Tile with requirements excluded when capabilities not satisfied", () => {
    const requireBit = 5;
    const reqBitSet = new BitSet().set(requireBit);
    const reqLitDef = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      { t: 3, v: 99 },
      {
        metadata: { label: "guarded-99" },
        persist: false,
        valueLabel: "guarded-99",
        requirements: reqBitSet,
      },
      services
    );
    services.edit.tiles.registerTileDef(reqLitDef);

    // No rule -> excluded (fail closed)
    const result1 = suggestTiles({ ruleSide: RuleSide.Do }, catalogList(), services);
    assert.ok(
      listFind(result1.exact, (s) => s.tileDef.tileId === reqLitDef.tileId) === undefined,
      "Should be excluded when no rule is named"
    );

    // A provider giving no capabilities -> excluded
    const result2 = suggestTiles(
      { ruleSide: RuleSide.Do, ruleDef: ruleWithWhenProvider(new BitSet()) },
      catalogList(),
      services
    );
    assert.ok(
      listFind(result2.exact, (s) => s.tileDef.tileId === reqLitDef.tileId) === undefined,
      "Should be excluded when empty capabilities"
    );

    // Matching capabilities -> included
    const capBitSet = new BitSet().set(requireBit);
    const result3 = suggestTiles(
      { ruleSide: RuleSide.Do, ruleDef: ruleWithWhenProvider(capBitSet) },
      catalogList(),
      services
    );
    assert.ok(
      listFind(result3.exact, (s) => s.tileDef.tileId === reqLitDef.tileId) !== undefined,
      "Should be included when matching"
    );

    // Non-matching capabilities -> excluded
    const wrongCapBitSet = new BitSet().set(requireBit + 1);
    const result4 = suggestTiles(
      { ruleSide: RuleSide.Do, ruleDef: ruleWithWhenProvider(wrongCapBitSet) },
      catalogList(),
      services
    );
    assert.ok(
      listFind(result4.exact, (s) => s.tileDef.tileId === reqLitDef.tileId) === undefined,
      "Should be excluded when wrong bits"
    );

    services.edit.tiles.delete(reqLitDef.tileId);
  });

  test("An output tile is suggested only when a declaring sensor provides its identity key", () => {
    const outputDef = new BrainTileOutputDef(CoreTypeIds.Number, "rssi", {
      metadata: { label: "signal strength" },
    });
    services.edit.tiles.registerTileDef(outputDef);

    // A provider declaring no output -> not surfaced.
    const without = suggestTiles(
      { ruleSide: RuleSide.Do, ruleDef: ruleWithWhenProvider(new BitSet()) },
      catalogList(),
      services
    );
    assert.ok(
      listFind(without.exact, (s) => s.tileDef.tileId === outputDef.tileId) === undefined,
      "output tile must be hidden without a declaring sensor"
    );

    // Declaring sensor on the rule's WHEN side -> surfaced on its DO side.
    const withSensor = suggestTiles(
      { ruleSide: RuleSide.Do, ruleDef: ruleWithWhenProvider(new BitSet(), [outputDef]) },
      catalogList(),
      services
    );
    assert.ok(
      listFind(withSensor.exact, (s) => s.tileDef.tileId === outputDef.tileId) !== undefined,
      "output tile must surface downstream of a declaring sensor"
    );

    services.edit.tiles.delete(outputDef.tileId);
  });

  test("Output tiles are fail-closed: with no rule named, no output tile is offered", () => {
    const outputDef = new BrainTileOutputDef(CoreTypeIds.Number, "rssi", {
      metadata: { label: "signal strength" },
    });
    services.edit.tiles.registerTileDef(outputDef);

    // No rule and no tile before the position: nothing provides the key.
    const result = suggestTiles({ ruleSide: RuleSide.When }, catalogList(), services);
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === outputDef.tileId) === undefined,
      "output tile must not be offered when no rule is named"
    );
    assert.ok(
      listFind(result.withConversion, (s) => s.tileDef.tileId === outputDef.tileId) === undefined,
      "output tile must not be offered via conversion when no rule is named"
    );

    services.edit.tiles.delete(outputDef.tileId);
  });

  test("Output tiles with distinct identities gate independently", () => {
    // Two number outputs differing only by name resolve to distinct identity keys.
    const valueOut = new BrainTileOutputDef(CoreTypeIds.Number, "value", { metadata: { label: "value" } });
    const speedOut = new BrainTileOutputDef(CoreTypeIds.Number, "speed", { metadata: { label: "speed" } });
    services.edit.tiles.registerTileDef(valueOut);
    services.edit.tiles.registerTileDef(speedOut);

    // Only the "value" identity is provided; "speed" must stay hidden.
    const result = suggestTiles(
      { ruleSide: RuleSide.Do, ruleDef: ruleWithWhenProvider(new BitSet(), [valueOut]) },
      catalogList(),
      services
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === valueOut.tileId) !== undefined,
      "the provided output tile must surface"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === speedOut.tileId) === undefined,
      "a different-identity output tile must not surface from another output's key"
    );

    services.edit.tiles.delete(valueOut.tileId);
    services.edit.tiles.delete(speedOut.tileId);
  });

  test("Test 61: Multi-bit requirements need all bits present", () => {
    const reqMulti = new BitSet().set(2).set(4);
    const multiLitDef = new BrainTileLiteralDef(
      CoreTypeIds.Number,
      { t: 3, v: 55 },
      {
        metadata: { label: "multi-req" },
        persist: false,
        valueLabel: "multi-req",
        requirements: reqMulti,
      },
      services
    );
    services.edit.tiles.registerTileDef(multiLitDef);

    // Partial
    const result1 = suggestTiles(
      { ruleSide: RuleSide.Do, ruleDef: ruleWithWhenProvider(new BitSet().set(2)) },
      catalogList(),
      services
    );
    assert.ok(
      listFind(result1.exact, (s) => s.tileDef.tileId === multiLitDef.tileId) === undefined,
      "Partial capabilities should exclude"
    );

    // Full
    const result2 = suggestTiles(
      { ruleSide: RuleSide.Do, ruleDef: ruleWithWhenProvider(new BitSet().set(2).set(4)) },
      catalogList(),
      services
    );
    assert.ok(
      listFind(result2.exact, (s) => s.tileDef.tileId === multiLitDef.tileId) !== undefined,
      "Full capabilities should include"
    );

    // Superset
    const result3 = suggestTiles(
      { ruleSide: RuleSide.Do, ruleDef: ruleWithWhenProvider(new BitSet().set(2).set(3).set(4)) },
      catalogList(),
      services
    );
    assert.ok(
      listFind(result3.exact, (s) => s.tileDef.tileId === multiLitDef.tileId) !== undefined,
      "Superset should include"
    );

    services.edit.tiles.delete(multiLitDef.tileId);
  });
});

// ---- Test 62-65: Struct-specific operator and accessor tests ----

describe("Struct-specific operator and accessor behavior", () => {
  let posStructTypeId: string;
  let accessorXDef: BrainTileAccessorDef;
  let accessorYDef: BrainTileAccessorDef;
  let accessorMagDef: BrainTileAccessorDef;
  let posVarDef: BrainTileVariableDef;

  before(() => {
    posStructTypeId = services.runtime.types.addStructType("Position62", {
      atomId: mkTestAtomId(),
      fields: List.from([
        { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 },
        { name: "y", typeId: CoreTypeIds.Number, fieldIndex: 1 },
        { name: "mag", typeId: CoreTypeIds.Number, fieldIndex: 2 },
      ]),
    });
    accessorXDef = new BrainTileAccessorDef(posStructTypeId, "x", CoreTypeIds.Number, { metadata: { label: "x" } });
    accessorYDef = new BrainTileAccessorDef(posStructTypeId, "y", CoreTypeIds.Number, { metadata: { label: "y" } });
    accessorMagDef = new BrainTileAccessorDef(posStructTypeId, "mag", CoreTypeIds.Number, {
      metadata: { label: "mag" },
      readOnly: true,
    });
    services.edit.tiles.registerTileDef(accessorXDef);
    services.edit.tiles.registerTileDef(accessorYDef);
    services.edit.tiles.registerTileDef(accessorMagDef);

    posVarDef = new BrainTileVariableDef("test.posVar62", "my_position", posStructTypeId, "var-pos-62");
    services.edit.tiles.registerTileDef(posVarDef);
  });

  test("Test 62: Struct variable with no Assign overload -> assign + accessors", () => {
    assert.equal(
      services.edit.operatorOverloads.resolve(CoreOpId.Assign, [posStructTypeId, posStructTypeId]),
      undefined,
      "no Assign overload is registered for the struct"
    );

    const varTiles = List.from<IBrainTileDef>([posVarDef]);
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: varTiles }, catalogList(), services);

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Assign)) !== undefined,
      "assign should be suggested"
    );
    assert.ok(resultContains(result, accessorXDef.tileId), "accessor 'x' should be suggested");
    assert.ok(resultContains(result, accessorYDef.tileId), "accessor 'y' should be suggested");
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Add)) === undefined,
      "add should NOT be suggested for struct"
    );
  });

  test("Test 64: Read-only accessor -> assignment NOT suggested", () => {
    const fieldAccessTiles = List.from<IBrainTileDef>([posVarDef, accessorMagDef]);
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: fieldAccessTiles }, catalogList(), services);

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Assign)) === undefined,
      "assign should NOT be suggested after read-only field"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Add)) !== undefined,
      "add should still be suggested"
    );
  });

  test("Test 65: the parse of [$pos] [mag] -> assign excluded (read-only)", () => {
    const tiles = List.from<IBrainTileDef>([posVarDef, accessorMagDef]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);

    assert.equal(expr.kind, "fieldAccess");
    if (expr.kind === "fieldAccess") {
      assert.ok(expr.accessor.readOnly === true, "Accessor should be read-only");

      const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);
      assert.ok(
        listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Assign)) === undefined,
        "assign should NOT be suggested after read-only [mag]"
      );

      // Non-readOnly accessor on same struct should still allow assign
      const tiles2 = List.from<IBrainTileDef>([posVarDef, accessorXDef]);
      const result2 = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles2 }, catalogList(), services);
      assert.ok(
        listFind(result2.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Assign)) !== undefined,
        "assign should be suggested after non-readOnly [x]"
      );
    }
  });

  test("a literal's routed field offers assignment; its plain field does not", () => {
    const routedLevelDef = new BrainTileAccessorDef(posStructTypeId, "level", CoreTypeIds.Number, { routed: true });
    const literal = new BrainTileLiteralDef(posStructTypeId, VOID_VALUE, { valueLabel: "origin62" }, services);
    const offersAssign = (accessor: BrainTileAccessorDef): boolean => {
      const tiles = List.from<IBrainTileDef>([literal, accessor]);
      const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);
      return listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Assign)) !== undefined;
    };

    assert.equal(offersAssign(routedLevelDef), true, "a routed field of a literal is assignable");
    assert.equal(offersAssign(accessorXDef), false, "a plain field of a literal is not");
  });
});

// ---- Test 66-73: Parentheses / countUnclosedParens ----

describe("Parentheses (countUnclosedParens and close-paren suggestions)", () => {
  test("Test 66: countUnclosedParens utility", () => {
    const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as IBrainTileDef;

    assert.equal(countUnclosedParens(List.empty<IBrainTileDef>()), 0, "empty list -> 0");
    assert.equal(countUnclosedParens(List.from([openParen])), 1, "[(] -> 1");
    assert.equal(countUnclosedParens(List.from([openParen, numLitDef, closeParen])), 0, "[(] [2] [)] -> 0");
    assert.equal(countUnclosedParens(List.from<IBrainTileDef>([openParen, numLitDef])), 1, "[(] [2] -> 1");
    assert.equal(
      countUnclosedParens(List.from<IBrainTileDef>([openParen, openParen, numLitDef])),
      2,
      "[(] [(] [2] -> 2"
    );
    assert.equal(
      countUnclosedParens(List.from<IBrainTileDef>([openParen, openParen, numLitDef, closeParen])),
      1,
      "[(] [(] [2] [)] -> 1"
    );
    assert.equal(
      countUnclosedParens(
        List.from<IBrainTileDef>([openParen, openParen, numLitDef, closeParen, addOpDef, numLitDef, closeParen])
      ),
      0,
      "fully balanced nested -> 0"
    );
  });

  test("Test 67: [(] [2] _ -> close paren suggested, actuators excluded", () => {
    const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;

    const tiles = List.from<IBrainTileDef>([openParen, numLitDef]);
    const depth = countUnclosedParens(tiles);

    assert.equal(depth, 1);
    const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: tiles }, catalogList(), services);

    const closeParenId = mkControlFlowTileId(CoreControlFlowId.CloseParen);
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === closeParenId) !== undefined,
      "Close paren should be suggested"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Add)) !== undefined,
      "Infix operators should be available"
    );
    assert.ok(
      !listFind(result.exact, (s) => s.tileDef.kind === "actuator"),
      "Actuators should NOT be suggested inside parens"
    );
  });

  test("Test 68: [(] _ (empty) on a WHEN side -> head-only sensors, the group being at the head; no actuators", () => {
    const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const tiles = List.from<IBrainTileDef>([openParen]);
    const depth = countUnclosedParens(tiles);

    assert.equal(depth, 1);
    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.kind === "literal") !== undefined,
      "Literals should be suggested"
    );
    assert.ok(
      !listFind(result.exact, (s) => s.tileDef.kind === "actuator"),
      "Actuators should NOT be suggested inside parens"
    );
    assert.ok(
      listFind(result.exact, (s) => isHeadOnlyTileDef(s.tileDef)) !== undefined,
      "a head-only sensor is suggested inside a group at the head"
    );
  });

  test("Test 69: Balanced parens (depth=0) -> no close paren", () => {
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;

    const litTiles = List.from<IBrainTileDef>([numLitDef]);
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: litTiles }, catalogList(), services);

    const closeParenId = mkControlFlowTileId(CoreControlFlowId.CloseParen);
    assert.ok(
      !listFind(result.exact, (s) => s.tileDef.tileId === closeParenId),
      "Close paren should NOT be suggested when depth 0"
    );
  });

  test("Test 70: [(] [2] [+] _ -> incomplete inside parens, actuators excluded", () => {
    const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as IBrainTileDef;

    const tiles = List.from<IBrainTileDef>([openParen, numLitDef, addOpDef]);
    const depth = countUnclosedParens(tiles);

    assert.equal(depth, 1);
    const result = suggestTiles({ ruleSide: RuleSide.Either, tilesBefore: tiles }, catalogList(), services);

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.kind === "literal") !== undefined,
      "Literals should be suggested"
    );
    assert.ok(!listFind(result.exact, (s) => s.tileDef.kind === "actuator"), "Actuators should NOT be suggested");
    assert.ok(
      !listFind(result.exact, (s) => s.tileDef.tileId === mkControlFlowTileId(CoreControlFlowId.CloseParen)),
      "Close paren should NOT be suggested when expression incomplete"
    );
  });

  test("Test 72: Replace close paren in [(] [2] [)] -> infix ops + close paren", () => {
    const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;

    const tiles = List.from<IBrainTileDef>([openParen, numLitDef, closeParen]);
    const depth = countUnclosedParens(tiles.slice(0, 2));

    assert.equal(depth, 1);
    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Either,
        existingTiles: tiles,
        positionIndex: 2,
      }),
      catalogList(),
      services
    );

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined,
      "Infix operators should be suggested"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkControlFlowTileId(CoreControlFlowId.CloseParen)) !==
        undefined,
      "Close paren should be suggested"
    );
    assert.ok(
      !listFind(result.exact, (s) => s.tileDef.kind === "actuator"),
      "Actuators should NOT be suggested inside parens"
    );
  });

  test("Test 73: Replace [divided by] in [(] [2] [divided by] -> close paren suggested", () => {
    const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const numLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Number
      ) as BrainTileLiteralDef;
    const divOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Divide)) as IBrainTileDef;

    const tiles = List.from<IBrainTileDef>([openParen, numLitDef, divOpDef]);
    const depth = countUnclosedParens(tiles.slice(0, 2));

    assert.equal(depth, 1);
    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Either,
        existingTiles: tiles,
        positionIndex: 2,
      }),
      catalogList(),
      services
    );

    assert.ok(
      listFind(result.exact, (s) => s.tileDef.kind === "operator") !== undefined,
      "Infix operators should be suggested"
    );
    assert.ok(
      listFind(result.exact, (s) => s.tileDef.tileId === mkControlFlowTileId(CoreControlFlowId.CloseParen)) !==
        undefined,
      "Close paren should be suggested when replacing operator inside unclosed parens"
    );
  });
});

// ---- Test 78-80: Paren suppression inside action calls ----

describe("Unclosed parens suppress named tiles in action calls", () => {
  let sayActuatorDef: BrainTileActuatorDef;
  let durationParamDef: BrainTileParameterDef;
  let numLitDef: BrainTileLiteralDef;
  let strLitDef: BrainTileLiteralDef;
  let addOpDef: BrainTileOperatorDef;
  let openParen: IBrainTileDef;
  let closeParen: IBrainTileDef;

  before(() => {
    const durationId = "test.duration.78";
    durationParamDef = new BrainTileParameterDef(durationId, CoreTypeIds.Number, { metadata: { label: "duration" } });
    services.edit.tiles.registerTileDef(durationParamDef);

    const anonStr = param(CoreParameterId.AnonymousString, { anonymous: true });
    const durationParam = param(durationId);
    const callDef = mkCallDef(bag(optional(anonStr), optional(durationParam)));
    const fnEntry = services.runtime.functions.register(
      4011,
      "test-say-78",
      false,
      { exec: () => VOID_VALUE },
      callDef
    );
    sayActuatorDef = new BrainTileActuatorDef("test-say-78", mkActionDescriptor("actuator", fnEntry), {
      metadata: { label: "say" },
      placement: TilePlacement.DoSide,
    });
    services.edit.tiles.registerTileDef(sayActuatorDef);

    numLitDef = new BrainTileLiteralDef(CoreTypeIds.Number, "5", { metadata: { label: "5" } }, services);
    services.edit.tiles.registerTileDef(numLitDef);

    strLitDef = new BrainTileLiteralDef(
      CoreTypeIds.String,
      "test78greet",
      { metadata: { label: "test78greet" } },
      services
    );
    services.edit.tiles.registerTileDef(strLitDef);

    addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;
    openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  });

  test("Test 78: [say] [(] _ -> named params suppressed, value tiles offered", () => {
    const tiles = List.from<IBrainTileDef>([sayActuatorDef, openParen]);
    const depth = countUnclosedParens(tiles);

    assert.equal(depth, 1);
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);

    const hasDuration = listFind(result.exact, (s) => s.tileDef.tileId === durationParamDef.tileId) !== undefined;
    assert.ok(!hasDuration, "[say] [(] should NOT offer [duration] (paren not closed)");

    // String literal should be exact (AnonString slot expects String)
    const hasStrLiteral = listFind(result.exact, (s) => s.tileDef.tileId === strLitDef.tileId) !== undefined;
    assert.ok(hasStrLiteral, "[say] [(] should offer string literal tiles (exact for AnonString)");

    // Number literal should appear via conversion (Number -> String)
    const hasNumLiteral =
      listFind(result.exact, (s) => s.tileDef.tileId === numLitDef.tileId) !== undefined ||
      listFind(result.withConversion, (s) => s.tileDef.tileId === numLitDef.tileId) !== undefined;
    assert.ok(hasNumLiteral, "[say] [(] should offer number literal tiles (via conversion)");
  });

  test("Test 79: [say] [(] [5] _ -> named params suppressed, close paren + infix ops", () => {
    const tiles = List.from<IBrainTileDef>([sayActuatorDef, openParen, numLitDef]);
    const depth = countUnclosedParens(tiles);

    assert.equal(depth, 1);
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);

    const hasDuration = listFind(result.exact, (s) => s.tileDef.tileId === durationParamDef.tileId) !== undefined;
    assert.ok(!hasDuration, "[say] [(] [5] should NOT offer [duration] (paren not closed)");

    const hasCloseParen =
      listFind(result.exact, (s) => s.tileDef.tileId === mkControlFlowTileId(CoreControlFlowId.CloseParen)) !==
      undefined;
    assert.ok(hasCloseParen, "[say] [(] [5] should offer close paren");

    const hasInfixOp =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"
      ) !== undefined;
    assert.ok(hasInfixOp, "[say] [(] [5] should offer infix operators");
  });

  test("Test 80: [say] [(] [5] [)] _ -> named params available again", () => {
    const tiles = List.from<IBrainTileDef>([sayActuatorDef, openParen, numLitDef, closeParen]);
    const depth = countUnclosedParens(tiles);

    assert.equal(depth, 0);
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);

    const hasDuration = listFind(result.exact, (s) => s.tileDef.tileId === durationParamDef.tileId) !== undefined;
    assert.ok(hasDuration, "[say] [(] [5] [)] should offer [duration] (parens balanced)");
  });

  test("Test 81: Replace [(] in [say] [(] -> no actuators, value tiles offered", () => {
    const tiles = List.from<IBrainTileDef>([sayActuatorDef, openParen]);
    const depth = countUnclosedParens(tiles.slice(0, 1));

    assert.equal(depth, 0);
    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: tiles,
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
    assert.ok(!hasActuator, "Replacing [(] in [say] [(] should NOT offer actuators");

    // String literals should be offered (AnonString slot expects String)
    const hasStrLiteral =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "literal" && getTileOutputType(s.tileDef) === CoreTypeIds.String
      ) !== undefined;
    assert.ok(hasStrLiteral, "Replacing [(] in [say] [(] should offer String literals");

    // Open paren should be offered (to re-place a paren)
    const openParenId = mkControlFlowTileId(CoreControlFlowId.OpenParen);
    const hasOpenParen = listFind(result.exact, (s) => s.tileDef.tileId === openParenId) !== undefined;
    assert.ok(hasOpenParen, "Replacing [(] in [say] [(] should offer open paren");
  });

  test("Test 82: Replace [(] in [say] [(] [5] [)] -> no actuators, value tiles offered", () => {
    const tiles = List.from<IBrainTileDef>([sayActuatorDef, openParen, numLitDef, closeParen]);

    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: tiles,
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
    assert.ok(!hasActuator, "Replacing [(] in [say] [(] [5] [)] should NOT offer actuators");

    // Value tiles should be available (replacing the paren in the anon slot)
    const hasStrLiteral =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "literal" && getTileOutputType(s.tileDef) === CoreTypeIds.String
      ) !== undefined;
    assert.ok(hasStrLiteral, "Replacing [(] in [say] [(] [5] [)] should offer String literals");
  });

  test("Test 84: [say] [(] [5] [+] _ -> Number is exact, String is conversion only", () => {
    const tiles = List.from<IBrainTileDef>([sayActuatorDef, openParen, numLitDef, addOpDef]);
    const depth = countUnclosedParens(tiles);

    assert.equal(depth, 1);
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tiles }, catalogList(), services);

    // Number literal should be an exact match (the + operator with Number LHS expects Number RHS),
    // not just a conversion match via the outer AnonString slot's String type.
    const numExact = listFind(result.exact, (s) => s.tileDef.tileId === numLitDef.tileId) !== undefined;
    assert.ok(numExact, "[say] [(] [5] [+] _ should offer Number literal as exact match");

    // String literal should NOT be an exact match -- the operator context expects
    // Number, so String is only available via conversion (same as the standalone
    // expression [(] [1] [+] _ outside an action call).
    const strExact = listFind(result.exact, (s) => s.tileDef.tileId === strLitDef.tileId) !== undefined;
    assert.ok(!strExact, "[say] [(] [5] [+] _ should NOT offer String literal as exact match");

    const strConversion = listFind(result.withConversion, (s) => s.tileDef.tileId === strLitDef.tileId) !== undefined;
    assert.ok(strConversion, "[say] [(] [5] [+] _ should offer String literal as conversion match");
  });

  test("Test 83: Replace [say] in [say] [(] -> actuators available", () => {
    const tiles = List.from<IBrainTileDef>([sayActuatorDef, openParen]);

    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: tiles,
        positionIndex: 0,
      }),
      catalogList(),
      services
    );

    const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
    assert.ok(hasActuator, "Replacing [say] in [say] [(] should offer actuators");
  });

  test("Test 85: Replace [(] in [say] [(] [5] [+] -> parameters available", () => {
    const tiles = List.from<IBrainTileDef>([sayActuatorDef, openParen, numLitDef, addOpDef]);

    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: tiles,
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    // In place of [(], what fits after [say] is offered: its named parameters, [duration] included.
    const hasDuration = listFind(result.exact, (s) => s.tileDef.tileId === durationParamDef.tileId) !== undefined;
    assert.ok(hasDuration, "Replacing [(] in [say] [(] [5] [+] should offer [duration]");
  });

  test("Test 86: Replace [5] in [say] [(] [5] [+] -> no actuators", () => {
    const tiles = List.from<IBrainTileDef>([sayActuatorDef, openParen, numLitDef, addOpDef]);
    const depth = countUnclosedParens(tiles.slice(0, 2));

    assert.equal(depth, 1);
    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: tiles,
        positionIndex: 2,
      }),
      catalogList(),
      services
    );

    // Inside an unclosed paren, actuators are not valid -- only value-producing
    // tiles should be offered when replacing the [5] literal.
    const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
    assert.ok(!hasActuator, "Replacing [5] in [say] [(] [5] [+] should NOT offer actuators");

    // Number literal should still be available as a value tile
    const hasNumLiteral =
      resultContains(result, numLitDef.tileId) ||
      listFind(result.withConversion, (s) => s.tileDef.tileId === numLitDef.tileId) !== undefined;
    assert.ok(hasNumLiteral, "Replacing [5] in [say] [(] [5] [+] should offer Number literals");
  });

  test("Test 87: Replace [5] in [say] [5] [+] -> no actuators (value position)", () => {
    const tiles = List.from<IBrainTileDef>([sayActuatorDef, numLitDef, addOpDef]);
    const depth = countUnclosedParens(tiles.slice(0, 1));

    assert.equal(depth, 0);
    const result = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: tiles,
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    // Even without parens, replacing a value operand inside a binary expression
    // should not offer actuators (they return Void, not a value).
    const hasActuator = listFind(result.exact, (s) => s.tileDef.kind === "actuator") !== undefined;
    assert.ok(!hasActuator, "Replacing [5] in [say] [5] [+] should NOT offer actuators");

    // Number literals should be available as value tiles
    const hasNumLiteral =
      resultContains(result, numLitDef.tileId) ||
      listFind(result.withConversion, (s) => s.tileDef.tileId === numLitDef.tileId) !== undefined;
    assert.ok(hasNumLiteral, "Replacing [5] in [say] [5] [+] should offer Number literals");
  });

  test("Test 88: Insert before [(] in DO [(] [1] -> negate prefix operator available", () => {
    // When inserting before position 0, the tiles preceding the insertion point
    // are empty: their parse is an EmptyExpr, and countUnclosedParens returns 0.
    // This is what the UI passes to suggestTiles for insert-before mode.
    const tilesBeforeInsert = List.empty<IBrainTileDef>();
    const expr = firstExprOf(tilesBeforeInsert, services.shared.conversions, services.runtime.types);
    const depth = countUnclosedParens(tilesBeforeInsert);

    assert.equal(depth, 0);
    assert.equal(expr.kind, "empty", "No tiles before insertion point -> EmptyExpr");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: tilesBeforeInsert }, catalogList(), services);

    // Negate (prefix operator) should be available at expression start
    const hasNegate =
      listFind(result.exact, (s) => s.tileDef.tileId === mkOperatorTileId(CoreOpId.Negate)) !== undefined;
    assert.ok(hasNegate, "Insert before [(] should offer negate prefix operator");

    // Open paren should also be available
    const hasOpenParen =
      listFind(result.exact, (s) => s.tileDef.tileId === mkControlFlowTileId(CoreControlFlowId.OpenParen)) !==
      undefined;
    assert.ok(hasOpenParen, "Insert before [(] should offer open paren");

    // Number literals should be available (expression start)
    const hasNumLiteral = listFind(result.exact, (s) => s.tileDef.tileId === numLitDef.tileId) !== undefined;
    assert.ok(hasNumLiteral, "Insert before [(] should offer number literals");
  });
});

// ---- Paren groups around and inside a call ----

describe("Paren groups around and inside a call", () => {
  let pgOpenParen: IBrainTileDef;
  let pgCloseParen: IBrainTileDef;
  /** Two optional modifiers, so one remains available after the other is placed. */
  let pgKind: BrainTileModifierDef;
  let pgRange: BrainTileModifierDef;
  /** Head-only Boolean sensor whose modifiers are all optional. */
  let pgSensor: BrainTileSensorDef;
  /** Head-only Boolean sensor with a required anonymous Number argument. */
  let pgReqSensor: BrainTileSensorDef;
  /** Actuator with a required anonymous Number argument and an optional named parameter. */
  let pgDrive: BrainTileActuatorDef;
  let pgPower: BrainTileParameterDef;
  let pgNumLit: BrainTileLiteralDef;

  before(() => {
    pgOpenParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    pgCloseParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    pgNumLit = new BrainTileLiteralDef(CoreTypeIds.Number, 7, { metadata: { label: "7" } }, services);

    pgKind = new BrainTileModifierDef("pg.kind", { metadata: { label: "pg kind" } });
    pgRange = new BrainTileModifierDef("pg.range", { metadata: { label: "pg range" } });
    const seeFn = services.runtime.functions.register(
      4600,
      "pg-see",
      false,
      { exec: () => TRUE_VALUE },
      mkCallDef(bag(optional(mod("pg.kind")), optional(mod("pg.range"))))
    );
    pgSensor = new BrainTileSensorDef("pg-see", mkActionDescriptor("sensor", seeFn, CoreTypeIds.Boolean), {
      metadata: { label: "pg see" },
      headOnly: true,
    });

    const pgReqNum = new BrainTileParameterDef("pg.reqNum", CoreTypeIds.Number, { metadata: { label: "pg req" } });
    const reqFn = services.runtime.functions.register(
      4601,
      "pg-req-see",
      false,
      { exec: () => TRUE_VALUE },
      mkCallDef(seq(param("pg.reqNum", { name: "pgReq", required: true, anonymous: true })))
    );
    pgReqSensor = new BrainTileSensorDef("pg-req-see", mkActionDescriptor("sensor", reqFn, CoreTypeIds.Boolean), {
      metadata: { label: "pg req see" },
      headOnly: true,
    });

    pgPower = new BrainTileParameterDef("pg.power", CoreTypeIds.Number, { metadata: { label: "pg power" } });
    const pgSpeed = new BrainTileParameterDef("pg.speed", CoreTypeIds.Number, { metadata: { label: "pg speed" } });
    const driveFn = services.runtime.functions.register(
      4602,
      "pg-drive",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(
        seq(param("pg.speed", { name: "pgSpeed", required: true, anonymous: true }), bag(optional(param("pg.power"))))
      )
    );
    pgDrive = new BrainTileActuatorDef("pg-drive", mkActionDescriptor("actuator", driveFn), {
      metadata: { label: "pg drive" },
    });

    for (const def of [pgNumLit, pgKind, pgRange, pgSensor, pgReqNum, pgReqSensor, pgPower, pgSpeed, pgDrive]) {
      services.edit.tiles.registerTileDef(def);
    }
  });

  /** The offering at the end of `tiles`, as the editor computes it for an append. */
  function offeringAfter(tiles: IBrainTileDef[]): TileSuggestionResult {
    const list = List.from(tiles);
    return suggestTiles(
      {
        ruleSide: RuleSide.Either,
        tilesBefore: list,
      },
      catalogList(),
      services
    );
  }

  function offers(result: TileSuggestionResult, tileId: string): boolean {
    return (
      listFind(result.exact, (s) => s.tileDef.tileId === tileId) !== undefined ||
      listFind(result.withConversion, (s) => s.tileDef.tileId === tileId) !== undefined
    );
  }

  test("a closed group around a call ends it: its remaining argument slots are not offered", () => {
    const result = offeringAfter([pgOpenParen, pgSensor, pgKind, pgCloseParen]);

    assert.ok(!offers(result, pgRange.tileId), "the call's remaining modifier is not valid after the group closed");
    assert.ok(!offers(result, pgKind.tileId));
  });

  test("a closed group around a call offers what may follow a complete value", () => {
    const result = offeringAfter([pgOpenParen, pgSensor, pgKind, pgCloseParen]);

    assert.ok(offers(result, mkOperatorTileId(CoreOpId.And)), "the group is a complete Boolean value");
  });

  test("an open group around a call still offers the call's remaining argument slots", () => {
    const result = offeringAfter([pgOpenParen, pgSensor, pgKind]);

    assert.ok(offers(result, pgRange.tileId), "the call is still taking arguments inside the open group");
  });

  test("an open group around a complete call offers the closing paren", () => {
    const result = offeringAfter([pgOpenParen, pgSensor, pgKind]);

    assert.ok(offers(result, mkControlFlowTileId(CoreControlFlowId.CloseParen)));
  });

  test("an open group whose call still needs a required argument does not offer the closing paren", () => {
    const result = offeringAfter([pgOpenParen, pgReqSensor]);

    assert.ok(!offers(result, mkControlFlowTileId(CoreControlFlowId.CloseParen)));
  });

  test("a group closed inside a call's argument leaves the call taking arguments", () => {
    const result = offeringAfter([pgDrive, pgOpenParen, pgNumLit, pgCloseParen]);

    assert.ok(offers(result, pgPower.tileId), "the group closed the argument, not the call");
  });

  test("a group open inside a call's argument suppresses the call's named arguments", () => {
    const result = offeringAfter([pgDrive, pgOpenParen, pgNumLit]);

    assert.ok(!offers(result, pgPower.tileId), "the argument's group must close first");
    assert.ok(offers(result, mkControlFlowTileId(CoreControlFlowId.CloseParen)));
  });
});

// ---- Test 74-76: Replace repeated modifier, anon slot value ----

describe("Replace repeated modifier and anonymous slot value", () => {
  let richActuatorDef: BrainTileActuatorDef;
  let richCallDef: ReturnType<typeof mkCallDef>;
  let modFastDef: BrainTileModifierDef;
  let modSlowDef: BrainTileModifierDef;
  let slotFast: number;

  before(() => {
    modFastDef = services.edit.tiles.get(mkModifierTileId("test.fast")) as BrainTileModifierDef;
    modSlowDef = services.edit.tiles.get(mkModifierTileId("test.slow")) as BrainTileModifierDef;
    richActuatorDef = services.edit.tiles.get(mkActuatorTileId("test-rich")) as BrainTileActuatorDef;
    richCallDef = richActuatorDef.action.callDef;
    slotFast = richCallDef.argSlots
      .toArray()
      .find((s) => isDeclaredArgSlot(s) && s.argSpec.tileId === mkModifierTileId("test.fast"))!.slotId;
  });

  test("Test 74: Replace repeated modifier preserves choice exclusion", () => {
    const result74 = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: List.from<IBrainTileDef>([richActuatorDef, modFastDef, modFastDef]),
        positionIndex: 2,
      }),
      catalogList(),
      services
    );
    assert.ok(
      resultContains(result74, modFastDef.tileId),
      "modFast should be available when replacing one of two (max 2)"
    );
    assert.ok(
      !resultContains(result74, modSlowDef.tileId),
      "modSlow should NOT be available -- other [fast] still fills the choice"
    );
  });

  test("Test 75: Replace value in anonymous slot -> actuators excluded", () => {
    const anonNumParamId = "test.anonNum75";
    const anonNumParamDef = new BrainTileParameterDef(anonNumParamId, CoreTypeIds.Number, {
      metadata: { label: "amt" },
    });
    services.edit.tiles.registerTileDef(anonNumParamDef);

    const callDef75 = mkCallDef(bag(param(anonNumParamId, { anonymous: true })));
    const fnEntry75 = services.runtime.functions.register(
      4012,
      "test-anon75",
      false,
      { exec: () => VOID_VALUE },
      callDef75
    );
    const actuatorDef75 = new BrainTileActuatorDef("test-anon75", mkActionDescriptor("actuator", fnEntry75), {
      metadata: { label: "anon75" },
    });
    services.edit.tiles.registerTileDef(actuatorDef75);

    const litDef = services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal" && getTileOutputType(t) === CoreTypeIds.Number) as BrainTileLiteralDef;

    const result75 = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: List.from<IBrainTileDef>([actuatorDef75, litDef]),
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    assert.ok(
      listFind(result75.exact, (s) => getTileOutputType(s.tileDef) === CoreTypeIds.Number) !== undefined,
      "Should suggest Number tiles"
    );
    assert.ok(!listFind(result75.exact, (s) => s.tileDef.kind === "actuator"), "Actuators should NOT appear in exact");
    assert.ok(
      !listFind(result75.withConversion, (s) => s.tileDef.kind === "actuator"),
      "Actuators should NOT appear in withConversion"
    );
  });

  test("Test 76: Replace page tile in choice(AnonNumber, AnonString) -> page is exact match", () => {
    // The switch-page actuator has choice(AnonNumber, AnonString). In place of the
    // page tile, what fits after [switch page] is offered: a page tile outputs
    // String, an exact match for the AnonString choice, not a conversion.
    const switchPageTileId = mkActuatorTileId(CoreHostActions.SwitchPage.key);
    const switchPageTile = services.edit.tiles.get(switchPageTileId) as BrainTileActuatorDef;
    assert.ok(switchPageTile, "switch-page actuator must exist");

    const pageDef = new BrainTilePageDef("test-page-76", "My Page");
    services.edit.tiles.registerTileDef(pageDef);

    const result76 = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: List.from<IBrainTileDef>([switchPageTile, pageDef]),
        positionIndex: 1,
      }),
      catalogList(),
      services
    );

    // Page tiles produce String, which should be an exact match for AnonString
    const pageInExact = listFind(result76.exact, (s) => s.tileDef.tileId === pageDef.tileId);
    assert.ok(pageInExact !== undefined, "Page tile should appear in exact suggestions");
    assert.equal(
      pageInExact?.compatibility,
      TileCompatibility.Exact,
      "Page tile should have Exact compatibility, not Conversion"
    );

    // String tiles in general should also be exact
    const stringInExact = listFind(
      result76.exact,
      (s) => s.tileDef.kind === "literal" && getTileOutputType(s.tileDef) === CoreTypeIds.String
    );
    assert.ok(stringInExact !== undefined, "String literals should be in exact");

    // Number tiles should also be exact (via AnonNumber sibling)
    const numberInExact = listFind(
      result76.exact,
      (s) => s.tileDef.kind === "literal" && getTileOutputType(s.tileDef) === CoreTypeIds.Number
    );
    assert.ok(numberInExact !== undefined, "Number literals should also be in exact");

    // Page tile should NOT appear in withConversion
    const pageInConversion = listFind(result76.withConversion, (s) => s.tileDef.tileId === pageDef.tileId);
    assert.ok(pageInConversion === undefined, "Page tile should NOT appear in withConversion");
  });
});

// ---- Test 77-78: See-like sensor with optional(choice(repeated())) ----

describe("See-like sensor optional+choice+repeated modifiers", () => {
  test("Test 77: [see-like] -> nearby and faraway modifiers available", () => {
    const modCarnDef = new BrainTileModifierDef("test.carn77", { metadata: { label: "carnivore" } });
    const modHerbDef = new BrainTileModifierDef("test.herb77", { metadata: { label: "herbivore" } });
    const modPlantDef = new BrainTileModifierDef("test.plant77", { metadata: { label: "plant" } });
    const modNearDef77 = new BrainTileModifierDef("test.near77", { metadata: { label: "nearby" } });
    const modFarDef77 = new BrainTileModifierDef("test.far77", { metadata: { label: "far away" } });
    services.edit.tiles.registerTileDef(modCarnDef);
    services.edit.tiles.registerTileDef(modHerbDef);
    services.edit.tiles.registerTileDef(modPlantDef);
    services.edit.tiles.registerTileDef(modNearDef77);
    services.edit.tiles.registerTileDef(modFarDef77);

    const seeCallDef = mkCallDef(
      bag(
        optional(choice(mod("test.carn77"), mod("test.herb77"), mod("test.plant77"))),
        optional(choice(repeated(mod("test.near77"), { max: 3 }), repeated(mod("test.far77"), { max: 3 })))
      )
    );
    const seeFnEntry = services.runtime.functions.register(
      4013,
      "test-see77",
      false,
      { exec: () => TRUE_VALUE },
      seeCallDef
    );
    const seeDef77 = new BrainTileSensorDef(
      "test-see77",
      mkActionDescriptor("sensor", seeFnEntry, CoreTypeIds.Boolean),
      {
        metadata: { label: "see" },
      }
    );
    services.edit.tiles.registerTileDef(seeDef77);

    // The sensor with no modifiers placed
    const seeTiles = List.from<IBrainTileDef>([seeDef77]);

    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: seeTiles }, catalogList(), services);

    assert.ok(resultContains(result, modCarnDef.tileId), "carnivore should be available");
    assert.ok(resultContains(result, modHerbDef.tileId), "herbivore should be available");
    assert.ok(resultContains(result, modPlantDef.tileId), "plant should be available");
    assert.ok(resultContains(result, modNearDef77.tileId), "nearby should be available");
    assert.ok(resultContains(result, modFarDef77.tileId), "far away should be available");
  });

  test("Test 78: [see-like] [carnivore] -> nearby and faraway still available", () => {
    const seeDef = services.edit.tiles.get(mkSensorTileId("test-see77")) as BrainTileSensorDef;
    const modCarnDef = services.edit.tiles.get(mkModifierTileId("test.carn77")) as BrainTileModifierDef;
    const modNearDef = services.edit.tiles.get(mkModifierTileId("test.near77")) as BrainTileModifierDef;
    const modFarDef = services.edit.tiles.get(mkModifierTileId("test.far77")) as BrainTileModifierDef;

    const seeTiles = List.from<IBrainTileDef>([seeDef, modCarnDef]);

    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: seeTiles }, catalogList(), services);

    assert.ok(resultContains(result, modNearDef.tileId), "nearby should be available after carnivore placed");
    assert.ok(resultContains(result, modFarDef.tileId), "far away should be available after carnivore placed");
  });
});

// ---- Test 89: Right-spine operator rebinding ----

describe("Right-spine operator rebinding", () => {
  test("Test 89: [numVar] [>] [numVar] -> numeric operators suggested via right-spine rebinding", () => {
    const numVarDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "variable" && (t as BrainTileVariableDef).varType === CoreTypeIds.Number
      ) as BrainTileVariableDef;
    assert.ok(numVarDef, "Need a Number variable tile");

    const gtOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.GreaterThan)) as BrainTileOperatorDef;
    assert.ok(gtOpDef, "Need the > operator tile");

    // The complete comparison [a] [>] [b]
    const binaryTiles = List.from<IBrainTileDef>([numVarDef, gtOpDef, numVarDef]);

    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: binaryTiles }, catalogList(), services);

    // Boolean-compatible operators should be suggested (overall expr type is Boolean)
    assert.ok(resultContains(result, mkOperatorTileId(CoreOpId.And)), "and should be suggested (Boolean LHS)");
    assert.ok(resultContains(result, mkOperatorTileId(CoreOpId.Or)), "or should be suggested (Boolean LHS)");

    // Numeric operators should ALSO be suggested because they have higher precedence
    // than > and would rebind with the right operand [b] (Number) via Pratt parsing.
    // e.g., [a] [>] [b] [*] [c] parses as a > (b * c)
    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Multiply)),
      "multiply should be suggested (rebinds with Number right operand)"
    );
    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Add)),
      "add should be suggested (rebinds with Number right operand)"
    );
    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Subtract)),
      "subtract should be suggested (rebinds with Number right operand)"
    );
    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Divide)),
      "divide should be suggested (rebinds with Number right operand)"
    );
    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Modulo)),
      "modulo should be suggested (rebinds with Number right operand)"
    );
  });

  test("Test 89b: the tiles the UI passes for [numVar] [>] [numVar] -> numeric operators available", () => {
    const numVarDef = services.edit.tiles
      .getAll()
      .toArray()
      .find(
        (t) => t.kind === "variable" && (t as BrainTileVariableDef).varType === CoreTypeIds.Number
      ) as BrainTileVariableDef;
    assert.ok(numVarDef, "Need a Number variable tile");

    const gtOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.GreaterThan)) as BrainTileOperatorDef;
    assert.ok(gtOpDef, "Need the > operator tile");

    // The tiles the real UI flow passes
    const tiles = List.from<IBrainTileDef>([numVarDef, gtOpDef, numVarDef]);

    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Multiply)),
      "multiply should be suggested after [numVar] [>] [numVar]"
    );
    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Add)),
      "add should be suggested after [numVar] [>] [numVar]"
    );
  });
});

// ---- WHEN-result consumption ----

describe("WHEN-result consumption", () => {
  // A type-specific consumer that requires a Buffer WHEN result, usable on either
  // side and inline (mirroring the inline gamepad decoder sensor).
  let bufferConsumerDef: BrainTileSensorDef;
  // A type-specific consumer that requires a Number WHEN result.
  let numberConsumerDef: BrainTileActuatorDef;
  // A non-consumer inline sensor: declares no WHEN-result consumption, so it is
  // never gated (mirroring the undeclared `display text` actuator).
  let plainSensorDef: BrainTileSensorDef;
  // WHEN-side producers whose values type the rule's WHEN result.
  let bufferProducerDef: BrainTileSensorDef;
  let booleanProducerDef: BrainTileSensorDef;
  let numberProducerDef: BrainTileSensorDef;

  before(() => {
    const emptyCall = mkCallDef(bag());
    const noop = { exec: () => VOID_VALUE };

    const bufFn = services.runtime.functions.register(4201, "test-when-buffer-consumer", false, noop, emptyCall);
    bufferConsumerDef = new BrainTileSensorDef(
      "test-when-buffer-consumer",
      mkActionDescriptor("sensor", bufFn, CoreTypeIds.Buffer),
      {
        metadata: { label: "decoded value" },
        consumesWhenResult: CoreTypeIds.Buffer,
      }
    );
    services.edit.tiles.registerTileDef(bufferConsumerDef);

    const numFn = services.runtime.functions.register(4202, "test-when-number-consumer", false, noop, emptyCall);
    numberConsumerDef = new BrainTileActuatorDef("test-when-number-consumer", mkActionDescriptor("actuator", numFn), {
      metadata: { label: "show number" },
      placement: TilePlacement.DoSide,
      consumesWhenResult: CoreTypeIds.Number,
    });
    services.edit.tiles.registerTileDef(numberConsumerDef);

    const plainFn = services.runtime.functions.register(4206, "test-when-plain-sensor", false, noop, emptyCall);
    plainSensorDef = new BrainTileSensorDef(
      "test-when-plain-sensor",
      mkActionDescriptor("sensor", plainFn, CoreTypeIds.Number),
      { metadata: { label: "plain value" } }
    );
    services.edit.tiles.registerTileDef(plainSensorDef);

    const bufSrcFn = services.runtime.functions.register(4203, "test-when-buffer-producer", false, noop, emptyCall);
    bufferProducerDef = new BrainTileSensorDef(
      "test-when-buffer-producer",
      mkActionDescriptor("sensor", bufSrcFn, CoreTypeIds.Buffer),
      { metadata: { label: "receive buffer" }, headOnly: true }
    );
    services.edit.tiles.registerTileDef(bufferProducerDef);

    const boolSrcFn = services.runtime.functions.register(4204, "test-when-boolean-producer", false, noop, emptyCall);
    booleanProducerDef = new BrainTileSensorDef(
      "test-when-boolean-producer",
      mkActionDescriptor("sensor", boolSrcFn, CoreTypeIds.Boolean),
      { metadata: { label: "is pressed" }, headOnly: true }
    );
    services.edit.tiles.registerTileDef(booleanProducerDef);

    const numSrcFn = services.runtime.functions.register(4205, "test-when-number-producer", false, noop, emptyCall);
    numberProducerDef = new BrainTileSensorDef(
      "test-when-number-producer",
      mkActionDescriptor("sensor", numSrcFn, CoreTypeIds.Number),
      { metadata: { label: "read number" }, headOnly: true }
    );
    services.edit.tiles.registerTileDef(numberProducerDef);
  });

  function offered(result: TileSuggestionResult, tileId: string): boolean {
    return (
      listFind(result.exact, (s) => s.tileDef.tileId === tileId) !== undefined ||
      listFind(result.withConversion, (s) => s.tileDef.tileId === tileId) !== undefined
    );
  }

  function firstRule(): BrainRuleDef {
    const brainDef = new BrainDef(services);
    const pageResult = brainDef.appendNewPage();
    assert.ok(pageResult.success);
    return pageResult.value!.page.children().get(0)! as BrainRuleDef;
  }

  // -- A required consumer is offered only where a compatible WHEN result is available --

  test("a Buffer consumer is not offered on the WHEN side of an empty root rule", () => {
    const rule = firstRule();
    const result = suggestTiles({ ruleSide: RuleSide.When, ruleDef: rule }, catalogList(), services);
    assert.ok(!offered(result, bufferConsumerDef.tileId), "no ancestor WHEN result -> not a valid suggestion");
  });

  test("a Buffer consumer is not offered on the DO side of an empty root rule", () => {
    const rule = firstRule();
    const result = suggestTiles({ ruleSide: RuleSide.Do, ruleDef: rule }, catalogList(), services);
    assert.ok(!offered(result, bufferConsumerDef.tileId), "no WHEN result in scope -> not a valid suggestion");
  });

  test("a Buffer consumer is not offered on the WHEN side even when the rule's own WHEN produces a Buffer", () => {
    const rule = firstRule();
    __test__appendTile(rule.when(), bufferProducerDef);
    const result = suggestTiles({ ruleSide: RuleSide.When, ruleDef: rule }, catalogList(), services);
    assert.ok(
      !offered(result, bufferConsumerDef.tileId),
      "the rule's own WHEN result is not captured while its WHEN is edited"
    );
  });

  test("a Buffer consumer is offered on the DO side of a rule whose WHEN produces a Buffer", () => {
    const rule = firstRule();
    __test__appendTile(rule.when(), bufferProducerDef);
    const result = suggestTiles({ ruleSide: RuleSide.Do, ruleDef: rule }, catalogList(), services);
    assert.ok(offered(result, bufferConsumerDef.tileId), "the DO side reads the rule's own Buffer WHEN result");
  });

  test("a Buffer consumer is offered on a child rule's WHEN side when the ancestor produces a Buffer", () => {
    const parent = firstRule();
    __test__appendTile(parent.when(), bufferProducerDef);
    const child = parent.appendNewRule();
    const result = suggestTiles({ ruleSide: RuleSide.When, ruleDef: child }, catalogList(), services);
    assert.ok(offered(result, bufferConsumerDef.tileId), "the child WHEN side reads the ancestor's Buffer result");
  });

  test("a Buffer consumer is offered on the DO side of an empty-WHEN child that falls through to a Buffer ancestor", () => {
    const parent = firstRule();
    __test__appendTile(parent.when(), bufferProducerDef);
    const child = parent.appendNewRule();
    const result = suggestTiles({ ruleSide: RuleSide.Do, ruleDef: child }, catalogList(), services);
    assert.ok(
      offered(result, bufferConsumerDef.tileId),
      "empty-WHEN child DO side falls through to the ancestor Buffer"
    );
  });

  test("a Number consumer is offered on the DO side under a Number WHEN", () => {
    const rule = firstRule();
    __test__appendTile(rule.when(), numberProducerDef);
    const result = suggestTiles({ ruleSide: RuleSide.Do, ruleDef: rule }, catalogList(), services);
    assert.ok(offered(result, numberConsumerDef.tileId));
  });

  test("a Number consumer is not offered on the DO side under a Buffer WHEN", () => {
    const rule = firstRule();
    __test__appendTile(rule.when(), bufferProducerDef);
    const result = suggestTiles({ ruleSide: RuleSide.Do, ruleDef: rule }, catalogList(), services);
    assert.ok(!offered(result, numberConsumerDef.tileId), "Buffer does not convert to Number");
  });

  test("a Number consumer is offered on the DO side under a convertible (Boolean) WHEN", () => {
    const rule = firstRule();
    __test__appendTile(rule.when(), booleanProducerDef);
    const result = suggestTiles({ ruleSide: RuleSide.Do, ruleDef: rule }, catalogList(), services);
    assert.ok(offered(result, numberConsumerDef.tileId), "Boolean converts to Number, so the consumer is valid");
  });

  test("a non-consumer tile is offered on both sides of an empty root rule", () => {
    const rule = firstRule();
    const doResult = suggestTiles({ ruleSide: RuleSide.Do, ruleDef: rule }, catalogList(), services);
    const whenResult = suggestTiles({ ruleSide: RuleSide.When, ruleDef: rule }, catalogList(), services);
    assert.ok(offered(doResult, plainSensorDef.tileId), "a tile declaring no WHEN consumption is never gated (DO)");
    assert.ok(offered(whenResult, plainSensorDef.tileId), "a tile declaring no WHEN consumption is never gated (WHEN)");
  });

  test("supplying a rule leaves non-consumer suggestions unchanged", () => {
    const rule = firstRule();
    const withRule = suggestTiles({ ruleSide: RuleSide.Do, ruleDef: rule }, catalogList(), services);
    const withoutRule = suggestTiles({ ruleSide: RuleSide.Do }, catalogList(), services);
    assert.ok(offered(withRule, plainSensorDef.tileId));
    assert.equal(offered(withRule, plainSensorDef.tileId), offered(withoutRule, plainSensorDef.tileId));
    // The required consumer is absent either way: no WHEN result is available on an empty DO side.
    assert.ok(!offered(withRule, bufferConsumerDef.tileId));
    assert.ok(!offered(withoutRule, bufferConsumerDef.tileId));
  });

  // -- getRuleWhenResultType (`compiler/when-result.ts`, ancestor fall-through) --

  test("getRuleWhenResultType types a value-bearing WHEN sensor", () => {
    const rule = firstRule();
    __test__appendTile(rule.when(), bufferProducerDef);
    assert.equal(getRuleWhenResultType(rule, services.shared.conversions, services.runtime.types), CoreTypeIds.Buffer);
  });

  test("getRuleWhenResultType types a boolean WHEN as Boolean", () => {
    const rule = firstRule();
    __test__appendTile(rule.when(), booleanProducerDef);
    assert.equal(getRuleWhenResultType(rule, services.shared.conversions, services.runtime.types), CoreTypeIds.Boolean);
  });

  test("getRuleWhenResultType returns undefined for a lone empty WHEN", () => {
    const rule = firstRule();
    assert.equal(rule.when().tiles().size(), 0);
    assert.equal(getRuleWhenResultType(rule, services.shared.conversions, services.runtime.types), undefined);
  });

  test("getRuleWhenResultType falls through an empty child WHEN to the ancestor's result type", () => {
    const parent = firstRule();
    __test__appendTile(parent.when(), bufferProducerDef);
    const child = parent.appendNewRule();
    assert.equal(child.when().tiles().size(), 0, "child WHEN is empty");
    assert.equal(
      getRuleWhenResultType(child, services.shared.conversions, services.runtime.types),
      CoreTypeIds.Buffer,
      "child sees the parent's WHEN-result type"
    );
  });

  test("getRuleWhenResultType types an empty WHEN under a trigger mode as its Boolean arming read", () => {
    const parent = firstRule();
    __test__appendTile(parent.when(), bufferProducerDef);
    parent.appendNewRule();
    const child = parent.appendNewRule();
    child.setTrigger(RuleTriggerMode.Then);
    assert.equal(child.when().tiles().size(), 0, "child WHEN is empty");
    assert.equal(
      getRuleWhenResultType(child, services.shared.conversions, services.runtime.types),
      CoreTypeIds.Boolean,
      "the mode's arming read is the rule's own captured WHEN result"
    );
  });
});

// ---- Trigger modes available at a position ----

describe("availableTriggerModes", () => {
  function pageWithRules(count: number): BrainRuleDef[] {
    const brainDef = new BrainDef(services);
    const pageResult = brainDef.appendNewPage();
    assert.ok(pageResult.success);
    const page = pageResult.value!.page;
    while (page.children().size() < count) page.appendNewRule();
    const rules: BrainRuleDef[] = [];
    for (let i = 0; i < count; i++) rules.push(page.children().get(i)! as BrainRuleDef);
    return rules;
  }

  test("the first rule at a level takes the when mode alone", () => {
    const [first] = pageWithRules(2);
    assert.deepEqual(availableTriggerModes(first).toArray(), [RuleTriggerMode.When]);
  });

  test("a rule with a preceding sibling takes all three modes", () => {
    const [, second] = pageWithRules(2);
    assert.deepEqual(availableTriggerModes(second).toArray(), [
      RuleTriggerMode.When,
      RuleTriggerMode.Otherwise,
      RuleTriggerMode.Then,
    ]);
  });

  test("the first child rule at its own level takes the when mode alone", () => {
    const [root] = pageWithRules(2);
    const firstChild = root.appendNewRule();
    const secondChild = root.appendNewRule();
    assert.deepEqual(availableTriggerModes(firstChild).toArray(), [RuleTriggerMode.When]);
    assert.equal(availableTriggerModes(secondChild).size(), 3);
  });

  test("no rule takes the when mode alone", () => {
    assert.deepEqual(availableTriggerModes(undefined).toArray(), [RuleTriggerMode.When]);
  });
});

// ---- An operand position offers what its operator takes ----

describe("An operand position offers what its operator takes", () => {
  let ptStructTypeId: string;
  let ptAccNum: BrainTileAccessorDef;
  let ptNumVar: BrainTileVariableDef;
  let ptStrVar: BrainTileVariableDef;
  let ptStructVar: BrainTileVariableDef;
  let ptNumLit: BrainTileLiteralDef;
  let ptNumSensor: BrainTileSensorDef;
  let ptNilLit: IBrainTileDef;

  before(() => {
    ptStructTypeId = services.runtime.types.addStructType("PtReading", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "level", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    ptAccNum = new BrainTileAccessorDef(ptStructTypeId, "level", CoreTypeIds.Number, { metadata: { label: "level" } });
    ptNumVar = new BrainTileVariableDef("pt.numVar", "pt_num", CoreTypeIds.Number, "pt-var-num");
    ptStrVar = new BrainTileVariableDef("pt.strVar", "pt_str", CoreTypeIds.String, "pt-var-str");
    ptStructVar = new BrainTileVariableDef("pt.structVar", "pt_reading", ptStructTypeId, "pt-var-struct");
    ptNumLit = new BrainTileLiteralDef(CoreTypeIds.Number, 7, { metadata: { label: "7" } }, services);
    const ptNumReadFn = services.runtime.functions.register(
      4210,
      "pt-num-read",
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(bag())
    );
    ptNumSensor = new BrainTileSensorDef("pt-num-read", mkActionDescriptor("sensor", ptNumReadFn, CoreTypeIds.Number), {
      metadata: { label: "pt num reading" },
    });
    for (const def of [ptAccNum, ptNumVar, ptStrVar, ptStructVar, ptNumLit, ptNumSensor]) {
      services.edit.tiles.registerTileDef(def);
    }
    ptNilLit = services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Nil)!;
  });

  function offeredAnywhere(result: TileSuggestionResult, tileId: string): boolean {
    return (
      listFind(result.exact, (s) => s.tileDef.tileId === tileId) !== undefined ||
      listFind(result.withConversion, (s) => s.tileDef.tileId === tileId) !== undefined
    );
  }

  test("Replacing a binary operand offers only operator-compatible types", () => {
    const addOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([ptNumLit, addOpDef, ptNumLit]);
    assert.equal(firstExprOf(tiles, services.shared.conversions, services.runtime.types).kind, "binaryOp");

    const result = suggestTiles(replacing(RuleSide.Do, tiles, 2), catalogList(), services);

    assert.ok(offeredAnywhere(result, ptNumLit.tileId), "a Number literal fits add's Number overload");
    assert.ok(
      offeredAnywhere(result, ptStructVar.tileId),
      "a struct with a Number field fits via an accessor refinement"
    );
    assert.ok(!offeredAnywhere(result, ptNilLit.tileId), "nil fits no add overload and has no conversion");
    assert.ok(
      offeredAnywhere(result, mkOperatorTileId(CoreOpId.Negate)),
      "negate produces a Number, which add accepts"
    );
    assert.ok(
      !offeredAnywhere(result, mkOperatorTileId(CoreOpId.Not)),
      "not produces a Boolean, which no add overload accepts directly"
    );
  });

  test("Replacing a unary operand offers direct and convertible types", () => {
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const boolLitDef = services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Boolean)!;
    const tiles = List.from<IBrainTileDef>([notOpDef, boolLitDef]);
    assert.equal(firstExprOf(tiles, services.shared.conversions, services.runtime.types).kind, "unaryOp");

    const result = suggestTiles(replacing(RuleSide.When, tiles, 1), catalogList(), services);

    assert.ok(offeredAnywhere(result, boolLitDef.tileId), "a Boolean literal is a direct operand for not");
    assert.ok(!offeredAnywhere(result, ptNilLit.tileId), "nil is not offered as the operand of a prefix operator");
    assert.ok(
      offeredAnywhere(result, ptNumVar.tileId),
      "a Number variable is offered: the compiler converts unary operands (Number -> Boolean)"
    );
    assert.ok(
      offeredAnywhere(result, ptStrVar.tileId),
      "a String variable is offered: the compiler converts unary operands (String -> Boolean)"
    );
  });
});

// ---- Sensor and operator parity in value positions ----

describe("Sensor and operator parity in value positions", () => {
  /** Head-only Number sensor with no arguments. */
  let vpNumSensor: BrainTileSensorDef;
  /** Head-only Boolean sensor whose only argument is an optional modifier. */
  let vpOptSensor: BrainTileSensorDef;
  let vpOptMod: BrainTileModifierDef;
  /** Head-only Boolean sensor with a required anonymous Number slot. */
  let vpReqSensor: BrainTileSensorDef;
  /** Actuator with a required anonymous Number slot and an optional named param. */
  let vpDrive: BrainTileActuatorDef;
  let vpPower: BrainTileParameterDef;
  let vpNumVar: BrainTileVariableDef;
  let vpNumLit: BrainTileLiteralDef;

  before(() => {
    vpNumLit = new BrainTileLiteralDef(CoreTypeIds.Number, 5, { metadata: { label: "5" } }, services);
    vpNumVar = new BrainTileVariableDef("vp.numVar", "vp_num", CoreTypeIds.Number, "vp-var-num");

    const numFn = services.runtime.functions.register(
      4321,
      "vp-num-sense",
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(bag())
    );
    vpNumSensor = new BrainTileSensorDef("vp-num-sense", mkActionDescriptor("sensor", numFn, CoreTypeIds.Number), {
      headOnly: true,
      metadata: { label: "vp num" },
    });

    vpOptMod = new BrainTileModifierDef("vp.optMod", { metadata: { label: "opt" } });
    const optFn = services.runtime.functions.register(
      4322,
      "vp-opt-sense",
      false,
      { exec: () => TRUE_VALUE },
      mkCallDef(bag(optional(mod("vp.optMod"))))
    );
    vpOptSensor = new BrainTileSensorDef("vp-opt-sense", mkActionDescriptor("sensor", optFn, CoreTypeIds.Boolean), {
      headOnly: true,
      metadata: { label: "vp opt" },
    });

    const vpReqParam = new BrainTileParameterDef("vp.reqNum", CoreTypeIds.Number, { metadata: { label: "req num" } });
    const reqFn = services.runtime.functions.register(
      4323,
      "vp-req-sense",
      false,
      { exec: () => TRUE_VALUE },
      mkCallDef(seq(param("vp.reqNum", { name: "reqNum", required: true, anonymous: true })))
    );
    vpReqSensor = new BrainTileSensorDef("vp-req-sense", mkActionDescriptor("sensor", reqFn, CoreTypeIds.Boolean), {
      metadata: { label: "vp req" },
      headOnly: true,
    });

    vpPower = new BrainTileParameterDef("vp.power", CoreTypeIds.Number, { metadata: { label: "power" } });
    const vpSpeed = new BrainTileParameterDef("vp.speed", CoreTypeIds.Number, { metadata: { label: "speed" } });
    const driveFn = services.runtime.functions.register(
      4324,
      "vp-drive",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(
        seq(param("vp.speed", { name: "speed", required: true, anonymous: true }), bag(optional(param("vp.power"))))
      )
    );
    vpDrive = new BrainTileActuatorDef("vp-drive", mkActionDescriptor("actuator", driveFn), {
      metadata: { label: "vp drive" },
    });

    for (const def of [
      vpNumLit,
      vpNumVar,
      vpNumSensor,
      vpOptMod,
      vpOptSensor,
      vpReqParam,
      vpReqSensor,
      vpPower,
      vpSpeed,
      vpDrive,
    ]) {
      services.edit.tiles.registerTileDef(def);
    }
  });

  function offeredAnywhere(result: TileSuggestionResult, tileId: string): boolean {
    return (
      listFind(result.exact, (s) => s.tileDef.tileId === tileId) !== undefined ||
      listFind(result.withConversion, (s) => s.tileDef.tileId === tileId) !== undefined
    );
  }

  test("Head-only sensor offered when replacing a prefix-op operand at the head", () => {
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([notOpDef, vpOptSensor]);
    assert.equal(firstExprOf(tiles, services.shared.conversions, services.runtime.types).kind, "unaryOp");

    const result = suggestTiles(replacing(RuleSide.When, tiles, 1), catalogList(), services);

    assert.ok(
      offeredAnywhere(result, vpOptSensor.tileId),
      "a head-only Boolean sensor is a valid prefix-op operand at the head"
    );
    assert.ok(
      offeredAnywhere(result, vpNumSensor.tileId),
      "a Number sensor is offered: the compiler converts unary operands (Number -> Boolean)"
    );
  });

  test("Head-only sensor NOT offered in value positions off the head", () => {
    const assignOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign)) as BrainTileOperatorDef;
    const assignTiles = List.from<IBrainTileDef>([vpNumVar, assignOpDef, vpNumLit]);
    assert.equal(firstExprOf(assignTiles, services.shared.conversions, services.runtime.types).kind, "assignment");

    const assignResult = suggestTiles(replacing(RuleSide.Do, assignTiles, 2), catalogList(), services);
    assert.ok(
      !offeredAnywhere(assignResult, vpNumSensor.tileId),
      "an assignment value position does not offer head-only sensors"
    );

    const slotTiles = List.from<IBrainTileDef>([vpDrive, vpNumLit]);
    assert.equal(firstExprOf(slotTiles, services.shared.conversions, services.runtime.types).kind, "actuator");

    const slotResult = suggestTiles(replacing(RuleSide.Do, slotTiles, 1), catalogList(), services);
    assert.ok(
      !offeredAnywhere(slotResult, vpNumSensor.tileId),
      "an action call anonymous slot does not offer head-only sensors"
    );
  });

  test("Infix operators offered after a prefix-op expr with only optional slots unfilled", () => {
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([notOpDef, vpOptSensor]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "unaryOp");

    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    assert.ok(
      offeredAnywhere(result, mkOperatorTileId(CoreOpId.And)),
      "the expression is complete: unfilled optional slots do not block continuation"
    );
    assert.ok(!offeredAnywhere(result, mkOperatorTileId(CoreOpId.Add)), "no Boolean overload for [+]");
    assert.ok(offeredAnywhere(result, vpOptMod.tileId), "the optional modifier is still offered alongside");
  });

  test("No infix operators while the operand has a required slot unfilled", () => {
    const notOpDef = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not)) as BrainTileOperatorDef;
    const tiles = List.from<IBrainTileDef>([notOpDef, vpReqSensor]);
    const expr = firstExprOf(tiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "unaryOp");

    const result = suggestTiles({ ruleSide: RuleSide.When, tilesBefore: tiles }, catalogList(), services);

    const hasInfix =
      listFind(
        result.exact,
        (s) => s.tileDef.kind === "operator" && (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix"
      ) !== undefined;
    assert.ok(!hasInfix, "the required anonymous slot must be filled before the expression can continue");
  });

  test("Named-arg replacement offers infix operators after a complete trailing value", () => {
    const tiles = List.from<IBrainTileDef>([vpDrive, vpNumLit, vpPower, vpNumLit]);
    assert.equal(firstExprOf(tiles, services.shared.conversions, services.runtime.types).kind, "actuator");

    const result = suggestTiles(replacing(RuleSide.Do, tiles, 2), catalogList(), services);

    assert.ok(offeredAnywhere(result, mkOperatorTileId(CoreOpId.Add)), "[+] extends the anonymous value [5]");
    assert.ok(!offeredAnywhere(result, mkOperatorTileId(CoreOpId.And)), "no Number overload for [and]");
  });
});

describe("Side surroundings", () => {
  const HIER_CAP_BIT = 11;

  /** A no-arg Number sensor that provides `output` and the probe capability bit. */
  function mkProviderSensor(fnId: number, id: string, output: BrainTileOutputDef): BrainTileSensorDef {
    const fnEntry = services.runtime.functions.register(fnId, id, false, { exec: () => NIL_VALUE }, mkCallDef(bag()));
    return new BrainTileSensorDef(id, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Number), {
      metadata: { label: id },
      capabilities: new BitSet().set(HIER_CAP_BIT),
      providedOutputs: List.from([output.outputKey]),
    });
  }

  test("a DO side's surroundings hold its own WHEN side, both sides' hold the ancestor's, and a WHEN side's hold nothing of its own rule", () => {
    const out = new BrainTileOutputDef(CoreTypeIds.Number, "hierSignal", { metadata: { label: "hier signal" } });
    const provider = mkProviderSensor(4361, "test-hier-provider", out);

    const brain = BrainDef.emptyBrainDef(services, "hier-walk");
    const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
    __test__appendTile(rule.when(), provider);
    const child = rule.appendNewRule();

    assert.ok(ruleSideSurroundings(rule, RuleSide.Do).outputKeys.has(out.outputKey), "own WHEN side, seen from DO");
    assert.ok(!ruleSideSurroundings(rule, RuleSide.When).outputKeys.has(out.outputKey), "not its own WHEN side");
    for (const side of [RuleSide.When, RuleSide.Do]) {
      const surroundings = ruleSideSurroundings(child, side);
      assert.ok(surroundings.outputKeys.has(out.outputKey), "an ancestor's WHEN side provides the key");
      assert.equal(surroundings.capabilities.get(HIER_CAP_BIT), 1, "ancestor capability is visible");
    }

    const otherBrain = BrainDef.emptyBrainDef(services, "hier-empty");
    const otherRule = otherBrain.pages().get(0).children().get(0) as BrainRuleDef;
    const unrelated = ruleSideSurroundings(otherRule, RuleSide.Do);
    assert.ok(!unrelated.outputKeys.has(out.outputKey), "an unrelated rule sees no key");
    assert.equal(unrelated.capabilities.get(HIER_CAP_BIT), 0, "an unrelated rule sees no capability");
  });

  test("the surroundings are read live: replacing the providing tile drops its keys", () => {
    const out = new BrainTileOutputDef(CoreTypeIds.Number, "hierSwap", { metadata: { label: "hier swap" } });
    const provider = mkProviderSensor(4362, "test-hier-swap-provider", out);

    const brain = BrainDef.emptyBrainDef(services, "hier-swap");
    const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
    __test__appendTile(rule.when(), provider);
    const seen = ruleSideSurroundings(rule, RuleSide.Do);
    assert.ok(seen.outputKeys.has(out.outputKey), "the provider's key is seen");
    assert.equal(seen.capabilities.get(HIER_CAP_BIT), 1, "the provider's capability is seen");

    // Replace (not remove/append) the WHEN tile: a fresh reading reflects it.
    const replacement = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, services);
    brain.catalog().registerTileDef(replacement);
    rule.when().replaceTileAtIndex(0, replacement);
    const after = ruleSideSurroundings(rule, RuleSide.Do);
    assert.ok(!after.outputKeys.has(out.outputKey), "the key disappears with its provider");
    assert.equal(after.capabilities.get(HIER_CAP_BIT), 0, "the capability disappears with its provider");
  });
});

// ---- Multi-anonymous-slot action calls ----

describe("Multi-anonymous-slot action calls", () => {
  /** Actuator with two anonymous Number slots (both slots share the anon Number arg tile). */
  let steerDef: BrainTileActuatorDef;
  /** Inline no-arg value sensor returning a struct with a Number field. */
  let axisSensorDef: BrainTileSensorDef;
  /** Accessor for the struct's Number field. */
  let accAxisDef: BrainTileAccessorDef;
  /** Registered Number variable, the probe for second-slot value offers. */
  let axisVarDef: BrainTileVariableDef;

  before(() => {
    const steerFn = services.runtime.functions.register(
      4370,
      "test-steer",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(
        bag(
          param(CoreParameterId.AnonymousNumber, { name: "x", required: true, anonymous: true }),
          param(CoreParameterId.AnonymousNumber, { name: "y", required: true, anonymous: true })
        )
      )
    );
    steerDef = new BrainTileActuatorDef("test-steer", mkActionDescriptor("actuator", steerFn), {
      metadata: { label: "steer" },
    });
    services.edit.tiles.registerTileDef(steerDef);

    const axisStructTypeId = services.runtime.types.addStructType("AxisReading", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "n", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    accAxisDef = new BrainTileAccessorDef(axisStructTypeId, "n", CoreTypeIds.Number, { metadata: { label: "n" } });
    services.edit.tiles.registerTileDef(accAxisDef);

    const axisFn = services.runtime.functions.register(
      4371,
      "test-axis-reading",
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(bag())
    );
    axisSensorDef = new BrainTileSensorDef(
      "test-axis-reading",
      mkActionDescriptor("sensor", axisFn, axisStructTypeId),
      {
        metadata: { label: "axis reading" },
      }
    );
    services.edit.tiles.registerTileDef(axisSensorDef);

    axisVarDef = new BrainTileVariableDef("test.axisVar", "axis", CoreTypeIds.Number, "var-axis-1");
    services.edit.tiles.registerTileDef(axisVarDef);
  });

  /** True when the tile is offered as an exact or a conversion match. */
  function offered(result: TileSuggestionResult, tileId: string): boolean {
    return (
      resultContains(result, tileId) ||
      listFind(result.withConversion, (s) => s.tileDef.tileId === tileId) !== undefined
    );
  }

  test("literal in the first of two anonymous slots -> second-slot value tiles AND infix operators", () => {
    const numLit = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, services);
    const sideTiles = List.from<IBrainTileDef>([steerDef, numLit]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "actuator");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(offered(result, axisVarDef.tileId), "a Number variable should be offered for the second slot");
    assert.ok(
      offered(result, axisSensorDef.tileId),
      "the struct inline sensor should be offered for the second slot (conversion via its Number field)"
    );
    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Add)),
      "infix operators should extend the first slot's value"
    );
  });

  test("accessor-refined sensor value in the first slot -> second-slot value tiles AND infix operators", () => {
    const sideTiles = List.from<IBrainTileDef>([steerDef, axisSensorDef, accAxisDef]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "actuator");
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);

    assert.ok(offered(result, axisVarDef.tileId), "a Number variable should be offered for the second slot");
    assert.ok(
      offered(result, axisSensorDef.tileId),
      "the struct inline sensor should be offered for the second slot (conversion via its Number field)"
    );
    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Add)),
      "infix operators should extend the first slot's value"
    );
  });

  test("both anonymous slots filled -> only infix continuation, no value tiles", () => {
    const numLit7 = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, services);
    const numLit9 = new BrainTileLiteralDef(CoreTypeIds.Number, 9, {}, services);
    const sideTiles = List.from<IBrainTileDef>([steerDef, numLit7, numLit9]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "actuator");
    assert.equal((expr as ActuatorExpr).anons.size(), 2, "the parser fills both anonymous slots");

    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);
    assert.ok(!offered(result, axisVarDef.tileId), "no value tile once every slot is filled");
    assert.ok(
      resultContains(result, mkOperatorTileId(CoreOpId.Add)),
      "infix operators still extend the trailing value"
    );
  });
});

/**
 * A bare value stands in an anonymous argument of an inner choice whose
 * outermost choice holds a further anonymous argument: the call spec is
 * `choice(bag(optional(choice(anon(NestedAlpha), anon(NestedBeta))),
 * optional(anon(number))))`. An empty open group after the call's tile has no
 * type, so the parser places it in the first anonymous argument, the inner
 * choice's `NestedAlpha`; inside the group the picker offers the value tiles of
 * the types the outermost choice's anonymous arguments take, as the parser
 * places a value of any of them in the argument of its type and type checking
 * accepts it there.
 */
describe("A bare value in a nested choice", () => {
  let actDef: BrainTileActuatorDef;
  let numberVarDef: BrainTileVariableDef;
  let alphaVarDef: BrainTileVariableDef;

  before(() => {
    const alpha = services.runtime.types.addStructType("NestedAlpha", { atomId: mkTestAtomId(), fields: List.empty() });
    const beta = services.runtime.types.addStructType("NestedBeta", { atomId: mkTestAtomId(), fields: List.empty() });
    services.edit.tiles.registerTileDef(new BrainTileParameterDef("anon.NestedAlpha", alpha, { hidden: true }));
    services.edit.tiles.registerTileDef(new BrainTileParameterDef("anon.NestedBeta", beta, { hidden: true }));
    const fn = services.runtime.functions.register(
      4380,
      "test-nested-choice",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(
        choice(
          bag(
            optional(
              choice(param("anon.NestedAlpha", { anonymous: true }), param("anon.NestedBeta", { anonymous: true }))
            ),
            optional(param(CoreParameterId.AnonymousNumber, { anonymous: true }))
          )
        )
      )
    );
    actDef = new BrainTileActuatorDef("test-nested-choice", mkActionDescriptor("actuator", fn));
    services.edit.tiles.registerTileDef(actDef);
    numberVarDef = new BrainTileVariableDef("test.nestedNumber", "nestedNumber", CoreTypeIds.Number, "var-nested-1");
    services.edit.tiles.registerTileDef(numberVarDef);
    alphaVarDef = new BrainTileVariableDef("test.nestedAlpha", "nestedAlpha", alpha, "var-nested-2");
    services.edit.tiles.registerTileDef(alphaVarDef);
  });

  test("inside an open group, the value tiles of every type of the outermost choice are offered", () => {
    const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const sideTiles = List.from<IBrainTileDef>([actDef, openParen]);
    const expr = firstExprOf(sideTiles, services.shared.conversions, services.runtime.types);
    assert.equal(expr.kind, "actuator");
    const anons = (expr as ActuatorExpr).anons;
    assert.equal(anons.size(), 1, "the group is the call's one bare value");
    const slot = actDef.action.callDef.argSlots.get(anons.get(0).slotId);
    assert.ok(slot !== undefined && isDeclaredArgSlot(slot));
    assert.equal(slot.argSpec.tileId, mkParameterTileId("anon.NestedAlpha"), "the group has no type: first argument");

    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);
    assert.ok(resultContains(result, alphaVarDef.tileId), "a value of the inner choice's type");
    assert.ok(resultContains(result, numberVarDef.tileId), "a value of the outer choice's number argument");
  });
});

describe("Preceding-sibling consumption", () => {
  // An inline boolean sensor that reads the rule above it, mirroring the
  // `otherwise` tile.
  let siblingReaderDef: BrainTileSensorDef;

  before(() => {
    const fnEntry = services.runtime.functions.register(
      4207,
      "test-preceding-sibling-reader",
      false,
      { exec: () => TRUE_VALUE },
      mkCallDef(bag())
    );
    siblingReaderDef = new BrainTileSensorDef(
      "test-preceding-sibling-reader",
      mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean),
      {
        metadata: { label: "sibling reader" },
        capabilities: new BitSet().set(CoreCapabilityBits.RequiresPrecedingSiblingRule),
      }
    );
    services.edit.tiles.registerTileDef(siblingReaderDef);
  });

  function offered(result: TileSuggestionResult, tileId: string): boolean {
    return (
      listFind(result.exact, (s) => s.tileDef.tileId === tileId) !== undefined ||
      listFind(result.withConversion, (s) => s.tileDef.tileId === tileId) !== undefined
    );
  }

  /** A page holding `count` root rules, returned in document order. */
  function rootRules(count: number): BrainRuleDef[] {
    const brainDef = new BrainDef(services);
    const pageResult = brainDef.appendNewPage();
    assert.ok(pageResult.success);
    const page = pageResult.value!.page;
    while (page.children().size() < count) {
      page.appendNewRule();
    }
    const rules: BrainRuleDef[] = [];
    for (let i = 0; i < count; i++) {
      rules.push(page.children().get(i)! as BrainRuleDef);
    }
    return rules;
  }

  test("is not offered in the first root rule, which has no rule above it", () => {
    const [first] = rootRules(2);
    const result = suggestTiles({ ruleSide: RuleSide.When, ruleDef: first }, catalogList(), services);
    assert.ok(!offered(result, siblingReaderDef.tileId));
  });

  test("is offered in the second root rule, which has one", () => {
    const [, second] = rootRules(2);
    const result = suggestTiles({ ruleSide: RuleSide.When, ruleDef: second }, catalogList(), services);
    assert.ok(offered(result, siblingReaderDef.tileId));
  });

  test("is not offered in a first child rule and is offered in the second", () => {
    const [parent] = rootRules(1);
    const firstChild = parent.appendNewRule();
    const secondChild = parent.appendNewRule();
    const firstResult = suggestTiles({ ruleSide: RuleSide.When, ruleDef: firstChild }, catalogList(), services);
    const secondResult = suggestTiles({ ruleSide: RuleSide.When, ruleDef: secondChild }, catalogList(), services);
    assert.ok(!offered(firstResult, siblingReaderDef.tileId), "a first child has no rule above it at its level");
    assert.ok(offered(secondResult, siblingReaderDef.tileId), "a second child reads the child above it");
  });

  test("is not offered when the insertion point names no rule", () => {
    const result = suggestTiles({ ruleSide: RuleSide.When }, catalogList(), services);
    assert.ok(!offered(result, siblingReaderDef.tileId));
  });

  test("is offered as a prefix operator's operand in the second root rule", () => {
    const [, second] = rootRules(2);
    __test__appendTile(second.when(), services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not))!);
    const result = suggestTiles(
      { ruleSide: RuleSide.When, ruleDef: second, tilesBefore: second.when().tiles() },
      catalogList(),
      services
    );
    assert.ok(offered(result, siblingReaderDef.tileId));
  });

  test("is not offered as a prefix operator's operand in the first root rule", () => {
    const [first] = rootRules(2);
    __test__appendTile(first.when(), services.edit.tiles.get(mkOperatorTileId(CoreOpId.Not))!);
    const result = suggestTiles(
      { ruleSide: RuleSide.When, ruleDef: first, tilesBefore: first.when().tiles() },
      catalogList(),
      services
    );
    assert.ok(!offered(result, siblingReaderDef.tileId));
  });

  /** A Boolean literal tile from the core catalog. */
  function booleanLiteral(): IBrainTileDef {
    return services.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Boolean)!;
  }

  /**
   * Fills `rule`'s WHEN with `[bool] [and] [bool]` and returns the insert-before
   * context for position 2: the truncated tile list the picker reads for an
   * insertion point is the conjunction's right-operand position.
   */
  function conjunctionRightOperandInsert(rule: BrainRuleDef): InsertionContext {
    const boolLit = booleanLiteral();
    __test__appendTile(rule.when(), boolLit);
    __test__appendTile(rule.when(), services.edit.tiles.get(mkOperatorTileId(CoreOpId.And))!);
    __test__appendTile(rule.when(), boolLit);
    const before = List.from(rule.when().tiles().toArray().slice(0, 2));
    return { ruleSide: RuleSide.When, ruleDef: rule, tilesBefore: before };
  }

  test("is offered at an insert point inside a WHEN conjunction in the second root rule", () => {
    const [, second] = rootRules(2);
    const result = suggestTiles(conjunctionRightOperandInsert(second), catalogList(), services);
    assert.ok(offered(result, siblingReaderDef.tileId));
  });

  test("is not offered at an insert point inside a WHEN conjunction in the first root rule", () => {
    const [first] = rootRules(2);
    const result = suggestTiles(conjunctionRightOperandInsert(first), catalogList(), services);
    assert.ok(!offered(result, siblingReaderDef.tileId));
  });

  /**
   * A head-only sensor with one required anonymous Boolean slot, so appending
   * after it lands in an anonymous argument position.
   */
  function anonBooleanSlotSensor(): BrainTileSensorDef {
    const registered = services.edit.tiles.get(mkSensorTileId("test-anon-bool-slot"));
    if (registered) return registered as BrainTileSensorDef;
    const fnEntry = services.runtime.functions.register(
      4208,
      "test-anon-bool-slot",
      false,
      { exec: () => TRUE_VALUE },
      mkCallDef(bag(param(CoreParameterId.AnonymousBoolean, { required: true, anonymous: true })))
    );
    const def = new BrainTileSensorDef(
      "test-anon-bool-slot",
      mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean),
      { metadata: { label: "holds" }, headOnly: true }
    );
    services.edit.tiles.registerTileDef(def);
    return def;
  }

  test("is offered in a WHEN-side anonymous Boolean slot in the second root rule", () => {
    const [, second] = rootRules(2);
    __test__appendTile(second.when(), anonBooleanSlotSensor());
    const result = suggestTiles(
      { ruleSide: RuleSide.When, ruleDef: second, tilesBefore: second.when().tiles() },
      catalogList(),
      services
    );
    assert.ok(offered(result, siblingReaderDef.tileId));
  });

  test("is not offered in a WHEN-side anonymous Boolean slot in the first root rule", () => {
    const [first] = rootRules(2);
    __test__appendTile(first.when(), anonBooleanSlotSensor());
    const result = suggestTiles(
      { ruleSide: RuleSide.When, ruleDef: first, tilesBefore: first.when().tiles() },
      catalogList(),
      services
    );
    assert.ok(!offered(result, siblingReaderDef.tileId));
  });
});

describe("Conversion depth in withConversion offerings", () => {
  /** Actuator with one required anonymous String slot, the position under test. */
  let stringSlotActuatorDef: BrainTileActuatorDef;
  /** Variable of a type reaching String only by chaining two registered conversions. */
  let chainedVarDef: BrainTileVariableDef;
  /** Variable of a type reaching String through one registered conversion. */
  let directVarDef: BrainTileVariableDef;

  before(() => {
    const fnEntry = services.runtime.functions.register(
      4401,
      "test-depth-say",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag(param(CoreParameterId.AnonymousString, { required: true, anonymous: true })))
    );
    stringSlotActuatorDef = new BrainTileActuatorDef("test-depth-say", mkActionDescriptor("actuator", fnEntry), {
      metadata: { label: "depth say" },
    });
    services.edit.tiles.registerTileDef(stringSlotActuatorDef);

    // Buffer reaches String only as Buffer -> Number -> String; Number reaches
    // it directly through core's own conversion.
    services.shared.conversions.register({
      id: 4402,
      fromType: CoreTypeIds.Buffer,
      toType: CoreTypeIds.Number,
      cost: 1,
      fn: { exec: () => NIL_VALUE },
    });
    chainedVarDef = new BrainTileVariableDef("test.depthBuf", "buf", CoreTypeIds.Buffer, "var-depth-buf");
    directVarDef = new BrainTileVariableDef("test.depthNum", "num", CoreTypeIds.Number, "var-depth-num");
    services.edit.tiles.registerTileDef(chainedVarDef);
    services.edit.tiles.registerTileDef(directVarDef);
  });

  /** Tile ids offered in the actuator's anonymous String slot, on either list. */
  function slotOffering(): string[] {
    const sideTiles = List.from<IBrainTileDef>([stringSlotActuatorDef]);
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((s) => s.tileDef.tileId);
  }

  test("a value reaching the expected type only by chaining two conversions is not offered", () => {
    assert.ok(
      services.shared.conversions.findBestPath(CoreTypeIds.Buffer, CoreTypeIds.String) !== undefined,
      "the chained path exists, so the offering is decided by depth alone"
    );

    assert.ok(!slotOffering().includes(chainedVarDef.tileId));
  });

  test("a value reaching the expected type through one conversion is offered", () => {
    assert.ok(slotOffering().includes(directVarDef.tileId));
  });
});

// ---- Offers and placeability agree ----

describe("a sensor standing as a binary operand keeps offering its own arguments", () => {
  let operandSensorDef: BrainTileSensorDef;
  let nearModDef: BrainTileModifierDef;
  let farModDef: BrainTileModifierDef;

  before(() => {
    nearModDef = new BrainTileModifierDef("test.operandNear", { metadata: { label: "nearby" } });
    farModDef = new BrainTileModifierDef("test.operandFar", { metadata: { label: "far away" } });
    services.edit.tiles.registerTileDef(nearModDef);
    services.edit.tiles.registerTileDef(farModDef);

    const callDef = mkCallDef(bag(optional(choice(mod("test.operandNear"), mod("test.operandFar")))));
    const entry = services.runtime.functions.register(
      4211,
      "test-operand-sensor",
      false,
      { exec: () => TRUE_VALUE },
      callDef
    );
    operandSensorDef = new BrainTileSensorDef(
      "test-operand-sensor",
      mkActionDescriptor("sensor", entry, CoreTypeIds.Boolean),
      { metadata: { label: "spot" } }
    );
    services.edit.tiles.registerTileDef(operandSensorDef);
  });

  /** Tile ids offered at the end of `[(] [spot] [)] [and] [spot]`, on either list. */
  function offeringAfterOperand(): string[] {
    const tiles = List.from<IBrainTileDef>([
      services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!,
      operandSensorDef,
      services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!,
      services.edit.tiles.get(mkOperatorTileId(CoreOpId.And))!,
      operandSensorDef,
    ]);
    const context = buildInsertionContext({
      side: RuleSide.When,
      existingTiles: tiles,
    });
    assert.equal(
      firstExprOf(tiles, services.shared.conversions, services.runtime.types).kind,
      "binaryOp",
      "the side parses to a binary op whose right operand is the sensor"
    );
    const result = suggestTiles(context, catalogList(), services);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((s) => s.tileDef.tileId);
  }

  test("the operand sensor's unfilled modifier slots are offered after it", () => {
    const offering = offeringAfterOperand();

    assert.ok(offering.includes(nearModDef.tileId));
    assert.ok(offering.includes(farModDef.tileId));
  });

  test("the infix operators that extend the whole expression are offered as well", () => {
    assert.ok(offeringAfterOperand().includes(mkOperatorTileId(CoreOpId.And)));
  });
});

describe("a struct value is offered into a field-typed slot only when an accessor reads that field", () => {
  let unreadStructTypeId: string;
  let unreadVarDef: BrainTileVariableDef;
  let readStructTypeId: string;
  let readVarDef: BrainTileVariableDef;
  let numberSlotActuatorDef: BrainTileActuatorDef;

  before(() => {
    const fields = List.from([{ name: "count", typeId: CoreTypeIds.Number, fieldIndex: 0 }]);
    unreadStructTypeId = services.runtime.types.addStructType("Unread", { atomId: mkTestAtomId(), fields });
    readStructTypeId = services.runtime.types.addStructType("Read", { atomId: mkTestAtomId(), fields });
    unreadVarDef = new BrainTileVariableDef("test.unreadStruct", "unread", unreadStructTypeId, "var-unread");
    readVarDef = new BrainTileVariableDef("test.readStruct", "read", readStructTypeId, "var-read");
    services.edit.tiles.registerTileDef(unreadVarDef);
    services.edit.tiles.registerTileDef(readVarDef);
    services.edit.tiles.registerTileDef(
      new BrainTileAccessorDef(readStructTypeId, "count", CoreTypeIds.Number, { metadata: { label: "count" } })
    );

    const paramDef = new BrainTileParameterDef("test.numberSlotArg", CoreTypeIds.Number, {
      metadata: { label: "amount" },
    });
    services.edit.tiles.registerTileDef(paramDef);
    const callDef = mkCallDef(bag(param("test.numberSlotArg", { required: true, anonymous: true })));
    const entry = services.runtime.functions.register(
      4212,
      "test-number-slot",
      false,
      { exec: () => VOID_VALUE },
      callDef
    );
    numberSlotActuatorDef = new BrainTileActuatorDef(
      "test-number-slot",
      mkActionDescriptor("actuator", entry, CoreTypeIds.Void),
      { metadata: { label: "count out" } }
    );
    services.edit.tiles.registerTileDef(numberSlotActuatorDef);
  });

  /** Tile ids offered in the actuator's anonymous Number slot, on either list. */
  function slotOffering(): string[] {
    const sideTiles = List.from<IBrainTileDef>([numberSlotActuatorDef]);
    const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: sideTiles }, catalogList(), services);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((s) => s.tileDef.tileId);
  }

  test("a struct no accessor tile reads is not offered, whatever fields it declares", () => {
    assert.ok(!slotOffering().includes(unreadVarDef.tileId));
  });

  test("a struct an accessor tile reads the slot's type from is offered", () => {
    assert.ok(slotOffering().includes(readVarDef.tileId));
  });
});

// ---- A parameter declaring optionalValue ----

describe("A parameter declaring optionalValue", () => {
  /**
   * One isolated world's services and named tiles; its actions' `speed` and
   * `near` parameters declare `optionalValue` or not.
   */
  interface OptionalValueWorld {
    readonly services: BrainServices;
    readonly tiles: Readonly<
      Record<"actuator" | "sensor" | "speed" | "fast" | "five" | "one" | "hi" | "pos" | "add" | "negate", IBrainTileDef>
    >;
  }

  /**
   * Builds an isolated world holding a head-only Number sensor and an actuator,
   * each taking a number or string bare value, `speed` (declaring
   * `optionalValue` when asked), `fast`, and an optional choice of `near` and
   * `far` (`near` declaring `optionalValue` when asked), plus a variable of a
   * struct type no anonymous slot accepts.
   */
  function mkWorld(optionalValue: true | undefined): OptionalValueWorld {
    const world = __test__removeCoreValueShapers(__test__createBrainServices());
    const speed = new BrainTileParameterDef("ov-pick.speed", CoreTypeIds.Number);
    const near = new BrainTileParameterDef("ov-pick.near", CoreTypeIds.Number);
    const far = new BrainTileParameterDef("ov-pick.far", CoreTypeIds.Number);
    const fast = new BrainTileModifierDef("ov-pick.fast");
    for (const tile of [speed, near, far, fast]) world.edit.tiles.registerTileDef(tile);
    const callDef = () =>
      mkCallDef(
        bag(
          choice(
            param(CoreParameterId.AnonymousNumber, { anonymous: true }),
            param(CoreParameterId.AnonymousString, { anonymous: true })
          ),
          param("ov-pick.speed", { optionalValue }),
          mod("ov-pick.fast"),
          optional(choice(param("ov-pick.near", { optionalValue }), param("ov-pick.far")))
        )
      );
    const sensorFn = world.runtime.functions.register(
      4700,
      "ov-pick-sensor",
      false,
      { exec: () => NIL_VALUE },
      callDef()
    );
    const sensor = new BrainTileSensorDef(
      "ov-pick-sensor",
      mkActionDescriptor("sensor", sensorFn, CoreTypeIds.Number),
      {
        headOnly: true,
      }
    );
    const actuatorFn = world.runtime.functions.register(
      4701,
      "ov-pick-actuator",
      false,
      { exec: () => VOID_VALUE },
      callDef()
    );
    const actuator = new BrainTileActuatorDef("ov-pick-actuator", mkActionDescriptor("actuator", actuatorFn));
    world.edit.tiles.registerTileDef(sensor);
    world.edit.tiles.registerTileDef(actuator);
    const posType = world.runtime.types.addStructType("OvPickPos", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    return {
      services: world,
      tiles: {
        actuator,
        sensor,
        speed,
        fast,
        five: new BrainTileLiteralDef(CoreTypeIds.Number, 5, {}, world),
        one: new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, world),
        hi: new BrainTileLiteralDef(CoreTypeIds.String, "hi", {}, world),
        pos: new BrainTileVariableDef(mkVariableTileId("ov-pick-pos"), "pos", posType, "ov-pick-pos"),
        add: world.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!,
        negate: world.edit.tiles.get(mkOperatorTileId(CoreOpId.Negate))!,
      },
    };
  }

  type TileName = keyof OptionalValueWorld["tiles"];

  /**
   * Every tile `world` offers on `side` after `names`, or in place of the tile
   * at `positionIndex`, with its compatibility and cost.
   */
  function offering(world: OptionalValueWorld, side: RuleSide, names: TileName[], positionIndex?: number) {
    const existingTiles = List.from(names.map((name) => world.tiles[name]));
    const context = buildInsertionContext({
      side,
      existingTiles,
      positionIndex,
    });
    const result = suggestTiles(context, List.from<ITileCatalog>([world.services.edit.tiles]), world.services);
    const entryOf = (s: { tileDef: IBrainTileDef; compatibility: TileCompatibility; conversionCost: number }) =>
      `${s.tileDef.tileId}:${s.compatibility}:${s.conversionCost}`;
    return {
      exact: result.exact.toArray().map(entryOf),
      withConversion: result.withConversion.toArray().map(entryOf),
    };
  }

  let plain: OptionalValueWorld;
  let withOptionalValue: OptionalValueWorld;

  before(() => {
    plain = mkWorld(undefined);
    withOptionalValue = mkWorld(true);
  });

  test("offers exactly what the same actions without it offer at a position not directly after its word", () => {
    const appends: [RuleSide, TileName[]][] = [
      [RuleSide.Do, ["actuator"]],
      [RuleSide.Do, ["actuator", "speed", "five"]],
      [RuleSide.Do, ["actuator", "five", "add"]],
      [RuleSide.Do, ["actuator", "hi", "fast"]],
      [RuleSide.When, ["sensor"]],
      [RuleSide.When, ["sensor", "speed", "five"]],
      [RuleSide.When, ["sensor", "five", "add"]],
      [RuleSide.When, ["five"]],
    ];
    for (const [side, names] of appends) {
      assert.deepEqual(offering(withOptionalValue, side, names), offering(plain, side, names), names.join(" "));
    }
    const replacements: [RuleSide, TileName[], number][] = [
      [RuleSide.Do, ["actuator", "speed", "five", "fast"], 3],
      [RuleSide.Do, ["actuator", "five", "speed", "one"], 1],
      [RuleSide.When, ["five", "add", "one"], 0],
      [RuleSide.When, ["negate", "pos"], 0],
    ];
    for (const [side, names, index] of replacements) {
      assert.deepEqual(
        offering(withOptionalValue, side, names, index),
        offering(plain, side, names, index),
        `${names.join(" ")} replacing ${index}`
      );
    }
  });

  test("offers the call's arguments and value-hosting sensor in the world without it", () => {
    const afterActuator = offering(plain, RuleSide.Do, ["actuator"]).exact;
    assert.ok(afterActuator.some((entry) => entry.startsWith(`${plain.tiles.speed.tileId}:`)));
    assert.ok(afterActuator.some((entry) => entry.startsWith(`${plain.tiles.fast.tileId}:`)));
    const atHead = offering(plain, RuleSide.When, ["five", "add", "one"], 0);
    assert.ok(
      [...atHead.exact, ...atHead.withConversion].some((entry) => entry.startsWith(`${plain.tiles.sensor.tileId}:`))
    );
  });
});

// ---- A lone parameter word ----

describe("A lone parameter word", () => {
  let world: BrainServices;
  /** Number parameter; every call below taking it declares `optionalValue` on it. */
  let pace: BrainTileParameterDef;
  /** Number parameter; no call below declares `optionalValue` on it. */
  let reach: BrainTileParameterDef;
  let soft: BrainTileModifierDef;
  let hard: BrainTileModifierDef;
  let seven: BrainTileLiteralDef;
  let str: BrainTileLiteralDef;
  let yes: BrainTileLiteralDef;
  /** Struct with a Number field `n`, read by `fieldN`. */
  let vecVar: BrainTileVariableDef;
  let fieldN: BrainTileAccessorDef;
  /** Actuator taking `pace`, `reach`, and `soft`. */
  let glide: BrainTileActuatorDef;
  /** Actuator taking a bare Number and `glide`'s arguments. */
  let tow: BrainTileActuatorDef;
  /** Actuator taking a bare String and `glide`'s arguments. */
  let note: BrainTileActuatorDef;
  /** Actuator taking a bare value of `vecVar`'s struct type and `glide`'s arguments. */
  let crate: BrainTileActuatorDef;
  /** Inline sensors taking `glide`'s arguments, with a Boolean, a Number, and a struct result. */
  let scanB: BrainTileSensorDef;
  let scanN: BrainTileSensorDef;
  let scanV: BrainTileSensorDef;
  /** Head-only sensor taking `glide`'s arguments, with a Boolean result. */
  let scanHead: BrainTileSensorDef;
  let not: IBrainTileDef;
  let and: IBrainTileDef;
  let add: IBrainTileDef;
  let assign: IBrainTileDef;
  let negate: IBrainTileDef;
  let openParen: IBrainTileDef;
  let closeParen: IBrainTileDef;

  /**
   * An actuator and two sensors, head-only and inline, taking the same
   * arguments, each with the side it stands on. `readers` is true for a call
   * whose result (a sensor's Boolean) takes infix operators once a lone word
   * declaring `optionalValue` ends it.
   */
  let calls: { name: string; side: RuleSide; call: IBrainTileDef; readers: boolean }[];

  let nextFnId = 4710;

  /** Registers a host function named `name` with `callSpec`. */
  function registerFn(name: string, callSpec: Parameters<typeof mkCallDef>[0]) {
    return world.runtime.functions.register(nextFnId++, name, false, { exec: () => NIL_VALUE }, mkCallDef(callSpec));
  }

  /** An actuator named `name` taking `callSpec`. */
  function mkActuator(name: string, callSpec: Parameters<typeof mkCallDef>[0]): BrainTileActuatorDef {
    return new BrainTileActuatorDef(name, mkActionDescriptor("actuator", registerFn(name, callSpec)));
  }

  /** An inline sensor named `name` taking `callSpec`, with a result of `outputType`; head-only with `headOnly`. */
  function mkSensor(
    name: string,
    callSpec: Parameters<typeof mkCallDef>[0],
    outputType: string,
    headOnly = false
  ): BrainTileSensorDef {
    return new BrainTileSensorDef(name, mkActionDescriptor("sensor", registerFn(name, callSpec), outputType), {
      headOnly,
    });
  }

  /** `glide`'s arguments: `pace` declaring `optionalValue`, `reach`, and `soft`, each optional. */
  function glideArgs() {
    return [
      optional(param("lone-pick.pace", { optionalValue: true })),
      optional(param("lone-pick.reach")),
      optional(mod("lone-pick.soft")),
    ];
  }

  before(() => {
    world = __test__removeCoreValueShapers(__test__createBrainServices());
    pace = new BrainTileParameterDef("lone-pick.pace", CoreTypeIds.Number);
    reach = new BrainTileParameterDef("lone-pick.reach", CoreTypeIds.Number);
    soft = new BrainTileModifierDef("lone-pick.soft");
    hard = new BrainTileModifierDef("lone-pick.hard");
    seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
    str = new BrainTileLiteralDef(CoreTypeIds.String, "str", {}, world);
    yes = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, world);
    const vecType = world.runtime.types.addStructType("LonePickVec", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "n", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    vecVar = new BrainTileVariableDef(mkVariableTileId("lone-pick-vec"), "vec", vecType, "lone-pick-vec");
    fieldN = new BrainTileAccessorDef(vecType, "n", CoreTypeIds.Number);
    const vecSlot = new BrainTileParameterDef("lone-pick.vec-slot", vecType, { hidden: true });
    for (const tile of [pace, reach, soft, hard, seven, str, fieldN, vecSlot]) world.edit.tiles.registerTileDef(tile);
    glide = mkActuator("lone-pick-glide", bag(...glideArgs()));
    tow = mkActuator(
      "lone-pick-tow",
      bag(optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })), ...glideArgs())
    );
    note = mkActuator(
      "lone-pick-note",
      bag(optional(param(CoreParameterId.AnonymousString, { anonymous: true })), ...glideArgs())
    );
    crate = mkActuator(
      "lone-pick-crate",
      bag(optional(param("lone-pick.vec-slot", { anonymous: true })), ...glideArgs())
    );
    scanB = mkSensor("lone-pick-scan-b", bag(...glideArgs()), CoreTypeIds.Boolean);
    scanN = mkSensor("lone-pick-scan-n", bag(...glideArgs()), CoreTypeIds.Number);
    scanV = mkSensor("lone-pick-scan-v", bag(...glideArgs()), vecType);
    scanHead = mkSensor("lone-pick-scan-head", bag(...glideArgs()), CoreTypeIds.Boolean, true);
    for (const tile of [glide, tow, note, crate, scanB, scanN, scanV, scanHead]) world.edit.tiles.registerTileDef(tile);
    not = world.edit.tiles.get(mkOperatorTileId(CoreOpId.Not))!;
    and = world.edit.tiles.get(mkOperatorTileId(CoreOpId.And))!;
    add = world.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
    assign = world.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
    negate = world.edit.tiles.get(mkOperatorTileId(CoreOpId.Negate))!;
    openParen = world.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    closeParen = world.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    calls = [
      { name: "an actuator", side: RuleSide.Do, call: glide, readers: false },
      { name: "a head-only sensor", side: RuleSide.When, call: scanHead, readers: true },
      { name: "an inline sensor", side: RuleSide.When, call: scanB, readers: true },
    ];
  });

  /** What is offered on `side` after `tiles`, or in place of the tile at `positionIndex`. */
  function suggestions(side: RuleSide, tiles: IBrainTileDef[], positionIndex?: number): TileSuggestionResult {
    const context = buildInsertionContext({
      side,
      existingTiles: List.from(tiles),
      positionIndex,
    });
    return suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
  }

  /** Every tile offered on `side` after `tiles`, or in place of the tile at `positionIndex`. */
  function offered(side: RuleSide, tiles: IBrainTileDef[], positionIndex?: number): IBrainTileDef[] {
    const result = suggestions(side, tiles, positionIndex);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((suggestion) => suggestion.tileDef);
  }

  /** Whether `tile` begins an operand, or is a factory tile, which places a literal or a variable. */
  function startsValue(tile: IBrainTileDef): boolean {
    return beginsOperand(tile) || tile.kind === "factory";
  }

  /** The tile ids of `tiles`, in order. */
  function ids(tiles: IBrainTileDef[]): string[] {
    return tiles.map((tile) => tile.tileId);
  }

  /** The tile ids of the argument words among `tiles`, in order. */
  function argWordIds(tiles: IBrainTileDef[]): string[] {
    return ids(tiles.filter((tile) => tile.kind === "parameter" || tile.kind === "modifier"));
  }

  /** The tile ids of the infix operators among `tiles`, in order. */
  function infixIds(tiles: IBrainTileDef[]): string[] {
    return ids(tiles.filter((tile) => tile.kind === "operator" && !beginsOperand(tile)));
  }

  /** The tile ids of the shapers among `tiles`, in order. */
  function shaperIds(tiles: IBrainTileDef[]): string[] {
    return ids(tiles.filter((tile) => tile.kind === "shaper"));
  }

  test("directly after a word declaring optionalValue, a value for it and the call's other arguments are offered", () => {
    for (const { name, side, call } of calls) {
      for (const [where, tiles] of [
        ["appended", offered(side, [call, pace])],
        ["in place of the argument word after it", offered(side, [call, pace, soft], 2)],
        ["in place of its one-tile value", offered(side, [call, pace, seven], 2)],
      ] as const) {
        assert.ok(tiles.includes(seven), `${name}, ${where}: a value of the word's type`);
        assert.ok(tiles.includes(negate) && tiles.includes(openParen), `${name}, ${where}: the other value starts`);
        assert.deepEqual(argWordIds(tiles), ids([reach, soft]), `${name}, ${where}: the call's other arguments`);
      }
    }
  });

  test("directly after a word not declaring optionalValue, only a value for it is offered", () => {
    for (const { name, side, call } of calls) {
      for (const [where, tiles] of [
        ["appended", offered(side, [call, reach])],
        ["in place of the argument word after it", offered(side, [call, reach, soft], 2)],
        ["in place of its one-tile value", offered(side, [call, reach, seven], 2)],
      ] as const) {
        assert.ok(tiles.includes(seven), `${name}, ${where}: a value of the word's type`);
        assert.deepEqual(argWordIds(tiles), [], `${name}, ${where}: no argument word`);
        assert.ok(tiles.every(startsValue), `${name}, ${where}: nothing but value starts`);
      }
    }
  });

  test("every value tile offered directly after a word begins an operand or is a factory tile", () => {
    // A sensor's result takes infix operators once a word declaring
    // `optionalValue` ends the call; they are readers, not values. The WHEN
    // side is then complete, and the trailing chain takes the catalog's bit shapers.
    for (const { name, side, call, readers } of calls) {
      for (const word of [pace, reach]) {
        const tiles = offered(side, [call, word]);
        const values = tiles.filter(
          (tile) => argWordIds([tile]).length === 0 && infixIds([tile]).length === 0 && tile.kind !== "shaper"
        );
        assert.ok(values.length > 0, name);
        assert.deepEqual(ids(values.filter((tile) => !startsValue(tile))), [], name);
        const readsResult = readers && word === pace;
        assert.equal(infixIds(tiles).length > 0, readsResult, `${name}: the operators that take the call's result`);
        assert.deepEqual(shaperIds(tiles), readsResult ? bitShaperIds() : [], `${name}: the bit shapers`);
      }
    }
  });

  test("a word declaring optionalValue takes a value after every slot of its call is filled", () => {
    const tiles = offered(RuleSide.Do, [glide, reach, seven, soft, pace]);
    assert.ok(tiles.includes(seven), "a value of the word's type");
    assert.deepEqual(argWordIds(tiles), [], "no argument is left to place");
  });

  test("a lone word declaring optionalValue earlier in the call is a complete argument", () => {
    // What follows a complete Boolean on a WHEN side: the operators that take
    // it and the bit shapers the trailing chain takes.
    const afterBoolean = offered(RuleSide.When, [yes]);
    const booleanFollowers = [...infixIds(afterBoolean), ...shaperIds(afterBoolean)];
    for (const { name, side, call, readers } of calls) {
      assert.deepEqual(
        ids(offered(side, [call, pace, soft])),
        [...ids([reach]), ...(readers ? booleanFollowers : [])],
        `${name}: at the end of the side, the last word, the operators that take a sensor's result and the bit shapers`
      );
      const laterValue = offered(side, [call, pace, soft, reach, seven], 4);
      assert.ok(laterValue.includes(seven), `${name}: in place of a later word's value`);
      assert.deepEqual(argWordIds(laterValue), [], `${name}: in place of a later word's value`);
    }
  });

  test("a lone word not declaring optionalValue that no value can reach leaves nothing to offer", () => {
    for (const { name, side, call } of calls) {
      assert.deepEqual(ids(offered(side, [call, reach, soft])), [], `${name}: at the end of the side`);
      assert.deepEqual(
        ids(offered(side, [call, reach, soft, pace, seven], 4)),
        [],
        `${name}: in place of a later value`
      );
      assert.deepEqual(
        ids(offered(side, [call, reach, soft, pace, seven], 3)),
        [],
        `${name}: in place of a later word`
      );
    }
  });

  test("a word no value can reach in a call that is not the side's root leaves nothing to offer", () => {
    const boolVar = new BrainTileVariableDef(mkVariableTileId("lone-pick-flag"), "flag", CoreTypeIds.Boolean, "flag");
    const sides: [string, RuleSide, (word: IBrainTileDef) => IBrainTileDef[]][] = [
      ["under a prefix operator", RuleSide.When, (word) => [not, scanB, word, soft]],
      ["as a right operand", RuleSide.When, (word) => [yes, and, scanB, word, soft]],
      ["as a left operand", RuleSide.When, (word) => [openParen, scanB, word, soft, closeParen, and, yes]],
      ["as an assigned value", RuleSide.Do, (word) => [boolVar, assign, scanB, word, soft]],
      ["as an accessed object", RuleSide.When, (word) => [seven, add, scanV, word, soft, fieldN]],
    ];
    for (const [name, side, tiles] of sides) {
      assert.deepEqual(ids(offered(side, tiles(reach))), [], `${name}: a word not declaring optionalValue`);
      assert.ok(offered(side, tiles(pace)).length > 0, `${name}: a word declaring optionalValue`);
    }
  });

  test("after a struct-valued sensor's lone word in a group or an operand, the word takes its value", () => {
    const afterRequired = offered(RuleSide.When, [openParen, scanV, reach]);
    assert.ok(afterRequired.includes(seven), "a word not declaring optionalValue takes a value");
    assert.ok(afterRequired.every(startsValue), "and nothing else");

    const afterOptional = offered(RuleSide.When, [openParen, scanV, pace]);
    assert.ok(afterOptional.includes(seven), "a word declaring optionalValue takes a value");
    assert.deepEqual(argWordIds(afterOptional), ids([reach, soft]), "the call's other arguments");
    assert.ok(afterOptional.includes(fieldN), "and the accessors of the call's result");

    const operandAfterRequired = offered(RuleSide.When, [seven, add, scanV, reach]);
    assert.ok(operandAfterRequired.includes(seven), "as an operator's operand, a word not declaring optionalValue");
    assert.ok(operandAfterRequired.every(startsValue), "takes a value and nothing else");
    const operandAfterOptional = offered(RuleSide.When, [seven, add, scanV, pace]);
    assert.ok(operandAfterOptional.includes(seven), "a word declaring optionalValue takes a value");
    assert.ok(operandAfterOptional.includes(fieldN), "and the call's result its accessors");
  });

  test("the word's type alone classifies the value tiles directly after it", () => {
    for (const word of [pace, reach]) {
      const exact = suggestions(RuleSide.Do, [note, word]).exact.toArray();
      assert.ok(
        exact.some((s) => s.tileDef === seven),
        "a value of the word's type fits exactly"
      );
      assert.ok(!exact.some((s) => s.tileDef === str), "a value of the bare slot's type does not");
    }
    assert.ok(
      offered(RuleSide.Do, [note]).includes(str),
      "with no word before the position the bare slot takes its value"
    );

    const besideUnfinished = suggestions(RuleSide.Do, [note, reach, seven, str, add], 2);
    assert.ok(
      besideUnfinished.exact.toArray().some((s) => s.tileDef === seven),
      "beside an unfinished bare value"
    );
    assert.ok(
      besideUnfinished.withConversion.toArray().some((s) => s.tileDef === str),
      "the unfinished bare value's type does not classify"
    );
  });

  test("no operator extends a bare value that a lone word follows", () => {
    for (const word of [pace, reach]) {
      assert.deepEqual(infixIds(offered(RuleSide.Do, [note, str, word])), [], "no infix operator");
    }
    assert.ok(
      infixIds(offered(RuleSide.Do, [note, str])).length > 0,
      "with no word after it the bare value takes an infix operator"
    );
  });

  test("after an operand sensor's lone word, operators take the call's result when the word declares optionalValue", () => {
    for (const [name, head] of [
      ["under a prefix operator", [not]],
      ["as a right operand", [yes, and]],
    ] as const) {
      const afterOptional = offered(RuleSide.When, [...head, scanB, pace]);
      assert.deepEqual(
        infixIds(afterOptional),
        infixIds(offered(RuleSide.When, [...head, scanB])),
        `${name}: the operators offered after the same sensor with no argument`
      );
      assert.ok(infixIds(afterOptional).length > 0, `${name}: some operator`);
      assert.ok(afterOptional.includes(seven), `${name}: a value for the word`);
      assert.deepEqual(argWordIds(afterOptional), ids([reach, soft]), `${name}: the call's other arguments`);

      const afterRequired = offered(RuleSide.When, [...head, scanB, reach]);
      assert.ok(afterRequired.includes(seven), `${name}: a value for the word`);
      assert.ok(afterRequired.every(startsValue), `${name}: nothing but value starts`);
    }
    assert.ok(
      offered(RuleSide.When, [seven, add, scanV, pace]).includes(fieldN),
      "an accessor reads the result of a struct sensor"
    );
    assert.ok(
      !offered(RuleSide.When, [seven, add, scanV, reach]).includes(fieldN),
      "not while the word still needs its value"
    );
  });

  test("in an open group, a sensor's lone word declaring optionalValue is followed by everything the group takes", () => {
    const afterBoolean = offered(RuleSide.When, [openParen, scanB, pace]);
    assert.ok(afterBoolean.includes(closeParen), "the close paren");
    assert.deepEqual(
      infixIds(afterBoolean),
      infixIds(offered(RuleSide.When, [openParen, yes])),
      "the operators a Boolean value takes"
    );
    assert.ok(afterBoolean.includes(seven), "a value for the word");
    assert.deepEqual(argWordIds(afterBoolean), ids([reach, soft]), "the call's other arguments");

    const afterNumber = offered(RuleSide.When, [openParen, scanN, reach, seven, pace]);
    assert.deepEqual(
      infixIds(afterNumber),
      infixIds(offered(RuleSide.When, [openParen, seven])),
      "the operators a Number value takes"
    );
    assert.ok(afterNumber.includes(closeParen) && afterNumber.includes(soft), "the close paren and the last argument");

    assert.ok(offered(RuleSide.When, [openParen, scanV, pace]).includes(fieldN), "an accessor of a struct result");

    const afterRequired = offered(RuleSide.When, [openParen, scanB, reach]);
    assert.ok(afterRequired.includes(seven), "a word not declaring optionalValue takes a value");
    assert.ok(afterRequired.every(startsValue), "and nothing else");
    assert.deepEqual(
      ids(offered(RuleSide.When, [openParen, scanB, reach, closeParen])),
      [],
      "after the group closes no value can reach the word"
    );
  });

  test("a lone word declaring optionalValue places a required parameter", () => {
    const callSpec = () =>
      bag(param("lone-pick.pace", { optionalValue: true, required: true }), optional(mod("lone-pick.soft")));
    const haul = mkSensor("lone-pick-haul", callSpec(), CoreTypeIds.Boolean);
    assert.ok(!offered(RuleSide.When, [openParen, haul]).includes(closeParen), "the group stays open without the word");
    assert.deepEqual(argWordIds(offered(RuleSide.When, [openParen, haul])), ids([pace, soft]));
    const afterWord = offered(RuleSide.When, [openParen, haul, pace]);
    assert.ok(afterWord.includes(closeParen), "the lone word completes the call");
    assert.ok(afterWord.includes(seven), "and still takes a value");
    assert.deepEqual(argWordIds(afterWord), ids([soft]));
  });

  test("a lone word under a choice selects its option", () => {
    const pick = mkActuator(
      "lone-pick-pick",
      bag(
        optional(choice(param("lone-pick.pace", { optionalValue: true }), param("lone-pick.reach"))),
        optional(mod("lone-pick.soft"))
      )
    );
    assert.deepEqual(argWordIds(offered(RuleSide.Do, [pick])), ids([pace, reach, soft]));
    const afterWord = offered(RuleSide.Do, [pick, pace]);
    assert.ok(afterWord.includes(seven), "a value for the word");
    assert.deepEqual(argWordIds(afterWord), ids([soft]), "the other option is closed");
    assert.deepEqual(ids(offered(RuleSide.Do, [pick, pace, soft])), [], "nothing is left to place");
  });

  test("a lone word matches its parameter for a conditional naming it", () => {
    const cond = mkActuator(
      "lone-pick-cond",
      bag(
        optional(param("lone-pick.pace", { optionalValue: true, name: "pace" })),
        conditional("pace", optional(mod("lone-pick.hard")))
      )
    );
    assert.deepEqual(argWordIds(offered(RuleSide.Do, [cond])), ids([pace]));
    assert.deepEqual(argWordIds(offered(RuleSide.Do, [cond, pace])), ids([hard]));
  });

  test("a lone word of a repeated parameter awaits its value like any other", () => {
    const echo = mkActuator("lone-pick-echo", bag(repeated(param("lone-pick.reach"), { max: 3 })));
    const afterWord = offered(RuleSide.Do, [echo, reach]);
    assert.ok(afterWord.includes(seven) && afterWord.every(startsValue), "only a value directly after the word");
    assert.deepEqual(ids(offered(RuleSide.Do, [echo, reach, reach])), [], "an earlier lone occurrence strands");
    const inPlaceOfSecond = offered(RuleSide.Do, [echo, reach, reach], 2);
    assert.ok(
      inPlaceOfSecond.includes(seven) && inPlaceOfSecond.every(startsValue),
      "only a value in place of the occurrence after it"
    );
    assert.deepEqual(argWordIds(offered(RuleSide.Do, [echo, reach, seven])), ids([reach]), "a valued occurrence");
  });

  test("a lone word earlier in the call does not widen the accessors offered after a later value", () => {
    const innerType = world.runtime.types.addStructType("LonePickInner", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "n", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    const outerType = world.runtime.types.addStructType("LonePickOuter", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "inner", typeId: innerType, fieldIndex: 0 }]),
    });
    const innerAccessor = new BrainTileAccessorDef(outerType, "inner", innerType);
    const frame = new BrainTileParameterDef("lone-pick.frame", innerType);
    for (const tile of [innerAccessor, frame]) world.edit.tiles.registerTileDef(tile);
    const frameActuator = mkActuator(
      "lone-pick-frame",
      bag(
        optional(param(CoreParameterId.AnonymousString, { anonymous: true })),
        optional(param("lone-pick.frame", { optionalValue: true })),
        optional(mod("lone-pick.soft"))
      )
    );
    const outerVar = new BrainTileVariableDef(
      mkVariableTileId("lone-pick-outer"),
      "outer",
      outerType,
      "lone-pick-outer"
    );
    assert.ok(
      !offered(RuleSide.Do, [frameActuator, frame, soft, outerVar]).includes(innerAccessor),
      "the bare string slot takes no value of the lone word's type"
    );
  });
});

describe("A sensor's argument value", () => {
  let world: BrainServices;
  let reach: BrainTileParameterDef;
  let soft: BrainTileModifierDef;
  let seven: BrainTileLiteralDef;
  let yes: BrainTileLiteralDef;
  /** Head-only Boolean sensor taking a bare Number, `reach`, and `soft`. */
  let sweep: BrainTileSensorDef;
  /** Inline Boolean sensor taking the same arguments as `sweep`. */
  let sweepInline: BrainTileSensorDef;
  /** Actuator taking a bare Boolean, `reach`, and `soft`. */
  let flag: BrainTileActuatorDef;
  let not: IBrainTileDef;
  let negate: IBrainTileDef;
  let and: IBrainTileDef;
  let or: IBrainTileDef;
  let add: IBrainTileDef;
  let multiply: IBrainTileDef;
  let equalTo: IBrainTileDef;
  let greaterThan: IBrainTileDef;
  let openParen: IBrainTileDef;
  let closeParen: IBrainTileDef;

  before(() => {
    world = __test__removeCoreValueShapers(__test__createBrainServices());
    reach = new BrainTileParameterDef("arg-value-pick.reach", CoreTypeIds.Number);
    soft = new BrainTileModifierDef("arg-value-pick.soft");
    seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
    yes = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, world);
    for (const tile of [reach, soft, seven, yes]) world.edit.tiles.registerTileDef(tile);
    const args = (bareSlot: string) =>
      bag(
        optional(param(bareSlot, { anonymous: true })),
        optional(param("arg-value-pick.reach")),
        optional(mod("arg-value-pick.soft"))
      );
    const sweepFn = world.runtime.functions.register(
      4790,
      "arg-value-pick-sweep",
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(args(CoreParameterId.AnonymousNumber))
    );
    sweep = new BrainTileSensorDef("arg-value-pick-sweep", mkActionDescriptor("sensor", sweepFn, CoreTypeIds.Boolean), {
      headOnly: true,
    });
    const sweepInlineFn = world.runtime.functions.register(
      4789,
      "arg-value-pick-sweep-inline",
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(args(CoreParameterId.AnonymousNumber))
    );
    sweepInline = new BrainTileSensorDef(
      "arg-value-pick-sweep-inline",
      mkActionDescriptor("sensor", sweepInlineFn, CoreTypeIds.Boolean)
    );
    const flagFn = world.runtime.functions.register(
      4791,
      "arg-value-pick-flag",
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(args(CoreParameterId.AnonymousBoolean))
    );
    flag = new BrainTileActuatorDef("arg-value-pick-flag", mkActionDescriptor("actuator", flagFn));
    for (const tile of [sweep, sweepInline, flag]) world.edit.tiles.registerTileDef(tile);
    const op = (id: string) => world.edit.tiles.get(mkOperatorTileId(id))!;
    not = op(CoreOpId.Not);
    negate = op(CoreOpId.Negate);
    and = op(CoreOpId.And);
    or = op(CoreOpId.Or);
    add = op(CoreOpId.Add);
    multiply = op(CoreOpId.Multiply);
    equalTo = op(CoreOpId.EqualTo);
    greaterThan = op(CoreOpId.GreaterThan);
    openParen = world.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    closeParen = world.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  });

  /** Every tile offered on `side` after `tiles`, or in place of the tile at `positionIndex`. */
  function offered(side: RuleSide, tiles: IBrainTileDef[], positionIndex?: number): IBrainTileDef[] {
    const context = buildInsertionContext({
      side,
      existingTiles: List.from(tiles),
      positionIndex,
    });
    const result = suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((suggestion) => suggestion.tileDef);
  }

  test("at the head of a side, arithmetic extends a sensor's value and every other operator is typed by the call's result", () => {
    for (const [name, tiles] of [
      ["a bare value", [sweep, seven]],
      ["a parameter's value", [sweep, reach, seven]],
    ] as const) {
      const after = offered(RuleSide.When, [...tiles]);
      assert.ok(after.includes(add) && after.includes(multiply), `${name}: arithmetic operators extend the value`);
      assert.ok(!after.includes(greaterThan), `${name}: a Number comparison fits neither the value nor the result`);
      assert.ok(after.includes(equalTo), `${name}: an equality takes the Boolean result`);
      assert.ok(after.includes(and) && after.includes(or), `${name}: a logical operator takes the Boolean result`);
    }
  });

  test("an actuator's value takes every operator its type has", () => {
    const after = offered(RuleSide.Do, [flag, yes]);
    assert.ok(after.includes(and) && after.includes(or), "logical operators extend the Boolean value");
  });

  test("under an operator, arithmetic extends the value and every other operator is typed by the call's result", () => {
    for (const [name, lead, call] of [
      ["under a prefix operator", [not], sweep],
      ["as a right operand", [yes, and], sweepInline],
    ] as const) {
      const after = offered(RuleSide.When, [...lead, call, seven]);
      assert.ok(after.includes(add) && after.includes(multiply), `${name}: arithmetic extends the Number value`);
      assert.ok(after.includes(equalTo), `${name}: an equality takes the Boolean result`);
      assert.ok(after.includes(and) && after.includes(or), `${name}: a logical operator takes the Boolean result`);
      assert.ok(!after.includes(greaterThan), `${name}: a Number comparison fits neither the value nor the result`);
    }
  });

  test("inside an open group, after the value of a complete call, arithmetic extends the value and every other operator is typed by the call's result", () => {
    const after = offered(RuleSide.When, [openParen, sweep, seven]);
    assert.ok(after.includes(add), "arithmetic extends the Number value");
    assert.ok(after.includes(equalTo) && after.includes(and), "the other operators take the Boolean result");
    assert.ok(!after.includes(greaterThan), "a Number comparison fits neither the value nor the result");
    assert.ok(after.includes(closeParen), "the group can close");
  });

  test("a prefix operator starts the next value after a complete value, in a sensor and in an actuator", () => {
    assert.ok(
      offered(RuleSide.When, [sweep, reach, seven]).includes(negate),
      "the sensor's parameter value ends at the prefix operator, which starts the bare value"
    );
    assert.ok(
      offered(RuleSide.Do, [flag, reach, seven]).includes(not),
      "the actuator's parameter value ends at the prefix operator, which starts the bare value"
    );
  });

  test("in place of an operator inside a sensor's value, arithmetic joins the operands and every other operator is typed by the call's result", () => {
    const inValue = offered(RuleSide.When, [sweep, seven, add, seven], 2);
    assert.ok(inValue.includes(multiply), "an arithmetic operator joins the operands");
    assert.ok(!inValue.includes(greaterThan), "a Number comparison fits neither the value nor the result");
    assert.ok(inValue.includes(equalTo), "an equality ends the value and takes the Boolean result");

    const inGroup = offered(RuleSide.When, [sweep, openParen, seven, add, seven, closeParen], 3);
    assert.ok(inGroup.includes(greaterThan), "a group inside the value holds an ordinary expression");

    const inActuatorValue = offered(RuleSide.Do, [flag, yes, and, yes], 2);
    assert.ok(inActuatorValue.includes(or), "an actuator's value keeps every operator");
  });

  test("in place of an operator inside a group in a sensor's value, every operator the group's operands have is offered", () => {
    for (const [name, tiles] of [
      ["a closed group", [sweep, openParen, seven, add, seven, closeParen]],
      ["an open group", [sweep, openParen, seven, add, seven]],
    ] as const) {
      const inGroup = offered(RuleSide.When, [...tiles], 3);
      assert.ok(inGroup.includes(multiply), `${name}: an arithmetic operator joins the operands`);
      assert.ok(
        inGroup.includes(greaterThan) && inGroup.includes(equalTo),
        `${name}: a comparison joins the Number operands`
      );
      assert.ok(!inGroup.includes(and) && !inGroup.includes(or), `${name}: a logical operator fits no Number operand`);
    }
  });

  test("at the head of a side, in place of an argument directly after a sensor's value, arithmetic extends the value and every other operator is typed by the call's result", () => {
    for (const [name, tiles, index] of [
      ["a bare value", [sweep, seven, soft], 2],
      ["a parameter's value", [sweep, reach, seven, soft], 3],
    ] as const) {
      const after = offered(RuleSide.When, [...tiles], index);
      assert.ok(after.includes(add), `${name}: an arithmetic operator extends the value`);
      assert.ok(!after.includes(greaterThan), `${name}: a Number comparison fits neither the value nor the result`);
      assert.ok(after.includes(equalTo), `${name}: an equality takes the Boolean result`);
      assert.ok(after.includes(and) && after.includes(or), `${name}: a logical operator takes the Boolean result`);
    }
  });

  test("in place of an argument directly after a sensor's value under an operator, arithmetic extends the value and every other operator is typed by the call's result", () => {
    for (const [name, tiles, index] of [
      ["under a prefix operator, after a bare value", [not, sweep, seven, soft], 3],
      ["under a prefix operator, after a parameter's value", [not, sweep, reach, seven, soft], 4],
      ["as a right operand", [yes, and, sweepInline, seven, soft], 4],
      ["inside an open group", [openParen, sweep, seven, soft], 3],
    ] as const) {
      const after = offered(RuleSide.When, [...tiles], index);
      assert.ok(after.includes(add) && after.includes(multiply), `${name}: arithmetic extends the Number value`);
      assert.ok(after.includes(equalTo), `${name}: an equality takes the Boolean result`);
      assert.ok(after.includes(and) && after.includes(or), `${name}: a logical operator takes the Boolean result`);
      assert.ok(!after.includes(greaterThan), `${name}: a Number comparison fits neither the value nor the result`);
    }
  });
});

describe("The nil literal", () => {
  let world: BrainServices;
  let nil: IBrainTileDef;
  let speed: BrainTileParameterDef;
  let label: BrainTileParameterDef;
  let armed: BrainTileParameterDef;
  let spot: BrainTileParameterDef;
  let seven: BrainTileLiteralDef;
  let text: BrainTileLiteralDef;
  let yes: BrainTileLiteralDef;
  let count: BrainTileVariableDef;
  /** Variable of the Boolean type. */
  let ready: BrainTileVariableDef;
  /** Variable of the nil type. */
  let blank: BrainTileVariableDef;
  /** Variable of the struct type `NilPickSpot`. */
  let place: BrainTileVariableDef;
  /** Variable of the Any type. */
  let anything: BrainTileVariableDef;
  /** Variable of the nullable Number type. */
  let maybe: BrainTileVariableDef;
  /** Parameter of the Any type. */
  let anyWord: BrainTileParameterDef;
  /** Parameter of the nil type. */
  let nilWord: BrainTileParameterDef;
  /** Parameter of the nullable Number type. */
  let maybeWord: BrainTileParameterDef;
  /** Actuator taking a bare Any value and the Any-typed parameter. */
  let actAny: BrainTileActuatorDef;
  /** Actuator taking a bare nullable Number value and the nullable Number and nil-typed parameters. */
  let actMaybe: BrainTileActuatorDef;
  /** Accessor on the Number field `x` of `NilPickSpot`. */
  let placeX: BrainTileAccessorDef;
  /** Actuator taking a bare Number, and the Number, String, Boolean and struct-typed parameters. */
  let act: BrainTileActuatorDef;
  /** Head-only Boolean sensor taking the same arguments as `act`. */
  let probe: BrainTileSensorDef;
  let equalTo: IBrainTileDef;
  let notEqualTo: IBrainTileDef;
  let add: IBrainTileDef;
  let lessThan: IBrainTileDef;
  let greaterThan: IBrainTileDef;
  let and: IBrainTileDef;
  let assign: IBrainTileDef;
  let negate: IBrainTileDef;
  let not: IBrainTileDef;
  let openParen: IBrainTileDef;
  let closeParen: IBrainTileDef;

  before(() => {
    world = __test__removeCoreValueShapers(__test__createBrainServices());
    const spotType = world.runtime.types.addStructType("NilPickSpot", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    speed = new BrainTileParameterDef("nil-pick.speed", CoreTypeIds.Number);
    label = new BrainTileParameterDef("nil-pick.label", CoreTypeIds.String);
    armed = new BrainTileParameterDef("nil-pick.armed", CoreTypeIds.Boolean);
    spot = new BrainTileParameterDef("nil-pick.spot", spotType);
    seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
    text = new BrainTileLiteralDef(CoreTypeIds.String, "hi", {}, world);
    yes = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, world);
    count = new BrainTileVariableDef("nil-pick.count", "count", CoreTypeIds.Number, "nil-pick-var-count");
    ready = new BrainTileVariableDef("nil-pick.ready", "ready", CoreTypeIds.Boolean, "nil-pick-var-ready");
    blank = new BrainTileVariableDef("nil-pick.blank", "blank", CoreTypeIds.Nil, "nil-pick-var-blank");
    place = new BrainTileVariableDef("nil-pick.place", "place", spotType, "nil-pick-var-place");
    placeX = new BrainTileAccessorDef(spotType, "x", CoreTypeIds.Number);
    for (const tile of [speed, label, armed, spot, seven, text, yes, count, ready, blank, place, placeX]) {
      world.edit.tiles.registerTileDef(tile);
    }
    const args = mkCallDef(
      bag(
        optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
        optional(param("nil-pick.speed")),
        optional(param("nil-pick.label")),
        optional(param("nil-pick.armed")),
        optional(param("nil-pick.spot"))
      )
    );
    const actFn = world.runtime.functions.register(4792, "nil-pick-act", false, { exec: () => NIL_VALUE }, args);
    act = new BrainTileActuatorDef("nil-pick-act", mkActionDescriptor("actuator", actFn));
    const probeFn = world.runtime.functions.register(4793, "nil-pick-probe", false, { exec: () => NIL_VALUE }, args);
    probe = new BrainTileSensorDef("nil-pick-probe", mkActionDescriptor("sensor", probeFn, CoreTypeIds.Boolean), {
      headOnly: true,
    });
    for (const tile of [act, probe]) world.edit.tiles.registerTileDef(tile);
    const maybeType = world.runtime.types.addNullableType(CoreTypeIds.Number);
    anything = new BrainTileVariableDef("nil-pick.anything", "anything", CoreTypeIds.Any, "nil-pick-var-anything");
    maybe = new BrainTileVariableDef("nil-pick.maybe", "maybe", maybeType, "nil-pick-var-maybe");
    anyWord = new BrainTileParameterDef("nil-pick.any", CoreTypeIds.Any);
    nilWord = new BrainTileParameterDef("nil-pick.none", CoreTypeIds.Nil);
    maybeWord = new BrainTileParameterDef("nil-pick.maybe", maybeType);
    const anonAny = new BrainTileParameterDef("nil-pick.anon-any", CoreTypeIds.Any, { hidden: true });
    const anonMaybe = new BrainTileParameterDef("nil-pick.anon-maybe", maybeType, { hidden: true });
    for (const tile of [anything, maybe, anyWord, nilWord, maybeWord, anonAny, anonMaybe]) {
      world.edit.tiles.registerTileDef(tile);
    }
    const actAnyFn = world.runtime.functions.register(
      4794,
      "nil-pick-act-any",
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(bag(optional(param("nil-pick.anon-any", { anonymous: true })), optional(param("nil-pick.any"))))
    );
    actAny = new BrainTileActuatorDef("nil-pick-act-any", mkActionDescriptor("actuator", actAnyFn));
    const actMaybeFn = world.runtime.functions.register(
      4795,
      "nil-pick-act-maybe",
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(
        bag(
          optional(param("nil-pick.anon-maybe", { anonymous: true })),
          optional(param("nil-pick.maybe")),
          optional(param("nil-pick.none"))
        )
      )
    );
    actMaybe = new BrainTileActuatorDef("nil-pick-act-maybe", mkActionDescriptor("actuator", actMaybeFn));
    for (const tile of [actAny, actMaybe]) world.edit.tiles.registerTileDef(tile);
    nil = world.edit.tiles
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Nil)!;
    const op = (id: string) => world.edit.tiles.get(mkOperatorTileId(id))!;
    equalTo = op(CoreOpId.EqualTo);
    notEqualTo = op(CoreOpId.NotEqualTo);
    add = op(CoreOpId.Add);
    lessThan = op(CoreOpId.LessThan);
    greaterThan = op(CoreOpId.GreaterThan);
    and = op(CoreOpId.And);
    assign = op(CoreOpId.Assign);
    negate = op(CoreOpId.Negate);
    not = op(CoreOpId.Not);
    openParen = world.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    closeParen = world.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  });

  /**
   * Every tile offered on `side` after `tiles`, or in place of the tile at
   * `positionIndex`, drawn from `catalog`.
   */
  function offered(
    side: RuleSide,
    tiles: IBrainTileDef[],
    positionIndex?: number,
    catalog: ITileCatalog = world.edit.tiles
  ): IBrainTileDef[] {
    const context = buildInsertionContext({
      side,
      existingTiles: List.from(tiles),
      positionIndex,
    });
    const result = suggestTiles(context, List.from<ITileCatalog>([catalog]), world);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((suggestion) => suggestion.tileDef);
  }

  /**
   * How many times the nil literal's tile id is offered on `side` after
   * `tiles`, or in place of the tile at `positionIndex`.
   */
  function nilOfferCount(side: RuleSide, tiles: IBrainTileDef[], positionIndex?: number): number {
    return offered(side, tiles, positionIndex).filter((tile) => tile.tileId === nil.tileId).length;
  }

  /** A catalog holding every tile of the fixture, with the nil literal swapped for one built with `opts`. */
  function catalogWithNil(opts: { hidden?: boolean; deprecated?: boolean; placement?: TilePlacement }): ITileCatalog {
    const catalog = new TileCatalog();
    for (const tile of world.edit.tiles.getAll().toArray()) {
      if (tile.tileId !== nil.tileId) catalog.add(tile);
    }
    catalog.add(new BrainTileLiteralDef(CoreTypeIds.Nil, undefined, { persist: false, ...opts }, world));
    return catalog;
  }

  test("an open bare value slot of an actuator or a sensor offers the nil literal", () => {
    assert.ok(offered(RuleSide.Do, [act]).includes(nil), "after the actuator's own tile");
    assert.ok(offered(RuleSide.When, [probe]).includes(nil), "after the sensor's own tile");
  });

  test("directly after a parameter word the nil literal is offered, whatever the word's type", () => {
    for (const [name, word] of [
      ["a Number word", speed],
      ["a String word", label],
      ["a Boolean word", armed],
      ["a struct-typed word", spot],
    ] as const) {
      assert.ok(offered(RuleSide.Do, [act, word]).includes(nil), `${name} of an actuator`);
      assert.ok(offered(RuleSide.When, [probe, word]).includes(nil), `${name} of a sensor`);
    }
  });

  test("after a parameter word the nil literal closes, the call's open bare value slot offers its value tiles", () => {
    const after = offered(RuleSide.Do, [act, speed, nil]);
    assert.ok(after.includes(seven), "a Number value fills the bare slot");
    assert.ok(after.includes(nil), "the nil literal fills the bare slot");
  });

  test("in place of the tile that is an argument's whole value, the nil literal is offered", () => {
    for (const [name, side, tiles, index] of [
      ["an actuator's bare value", RuleSide.Do, [act, seven], 1],
      ["an actuator's parameter value", RuleSide.Do, [act, speed, seven], 2],
      ["a sensor's bare value", RuleSide.When, [probe, seven], 1],
      ["a sensor's parameter value", RuleSide.When, [probe, label, text], 2],
    ] as const) {
      assert.ok(offered(side, [...tiles], index).includes(nil), name);
    }
  });

  test("the right operand of equal-to and of not-equal-to offers the nil literal", () => {
    for (const [name, left] of [
      ["a Number left operand", seven],
      ["a String left operand", text],
    ] as const) {
      for (const operator of [equalTo, notEqualTo]) {
        assert.ok(offered(RuleSide.When, [left, operator]).includes(nil), `${name}, ${operator.tileId}`);
      }
    }
  });

  test("the right operand of an equality in a sensor's argument value or on its result offers the nil literal", () => {
    assert.ok(
      offered(RuleSide.When, [probe, armed, openParen, yes, equalTo]).includes(nil),
      "an equality in a parenthesized parameter value"
    );
    assert.ok(offered(RuleSide.When, [not, probe, seven, equalTo]).includes(nil), "an equality on a negated call");
  });

  test("an open paren that starts an argument value offers the nil literal as the group's content", () => {
    assert.ok(offered(RuleSide.Do, [act, openParen]).includes(nil), "a bare value");
    assert.ok(offered(RuleSide.Do, [act, speed, openParen]).includes(nil), "a parameter value");
  });

  test("in place of the whole content of a parenthesized argument value, the nil literal is offered", () => {
    assert.ok(offered(RuleSide.Do, [act, speed, openParen, seven, closeParen], 3).includes(nil));
  });

  test("the nil literal is offered once where more than one path offers it", () => {
    assert.equal(nilOfferCount(RuleSide.When, [nil, equalTo]), 1, "the right operand of nil equal-to");
    assert.equal(nilOfferCount(RuleSide.When, [blank, equalTo]), 1, "the right operand of a nil variable equal-to");
    assert.equal(
      nilOfferCount(RuleSide.When, [blank, equalTo, blank], 2),
      1,
      "in place of the right operand of a nil variable equal-to"
    );
    assert.equal(nilOfferCount(RuleSide.Do, [blank, assign]), 1, "the value of an assignment to a nil variable");
    assert.equal(
      nilOfferCount(RuleSide.Do, [blank, assign, nil], 2),
      1,
      "in place of the value of an assignment to a nil variable"
    );
  });

  test("an argument position whose type is Any, the nil type or nullable offers the nil literal once", () => {
    for (const [name, tiles] of [
      ["an open bare Any slot", [actAny]],
      ["after an Any-typed parameter word", [actAny, anyWord]],
      ["an open bare nullable slot", [actMaybe]],
      ["after a nullable parameter word", [actMaybe, maybeWord]],
      ["after a nil-typed parameter word", [actMaybe, nilWord]],
    ] as const) {
      assert.equal(nilOfferCount(RuleSide.Do, [...tiles]), 1, name);
    }
  });

  test("a hidden or deprecated nil literal, or one its placement keeps off the side, is not offered", () => {
    for (const [name, opts] of [
      ["hidden", { hidden: true }],
      ["deprecated", { deprecated: true }],
      ["placed on the WHEN side only", { placement: TilePlacement.WhenSide }],
    ] as const) {
      const catalog = catalogWithNil(opts);
      for (const [where, tiles] of [
        ["an open bare value slot", [act]],
        ["after a parameter word", [act, speed]],
        ["an assignment's value", [count, assign]],
      ] as const) {
        assert.ok(
          !offered(RuleSide.Do, [...tiles], undefined, catalog).some((tile) => tile.tileId === nil.tileId),
          `${name}, ${where}`
        );
      }
    }
  });

  test("in place of the right operand of equal-to and of not-equal-to, the nil literal is offered", () => {
    for (const [name, left] of [
      ["a Number left operand", seven],
      ["a String left operand", text],
    ] as const) {
      for (const operator of [equalTo, notEqualTo]) {
        assert.ok(offered(RuleSide.When, [left, operator, left], 2).includes(nil), `${name}, ${operator.tileId}`);
      }
    }
  });

  test("the value of an assignment offers the nil literal, whatever the target's type", () => {
    for (const [name, target, value] of [
      ["a Number variable", [count], seven],
      ["a struct variable", [place], place],
      ["a field", [place, placeX], seven],
    ] as const) {
      assert.ok(offered(RuleSide.Do, [...target, assign]).includes(nil), `${name}, at append`);
      assert.ok(
        offered(RuleSide.Do, [...target, assign, value], target.length + 1).includes(nil),
        `${name}, in place of the value`
      );
    }
  });

  test("the operand of an operator with no overload taking nil there does not offer the nil literal", () => {
    for (const [name, side, tiles, index] of [
      ["the right operand of an arithmetic operator", RuleSide.When, [seven, add], undefined],
      ["the right operand of less than", RuleSide.When, [seven, lessThan], undefined],
      ["the right operand of greater than", RuleSide.When, [seven, greaterThan], undefined],
      ["the right operand of an arithmetic operator after the nil literal", RuleSide.When, [nil, add], undefined],
      [
        "in place of the right operand of an arithmetic operator after a nil variable",
        RuleSide.When,
        [blank, add, seven],
        2,
      ],
      ["in place of the operand of a prefix operator", RuleSide.When, [negate, seven], 1],
      [
        "the right operand of an arithmetic operator in an assignment's value",
        RuleSide.Do,
        [count, assign, seven, add],
        undefined,
      ],
      [
        "in place of the right operand of an arithmetic operator in an assignment's value",
        RuleSide.Do,
        [count, assign, seven, add, seven],
        4,
      ],
      [
        "the right operand of an arithmetic operator in an argument's value",
        RuleSide.Do,
        [act, speed, seven, add],
        undefined,
      ],
    ] as const) {
      assert.ok(!offered(side, [...tiles], index).includes(nil), name);
    }
  });

  test("the right operand of a logical operator offers the nil literal, which equal-to with nil makes a Boolean", () => {
    // AND takes no nil on the right, but `nil equal to nil` binds tighter than AND and gives the Boolean it takes.
    assert.ok(offered(RuleSide.When, [yes, and]).includes(nil), "true AND: the nil literal");
    assert.ok(offered(RuleSide.When, [yes, and]).includes(seven), "true AND: 7 beside it");
    const placed = [yes, and, nil];
    assert.deepEqual(
      offered(RuleSide.When, placed)
        .filter((tile) => tile.kind === "operator")
        .map((tile) => tile.tileId)
        .sort(),
      [equalTo.tileId, notEqualTo.tileId].sort(),
      "true AND nil: equal-to and not-equal-to"
    );
    assert.ok(offered(RuleSide.When, [...placed, equalTo]).includes(nil), "true AND nil equal to: the nil literal");
    const result = parseRule(
      List.from([...placed, equalTo, nil]),
      List.empty<IBrainTileDef>(),
      List.from<ITileCatalog>([world.edit.tiles]),
      world.shared.conversions,
      world.runtime.types,
      world.app.localizer
    );
    const clean =
      result.whenParseResult.diags.size() === 0 &&
      result.typeInfo.diags.toArray().every((diag) => diag.code === TypeDiagCode.DataTypeConverted);
    assert.ok(clean, "true AND nil equal to nil accepted");
  });

  test("the operand of a prefix operator does not offer the nil literal, at append and in place of the operand, through a group or a second prefix operator too", () => {
    for (const [name, tiles, index] of [
      ["after not", [not], undefined],
      ["after negative", [negate], undefined],
      ["in place of the operand of not", [not, yes], 1],
      ["after not and an open paren", [not, openParen], undefined],
      ["in place of the grouped operand of not", [not, openParen, yes, closeParen], 2],
      ["in place of the operand of not inside a group", [openParen, not, yes, closeParen], 2],
      ["in place of the operand of a second not", [not, not, yes], 2],
    ] as const) {
      assert.ok(!offered(RuleSide.When, [...tiles], index).includes(nil), name);
    }
  });

  test("the operand of a prefix operator in an argument's value or an assignment's value does not offer the nil literal", () => {
    for (const [name, tiles, index] of [
      ["after not in an argument's value", [act, armed, not], undefined],
      ["in place of the operand of not in an argument's value", [act, armed, not, yes], 3],
      ["after not in an assignment's value", [ready, assign, not], undefined],
      ["in place of the operand of not in an assignment's value", [ready, assign, not, yes], 3],
      ["after negative in an assignment's value", [count, assign, negate], undefined],
      ["in place of the operand of negative in an assignment's value", [count, assign, negate, seven], 3],
    ] as const) {
      assert.ok(!offered(RuleSide.Do, [...tiles], index).includes(nil), name);
    }
  });

  test("the right operand of equal-to or not-equal-to does not offer the nil literal when no overload takes nil for the left operand's type", () => {
    for (const [name, left] of [
      ["a struct left operand", place],
      ["an Any-typed left operand", anything],
      ["a nullable left operand", maybe],
    ] as const) {
      for (const operator of [equalTo, notEqualTo]) {
        assert.ok(!offered(RuleSide.When, [left, operator]).includes(nil), `${name}, ${operator.tileId}, at append`);
        assert.ok(
          !offered(RuleSide.When, [left, operator, left], 2).includes(nil),
          `${name}, ${operator.tileId}, in place of the right operand`
        );
      }
    }
  });

  test("in a group after less-than, the nil literal is offered and equal-to with nil makes the Boolean less-than compares", () => {
    // Number has no less-than overload with nil on the right, but inside the group `nil equal to nil` binds before the
    // group closes and gives a Boolean, which converts to the Number less-than compares.
    const placed: IBrainTileDef[] = [seven, lessThan, openParen];
    assert.ok(offered(RuleSide.When, placed).includes(seven), "7 less than (: 7");
    for (const step of [nil, equalTo, nil, closeParen]) {
      const ids = placed.map((tile) => tile.tileId).join(" ");
      assert.ok(offered(RuleSide.When, placed).includes(step), `${step.tileId} offered after ${ids}`);
      placed.push(step);
    }
    const result = parseRule(
      List.from(placed),
      List.empty<IBrainTileDef>(),
      List.from<ITileCatalog>([world.edit.tiles]),
      world.shared.conversions,
      world.runtime.types,
      world.app.localizer
    );
    const clean =
      result.whenParseResult.diags.size() === 0 &&
      result.typeInfo.diags.toArray().every((diag) => diag.code === TypeDiagCode.DataTypeConverted);
    assert.ok(clean, "7 less than ( nil equal to nil ) accepted");
  });

  test("an empty side offers the nil literal", () => {
    assert.ok(offered(RuleSide.When, []).includes(nil), "an empty WHEN side");
    assert.ok(offered(RuleSide.Do, []).includes(nil), "an empty DO side");
  });
});

describe("Append over open calls", () => {
  let world: BrainServices;
  let speed: BrainTileParameterDef;
  let period: BrainTileParameterDef;
  let reach: BrainTileParameterDef;
  let forward: BrainTileModifierDef;
  let left: BrainTileModifierDef;
  let soft: BrainTileModifierDef;
  /** Inline Number sensor taking an optional `period`. */
  let wave: BrainTileSensorDef;
  /** `wave` whose `period` declares `optionalValue`. */
  let waveOV: BrainTileSensorDef;
  /** Inline Number sensor taking an optional bare Number. */
  let jitter: BrainTileSensorDef;
  /** Inline Number sensor requiring `period`. */
  let crest: BrainTileSensorDef;
  /** Inline sensor reading a spot struct, taking an optional bare Number. */
  let locate: BrainTileSensorDef;
  /** Inline sensor reading a blob struct, taking an optional bare Number. */
  let weigh: BrainTileSensorDef;
  /** Inline sensor reading a blob struct, taking an optional bare blob struct. */
  let place: BrainTileSensorDef;
  /** Inline Number sensor taking an optional bare Number, `reach` and `soft`. */
  let tally: BrainTileSensorDef;
  /** Head-only Boolean sensor taking an optional bare Number, `reach` and `soft`. */
  let sweep: BrainTileSensorDef;
  /** Actuator taking a required bare Number, an optional bare Number and `left`. */
  let spin: BrainTileActuatorDef;
  /** Actuator taking an optional `speed`, `forward` and an optional `period`. */
  let move: BrainTileActuatorDef;
  /** Actuator taking an optional `reach` and `soft`. */
  let glide: BrainTileActuatorDef;
  /** Actuator taking an optional bare String and `soft`. */
  let say: BrainTileActuatorDef;
  /** Inline sensor reading a spot struct, taking an optional bare Number, `reach` and `soft`. */
  let gauge: BrainTileSensorDef;
  /** Inline Number sensor taking an optional bare Buffer and `soft`. */
  let relay: BrainTileSensorDef;
  /** Variable of a struct with a registered conversion to Buffer. */
  let sig: BrainTileVariableDef;
  /** Inline Number sensor: once its `left` is placed, a `conditional` item of its bag requires `period`. */
  let cond: BrainTileSensorDef;
  /** Inline Number sensor: a `seq` of `left` and a `conditional` requiring `period` once `left` is placed. */
  let condSeq: BrainTileSensorDef;
  /**
   * Inline Number sensor: a bag of an optional `left` and a `conditional`
   * requiring `soft` once `left` is placed, else `forward`.
   */
  let condElse: BrainTileSensorDef;
  let seven: BrainTileLiteralDef;
  let hello: BrainTileLiteralDef;
  /** Variable of the spot struct. */
  let pos: BrainTileVariableDef;
  /** Accessor of the spot's Number field. */
  let x: BrainTileAccessorDef;
  /** Accessor of the spot's field of a struct no accessor reads. */
  let inner: BrainTileAccessorDef;
  let not: IBrainTileDef;
  let negate: IBrainTileDef;
  let add: IBrainTileDef;
  let greaterThan: IBrainTileDef;
  let equalTo: IBrainTileDef;
  let and: IBrainTileDef;
  let assign: IBrainTileDef;
  let openParen: IBrainTileDef;
  let closeParen: IBrainTileDef;

  before(() => {
    world = __test__removeCoreValueShapers(__test__createBrainServices());
    const types = world.runtime.types;
    const blobTypeId = types.addStructType("OpenCallsBlob", {
      atomId: 20601,
      fields: List.from([{ name: "n", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    const spotTypeId = types.addStructType("OpenCallsSpot", {
      atomId: 20602,
      fields: List.from([
        { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 },
        { name: "inner", typeId: blobTypeId, fieldIndex: 1 },
      ]),
    });
    speed = new BrainTileParameterDef("open-calls.speed", CoreTypeIds.Number);
    period = new BrainTileParameterDef("open-calls.period", CoreTypeIds.Number);
    reach = new BrainTileParameterDef("open-calls.reach", CoreTypeIds.Number);
    forward = new BrainTileModifierDef("open-calls.forward");
    left = new BrainTileModifierDef("open-calls.left");
    soft = new BrainTileModifierDef("open-calls.soft");
    seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
    hello = new BrainTileLiteralDef(CoreTypeIds.String, "hello", {}, world);
    pos = new BrainTileVariableDef(mkVariableTileId("open-calls-pos"), "pos", spotTypeId, "open-calls-pos");
    x = new BrainTileAccessorDef(spotTypeId, "x", CoreTypeIds.Number);
    inner = new BrainTileAccessorDef(spotTypeId, "inner", blobTypeId);

    let nextFnId = 4800;
    const entry = (name: string, callSpec: Parameters<typeof mkCallDef>[0]) =>
      world.runtime.functions.register(nextFnId++, name, false, { exec: () => NIL_VALUE }, mkCallDef(callSpec));
    const anonNumber = () => param(CoreParameterId.AnonymousNumber, { anonymous: true });
    const inlineSensor = (name: string, callSpec: Parameters<typeof mkCallDef>[0], outputType = CoreTypeIds.Number) =>
      new BrainTileSensorDef(name, mkActionDescriptor("sensor", entry(name, callSpec), outputType));
    const reachSoftSensor = (name: string, outputType: string, inline: boolean) =>
      new BrainTileSensorDef(
        name,
        mkActionDescriptor(
          "sensor",
          entry(
            name,
            bag(optional(anonNumber()), optional(param("open-calls.reach")), optional(mod("open-calls.soft")))
          ),
          outputType
        ),
        { headOnly: !inline }
      );
    const actuator = (name: string, callSpec: Parameters<typeof mkCallDef>[0]) =>
      new BrainTileActuatorDef(name, mkActionDescriptor("actuator", entry(name, callSpec)));

    wave = inlineSensor("open-calls-wave", bag(optional(param("open-calls.period"))));
    waveOV = inlineSensor("open-calls-wave-ov", bag(optional(param("open-calls.period", { optionalValue: true }))));
    jitter = inlineSensor("open-calls-jitter", bag(optional(anonNumber())));
    crest = inlineSensor("open-calls-crest", bag(param("open-calls.period", { required: true })));
    locate = inlineSensor("open-calls-locate", bag(optional(anonNumber())), spotTypeId);
    const blob = new BrainTileParameterDef("open-calls.blob", blobTypeId, { hidden: true });
    world.edit.tiles.registerTileDef(blob);
    weigh = inlineSensor("open-calls-weigh", bag(optional(anonNumber())), blobTypeId);
    place = inlineSensor("open-calls-place", bag(optional(param("open-calls.blob", { anonymous: true }))), blobTypeId);
    tally = reachSoftSensor("open-calls-tally", CoreTypeIds.Number, true);
    sweep = reachSoftSensor("open-calls-sweep", CoreTypeIds.Boolean, false);
    spin = actuator(
      "open-calls-spin",
      bag(
        param(CoreParameterId.AnonymousNumber, { name: "speed", required: true, anonymous: true }),
        optional(param(CoreParameterId.AnonymousNumber, { name: "seconds", anonymous: true })),
        optional(mod("open-calls.left"))
      )
    );
    move = actuator(
      "open-calls-move",
      bag(
        optional(param("open-calls.speed")),
        optional(mod("open-calls.forward")),
        optional(param("open-calls.period"))
      )
    );
    glide = actuator("open-calls-glide", bag(optional(param("open-calls.reach")), optional(mod("open-calls.soft"))));
    say = actuator(
      "open-calls-say",
      bag(optional(param(CoreParameterId.AnonymousString, { anonymous: true })), optional(mod("open-calls.soft")))
    );
    gauge = reachSoftSensor("open-calls-gauge", spotTypeId, true);
    const sigTypeId = types.addStructType("OpenCallsSig", {
      atomId: 20603,
      fields: List.from([{ name: "n", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    world.shared.conversions.register({
      id: 4890,
      fromType: sigTypeId,
      toType: CoreTypeIds.Buffer,
      cost: 2,
      fn: { exec: () => NIL_VALUE },
    });
    sig = new BrainTileVariableDef(mkVariableTileId("open-calls-sig"), "sig", sigTypeId, "open-calls-sig");
    world.edit.tiles.registerTileDef(
      new BrainTileParameterDef("open-calls.buffer", CoreTypeIds.Buffer, { hidden: true })
    );
    relay = inlineSensor(
      "open-calls-relay",
      bag(optional(param("open-calls.buffer", { anonymous: true })), optional(mod("open-calls.soft")))
    );
    const namedLeft = () => ({ ...mod("open-calls.left"), name: "lft" });
    const periodOnceLeft = () => conditional("lft", param("open-calls.period", { required: true }));
    cond = inlineSensor("open-calls-cond", bag(optional(namedLeft()), periodOnceLeft()));
    condSeq = inlineSensor("open-calls-cond-seq", seq(namedLeft(), periodOnceLeft()));
    condElse = inlineSensor(
      "open-calls-cond-else",
      bag(optional(namedLeft()), conditional("lft", mod("open-calls.soft"), mod("open-calls.forward")))
    );
    for (const tile of [
      speed,
      period,
      reach,
      forward,
      left,
      soft,
      seven,
      hello,
      pos,
      x,
      inner,
      wave,
      waveOV,
      jitter,
      crest,
      locate,
      weigh,
      place,
      tally,
      sweep,
      spin,
      move,
      glide,
      say,
      gauge,
      relay,
      sig,
      cond,
      condSeq,
      condElse,
    ]) {
      world.edit.tiles.registerTileDef(tile);
    }
    const op = (id: string) => world.edit.tiles.get(mkOperatorTileId(id))!;
    not = op(CoreOpId.Not);
    negate = op(CoreOpId.Negate);
    add = op(CoreOpId.Add);
    greaterThan = op(CoreOpId.GreaterThan);
    equalTo = op(CoreOpId.EqualTo);
    and = op(CoreOpId.And);
    assign = op(CoreOpId.Assign);
    openParen = world.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    closeParen = world.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  });

  /** The suggestions for a tile appended on `side` after `tiles`. */
  function suggest(side: RuleSide, tiles: IBrainTileDef[]): TileSuggestionResult {
    const context = buildInsertionContext({
      side,
      existingTiles: List.from(tiles),
    });
    return suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
  }

  /** Every tile offered on `side` after `tiles`, exact matches first. */
  function offered(side: RuleSide, tiles: IBrainTileDef[]): IBrainTileDef[] {
    const result = suggest(side, tiles);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((suggestion) => suggestion.tileDef);
  }

  /** The ids of `tiles`, sorted. */
  function ids(tiles: IBrainTileDef[]): string[] {
    return tiles.map((tile) => tile.tileId).sort();
  }

  test("the argument words of every open call are offered, a word two calls take only once", () => {
    const afterInner = offered(RuleSide.When, [sweep, wave]);
    assert.ok(afterInner.includes(period), "the inner call's word");
    assert.ok(afterInner.includes(reach) && afterInner.includes(soft), "the enclosing call's words");

    const afterShared = offered(RuleSide.When, [sweep, tally]);
    assert.equal(afterShared.filter((tile) => tile === reach).length, 1, "a word both calls take");
    assert.equal(afterShared.filter((tile) => tile === soft).length, 1, "a modifier both calls take");
  });

  test("while a call inside it is incomplete, an enclosing call's words are not offered and the incomplete call's own words are", () => {
    const after = offered(RuleSide.Do, [move, speed, crest]);
    assert.ok(after.includes(period), "the incomplete call's required word");
    assert.ok(!after.includes(forward), "no word of the enclosing call");
    assert.ok(!after.includes(add) && !after.includes(greaterThan), "no operator closing the incomplete call");
  });

  test("a bare value goes to the innermost call that takes one, typed by that call", () => {
    const inner = suggest(RuleSide.Do, [say, jitter]);
    assert.ok(listFind(inner.exact, (s) => s.tileDef === seven) !== undefined, "a Number value fits jitter");
    assert.ok(
      listFind(inner.withConversion, (s) => s.tileDef === hello) !== undefined &&
        listFind(inner.exact, (s) => s.tileDef === hello) === undefined,
      "a String value reaches jitter only through a conversion"
    );
    const outer = suggest(RuleSide.Do, [say]);
    assert.ok(listFind(outer.exact, (s) => s.tileDef === hello) !== undefined, "a String value fits say");
  });

  test("a bare value passes a complete call to reach an enclosing taker, and never an incomplete one", () => {
    const afterComplete = offered(RuleSide.Do, [spin, wave]);
    assert.ok(afterComplete.includes(seven) && afterComplete.includes(negate), "spin takes the value");
    const afterIncomplete = offered(RuleSide.Do, [spin, crest]);
    assert.ok(!afterIncomplete.includes(seven) && !afterIncomplete.includes(negate), "crest must get its word first");
  });

  test("nothing is offered that leaves an incomplete call behind", () => {
    assert.deepEqual(ids(offered(RuleSide.When, [seven, greaterThan, crest])), ids([period]));
  });

  test("after an argument value, arithmetic extends the value and a comparison binds where an expression takes it", () => {
    const atRoot = offered(RuleSide.When, [wave, period, seven]);
    assert.ok(atRoot.includes(add) && atRoot.includes(greaterThan), "the side's expression takes the call's result");

    const inSensorValue = offered(RuleSide.When, [sweep, wave, period, seven]);
    assert.ok(inSensorValue.includes(add), "arithmetic extends the inner value");
    assert.ok(inSensorValue.includes(and), "the side's expression takes the Boolean result of sweep at the head");
    assert.ok(!inSensorValue.includes(greaterThan), "a Number comparison fits neither the value nor sweep's result");

    const inGroup = offered(RuleSide.When, [openParen, sweep, wave, period, seven]);
    assert.ok(inGroup.includes(add), "arithmetic extends the inner value");
    assert.ok(inGroup.includes(and) && inGroup.includes(equalTo), "the group takes the Boolean result of sweep");
    assert.ok(!inGroup.includes(greaterThan), "a Number comparison fits neither the value nor sweep's result");

    const asOperand = offered(RuleSide.When, [seven, greaterThan, wave, period, seven]);
    assert.ok(asOperand.includes(add), "arithmetic extends the inner value");
    assert.ok(asOperand.includes(and), "a logical operator takes the comparison's Boolean result");
  });

  test("an operator after a lone word declaring optionalValue takes the call's result, and none follows a word that does not", () => {
    const afterOptional = offered(RuleSide.When, [waveOV, period]);
    assert.ok(afterOptional.includes(add) && afterOptional.includes(greaterThan), "operators take wave's result");
    assert.ok(afterOptional.includes(seven), "a value for the word");

    const afterRequired = offered(RuleSide.When, [wave, period]);
    assert.ok(afterRequired.includes(seven), "a value for the word");
    assert.ok(!afterRequired.includes(add) && !afterRequired.includes(greaterThan), "no operator");
  });

  test("an accessor is typed by where the expression it reads stands", () => {
    assert.deepEqual(ids(offered(RuleSide.Do, [glide, reach, pos])), ids([x]), "a parameter's struct value");
    assert.deepEqual(
      ids(offered(RuleSide.When, [seven, greaterThan, locate])),
      ids([x]),
      "a sensor's struct result standing as a Number right operand"
    );
    const afterValue = offered(RuleSide.When, [seven, greaterThan, locate, seven]);
    assert.ok(!afterValue.includes(x) && !afterValue.includes(inner), "the accessor would read the Number value");
    const atRoot = offered(RuleSide.When, [locate]);
    assert.ok(atRoot.includes(x) && atRoot.includes(inner), "nothing restricts the side's expression");
  });

  test("a call under one or two prefix operators keeps its arguments, and operators take the whole operand", () => {
    for (const lead of [[not], [not, not]]) {
      const after = offered(RuleSide.When, [...lead, sweep, seven]);
      const label = `${lead.length} prefix operator(s)`;
      assert.ok(after.includes(reach) && after.includes(soft), `${label}: sweep's words`);
      assert.ok(after.includes(add), `${label}: arithmetic extends the value`);
      assert.ok(after.includes(and), `${label}: a logical operator takes the Boolean operand`);
      assert.ok(!after.includes(greaterThan), `${label}: a Number comparison fits nothing`);
    }
  });

  test("an unclosed group bounds the open calls, and a closed one closes the calls inside it", () => {
    const inside = offered(RuleSide.Do, [move, speed, openParen, wave]);
    assert.ok(inside.includes(period) && inside.includes(closeParen), "wave's word and the close paren");
    assert.ok(!inside.includes(forward), "no word of the call outside the group");

    const after = offered(RuleSide.Do, [move, speed, openParen, wave, closeParen]);
    assert.ok(after.includes(forward), "the enclosing call takes its words again");
    assert.ok(!after.includes(closeParen), "no group is open");
  });

  test("the close paren is offered when every call inside the open group is complete", () => {
    assert.ok(offered(RuleSide.When, [openParen, sweep, seven]).includes(closeParen), "a complete call");
    assert.ok(offered(RuleSide.When, [openParen, waveOV, period]).includes(closeParen), "an optional word's call");
    assert.ok(!offered(RuleSide.When, [openParen, crest]).includes(closeParen), "a call missing a required word");
    assert.ok(!offered(RuleSide.When, [openParen, wave, period]).includes(closeParen), "a word awaiting its value");
    assert.ok(
      !offered(RuleSide.Do, [move, speed, openParen, openParen, seven, closeParen, forward]).includes(closeParen),
      "a group an argument word ended is not open at the end"
    );
    assert.ok(
      offered(RuleSide.When, [openParen, openParen, seven, closeParen]).includes(closeParen),
      "a closed group in an open one"
    );
    assert.ok(!offered(RuleSide.When, [openParen, seven, closeParen]).includes(closeParen), "a balanced side");
  });

  test("a struct value waiting for its accessor gates every other tile", () => {
    assert.deepEqual(ids(offered(RuleSide.When, [not, sweep, pos])), ids([x]), "a bare value");
    assert.deepEqual(ids(offered(RuleSide.Do, [glide, reach, pos])), ids([x]), "a parameter's value");
    assert.ok(!offered(RuleSide.Do, [glide, reach, pos]).includes(assign), "no assignment to the variable");
  });

  test("a call that no appended tile can complete leaves nothing to offer", () => {
    assert.deepEqual(ids(offered(RuleSide.Do, [move, speed, crest, forward])), [], "closed by a word");
    assert.deepEqual(ids(offered(RuleSide.When, [openParen, crest, closeParen])), [], "closed by a parenthesis");
    assert.deepEqual(ids(offered(RuleSide.Do, [move, speed, wave, period, forward])), [], "a nested lone word");
  });

  test("a prefix operator follows a complete value where a call has a free bare slot", () => {
    assert.ok(offered(RuleSide.Do, [spin, seven]).includes(negate), "spin's second bare value");
    assert.ok(!offered(RuleSide.Do, [spin, seven, seven]).includes(negate), "no bare slot is left");
  });

  test("a complete call with a free argument slot takes operators and accessors on its result beside its own bare value", () => {
    const afterCall = offered(RuleSide.When, [jitter]);
    assert.ok(afterCall.includes(add) && afterCall.includes(greaterThan), "operators take jitter's result");
    assert.ok(afterCall.includes(seven), "jitter's bare value");
    const afterStructCall = offered(RuleSide.When, [locate]);
    assert.ok(afterStructCall.includes(x), "an accessor reads locate's struct result");
    assert.ok(afterStructCall.includes(seven), "locate's bare value");
    assert.ok(offered(RuleSide.When, [jitter, seven]).includes(greaterThan), "a comparison after jitter's value");
    assert.ok(offered(RuleSide.When, [openParen, sweep]).includes(and), "an open group takes sweep's result");
  });

  test("a bare value of a nested call takes values, prefix operators, the open paren and nil, and no head-only sensor", () => {
    const after = offered(RuleSide.When, [sweep, tally]);
    assert.ok(after.includes(seven) && after.includes(negate) && after.includes(openParen), "a value start for tally");
    assert.ok(after.includes(jitter) && after.includes(tally), "an inline sensor begins the value");
    assert.ok(!after.includes(sweep), "a head-only sensor is not offered off the head");
    assert.ok(
      offered(RuleSide.Do, [spin, openParen, jitter]).some(
        (tile) => tile.kind === "literal" && tile !== seven && tile !== hello
      ),
      "the nil literal starts jitter's value inside the group"
    );
  });

  test("a struct value that converts to its slot's type leaves its call complete", () => {
    const asOperand = offered(RuleSide.When, [seven, add, relay, sig]);
    assert.ok(asOperand.includes(soft), "relay's own modifier");
    assert.ok(asOperand.includes(greaterThan), "a comparison takes the sum");
    assert.ok(offered(RuleSide.When, [openParen, relay, sig]).includes(closeParen), "the group closes");
    assert.ok(offered(RuleSide.When, [sweep, relay, sig]).includes(reach), "the enclosing call's word");
    assert.ok(offered(RuleSide.Do, [spin, relay, sig]).includes(left), "the enclosing actuator's modifier");

    const context = buildInsertionContext({
      side: RuleSide.When,
      existingTiles: List.from<IBrainTileDef>([relay, sig, soft]),
      positionIndex: 2,
    });
    const inPlaceOfWord = suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
    assert.ok(
      listFind(inPlaceOfWord.exact, (suggestion) => suggestion.tileDef === soft) !== undefined,
      "in place of the modifier, the modifier"
    );
  });

  test("a struct-valued call waiting for its accessor keeps the argument tiles after which an accessor can read it", () => {
    const inGroup = offered(RuleSide.When, [sweep, openParen, locate]);
    assert.ok(inGroup.includes(x), "the accessor");
    assert.ok(inGroup.includes(seven) && inGroup.includes(negate), "locate's bare value, then the group closes");
    assert.ok(inGroup.includes(closeParen), "the group closes before the accessor");
    assert.ok(!inGroup.includes(add) && !inGroup.includes(reach), "nothing takes the struct without an accessor");

    const endedByWord = offered(RuleSide.When, [sweep, gauge]);
    assert.ok(endedByWord.includes(x), "the accessor");
    assert.ok(endedByWord.includes(soft) && endedByWord.includes(reach), "gauge's words");
    assert.ok(endedByWord.includes(seven), "gauge's bare value, while soft can end the call afterwards");
    assert.ok(!endedByWord.includes(closeParen) && !endedByWord.includes(and), "no group and no operator");

    assert.deepEqual(ids(offered(RuleSide.When, [sweep, gauge, soft])), ids([x]), "no word is left to end gauge");
    assert.deepEqual(ids(offered(RuleSide.When, [seven, greaterThan, locate])), ids([x]), "locate has no word");
  });

  test("a struct value that is a group's whole content waits for its accessor or the closing parenthesis", () => {
    assert.deepEqual(ids(offered(RuleSide.When, [sweep, openParen, pos])), ids([x, closeParen]));
    assert.deepEqual(
      ids(offered(RuleSide.When, [sweep, openParen, seven, add, pos])),
      ids([x]),
      "an operand of the group's content waits for its accessor alone"
    );
  });

  test("the assignment operator is offered only where it extends an expression outside every argument value", () => {
    const count = new BrainTileVariableDef(
      mkVariableTileId("open-calls-count"),
      "count",
      CoreTypeIds.Number,
      "open-calls-count"
    );
    const bare = offered(RuleSide.Do, [spin, count]);
    assert.ok(bare.includes(add) && !bare.includes(assign), "a bare value takes arithmetic and no assignment");
    assert.ok(!offered(RuleSide.Do, [glide, reach, count]).includes(assign), "a parameter's value");
    const grouped = offered(RuleSide.Do, [spin, openParen, count]);
    assert.ok(grouped.includes(add) && !grouped.includes(assign), "a group inside a bare value");
    assert.ok(offered(RuleSide.Do, [count]).includes(assign), "the side's expression");
    assert.ok(offered(RuleSide.Do, [openParen, count]).includes(assign), "a group at the side's root");
  });

  test("a closed call is left behind incomplete only where the parser reports it so", () => {
    // The conditional item of cond's bag requires period once left is placed,
    // and with no left it has no branch to require anything.
    assert.deepEqual(ids(offered(RuleSide.When, [openParen, cond, left, closeParen])), [], "the bag fails");
    assert.deepEqual(
      ids(offered(RuleSide.When, [seven, add, cond, left, greaterThan, seven])),
      [],
      "the comparison closed cond without its period"
    );
    assert.ok(offered(RuleSide.When, [openParen, cond, closeParen]).includes(add), "cond without left is complete");
    assert.ok(
      offered(RuleSide.When, [openParen, cond, left, period, seven, closeParen]).includes(add),
      "cond with left and period is complete"
    );

    assert.deepEqual(ids(offered(RuleSide.When, [openParen, condSeq, left, closeParen])), [], "the sequence fails");
    assert.deepEqual(
      ids(offered(RuleSide.When, [seven, add, condSeq, left, greaterThan, seven])),
      [],
      "the comparison closed condSeq without its period"
    );
  });

  test("a closed call whose conditional matched its else word before the condition's word keeps the else branch", () => {
    // The parser matches forward against the conditional while left is unplaced,
    // so the conditional takes its else branch and keeps it once left is placed
    // ("The Combinators"): the comparison closes a complete call.
    const keptElse = offered(RuleSide.When, [openParen, condElse, forward, left, greaterThan, seven]);
    assert.ok(keptElse.includes(closeParen), "the group can close");
    assert.ok(keptElse.includes(add), "the comparison's right operand takes arithmetic");
    // With left placed and neither branch's word, the then branch requires soft.
    assert.deepEqual(
      ids(offered(RuleSide.When, [openParen, condElse, left, greaterThan, seven])),
      [],
      "the comparison closed condElse without soft"
    );
  });

  test("an append after the side's surplus offers nothing; replacement and a context of the first expression's tiles do not read it", () => {
    const tiles = [move, speed, seven, spin, seven];
    assert.deepEqual(ids(offered(RuleSide.Do, tiles)), []);
    const parsed = parseBrainTiles(
      List.from<IBrainTileDef>(tiles),
      world.shared.conversions,
      world.runtime.types,
      world.app.localizer
    );
    assert.equal(parsed.exprs.size(), 2, "the parse holds the side's surplus");

    const catalogs = List.from<ITileCatalog>([world.edit.tiles]);
    const replacing = suggestTiles(
      buildInsertionContext({
        side: RuleSide.Do,
        existingTiles: List.from<IBrainTileDef>(tiles),
        positionIndex: 2,
      }),
      catalogs,
      world
    );
    assert.ok(!replacing.exact.isEmpty(), "in place of the first expression's value");
    const byHand = suggestTiles(
      { ruleSide: RuleSide.Do, tilesBefore: List.from<IBrainTileDef>(tiles.slice(0, 3)) },
      catalogs,
      world
    );
    assert.ok(
      byHand.exact.toArray().some((suggestion) => suggestion.tileDef === forward),
      "move's modifier"
    );
  });

  describe("A position inside a side offers what fits after the tiles before it", () => {
    /** Number variable. */
    let count: BrainTileVariableDef;
    let nil: IBrainTileDef;

    before(() => {
      count = new BrainTileVariableDef(mkVariableTileId("prefix-count"), "count", CoreTypeIds.Number, "prefix-count");
      world.edit.tiles.registerTileDef(count);
      nil = world.edit.tiles.find((tile) => tile.kind === "literal" && getTileOutputType(tile) === CoreTypeIds.Nil)!;
    });

    /**
     * Every tile offered on `side` at `positionIndex` of `tiles`, in place of
     * the tile there or before it. Asserts that it is exactly what is offered
     * after the tiles before the position.
     */
    function offeredAt(side: RuleSide, tiles: IBrainTileDef[], positionIndex: number): IBrainTileDef[] {
      const context = buildInsertionContext({
        side,
        existingTiles: List.from(tiles),
        positionIndex,
      });
      const result = suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
      const atPosition = [...result.exact.toArray(), ...result.withConversion.toArray()].map(
        (suggestion) => suggestion.tileDef
      );
      assert.deepEqual(ids(atPosition), ids(offered(side, tiles.slice(0, positionIndex))));
      return atPosition;
    }

    test("the tiles behind the position do not narrow it: a comparison's left operand takes any expression start", () => {
      const front = offeredAt(RuleSide.When, [count, greaterThan, seven], 0);
      assert.ok(front.includes(sweep), "a true/false sensor");
      assert.ok(front.includes(hello), "a String");
    });

    test("in place of an assignment's target, an actuator is offered", () => {
      assert.ok(offeredAt(RuleSide.Do, [count, assign, seven], 0).includes(move));
    });

    test("in front of an actuator, values and actuators are offered", () => {
      const front = offeredAt(RuleSide.Do, [say], 0);
      assert.ok(front.includes(count), "a value");
      assert.ok(front.includes(move), "an actuator");
    });

    test("in place of either parenthesis of a balanced group, what fits after the tiles before it", () => {
      const tiles = [openParen, seven, closeParen];
      const atOpen = offeredAt(RuleSide.When, tiles, 0);
      assert.ok(atOpen.includes(seven) && atOpen.includes(not), "an empty side's expression starts");
      const atClose = offeredAt(RuleSide.When, tiles, 2);
      assert.ok(atClose.includes(closeParen) && atClose.includes(add), "what continues the group's content");
    });

    test("in place of an equality's left operand, the nil literal is offered as on an empty side", () => {
      assert.ok(offeredAt(RuleSide.When, [seven, equalTo, seven], 0).includes(nil));
    });

    test("after tiles holding the side's surplus or a call no tile can complete, nothing is offered", () => {
      assert.deepEqual(ids(offeredAt(RuleSide.Do, [move, speed, seven, spin, seven], 4)), [], "the side's surplus");
      assert.deepEqual(
        ids(offeredAt(RuleSide.When, [seven, add, condSeq, left, greaterThan, seven], 5)),
        [],
        "condSeq closed without its period"
      );
    });

    test("inside nested calls, the argument tiles of every call open in the tiles before the position", () => {
      const inArithmetic = offeredAt(RuleSide.When, [sweep, relay, soft], 2);
      assert.ok(inArithmetic.includes(add), "an arithmetic operator extends sweep's bare value");
      const inGauge = offeredAt(RuleSide.When, [sweep, gauge, x], 2);
      assert.ok(inGauge.includes(soft) && inGauge.includes(reach), "gauge's words");
      assert.ok(inGauge.includes(seven), "gauge's bare value");
      assert.ok(offeredAt(RuleSide.Do, [move, speed, wave, period, forward], 2).includes(waveOV), "speed's value");
    });

    test("in place of the head of a value, an inline sensor is offered although its bare slot cannot take that value", () => {
      assert.ok(offeredAt(RuleSide.When, [seven, add, seven], 0).includes(place));
    });

    test("in place of a lone word another word follows, every argument word of the call is offered", () => {
      const words = offeredAt(RuleSide.Do, [glide, reach, soft], 1);
      assert.ok(words.includes(reach), "the parameter word");
      assert.ok(words.includes(soft), "the modifier word");
    });

    test("inside a balanced group, value starts are offered and the close paren is not", () => {
      const inside = offeredAt(RuleSide.When, [openParen, seven, closeParen], 1);
      assert.ok(inside.includes(seven) && inside.includes(not), "value starts");
      assert.ok(!inside.includes(closeParen), "an empty group does not close");
    });

    test("behind a lone word of a parameter that requires a value and is not the last tile before the position, nothing is offered", () => {
      assert.deepEqual(ids(offeredAt(RuleSide.Do, [move, speed, forward, seven], 3)), []);
    });

    test("behind a stray tile followed by further tiles, nothing is offered", () => {
      // `)` first is an error node no appended tile mends.
      assert.deepEqual(ids(offeredAt(RuleSide.When, [closeParen, seven, seven], 2)), []);
    });

    test("a tile gated on a provider is offered after its only provider's call on the same side, not before it", () => {
      const signal = new BrainTileOutputDef(CoreTypeIds.Number, "prefix-signal", { metadata: { label: "signal" } });
      const beaconFn = world.runtime.functions.register(
        4990,
        "prefix-beacon",
        false,
        { exec: () => NIL_VALUE },
        mkCallDef(bag())
      );
      const beacon = new BrainTileSensorDef(
        "prefix-beacon",
        mkActionDescriptor("sensor", beaconFn, CoreTypeIds.Number),
        {
          providedOutputs: List.from([signal.outputKey]),
        }
      );
      world.edit.tiles.registerTileDef(signal);
      world.edit.tiles.registerTileDef(beacon);
      const offersSignalAt = (positionIndex: number) =>
        offeredAt(RuleSide.When, [beacon, greaterThan, seven], positionIndex).includes(signal);
      assert.ok(!offersSignalAt(0), "in place of the beacon nothing before the position provides the output");
      assert.ok(offersSignalAt(2), "after the beacon's call and an operator the beacon is seen");
    });
  });
});

/**
 * An argument of the `any` type, anonymous or named, takes every value as it
 * is ("Typed Bare Values" of `docs/devs/call-spec-matching.md`): the parser
 * places every value there, and type checking accepts it with no diagnostic
 * and no conversion. The picker offers there, as an exact match at cost 0,
 * every value tile it offers at the start of an argument value (a
 * head-only sensor not among them, invariant 9 of
 * `.github/instructions/tile-suggestions.instructions.md`), and reads a value
 * standing there as complete.
 *
 * That reading holds for the argument's whole value, or the whole value of a
 * group that is the argument's value. A bare value starts in such an argument
 * when the argument a value of a type no argument declares goes to, by its
 * trial, takes every value: outside a choice the parser fills anonymous
 * arguments in declaration order, and inside one the `any` argument lies in
 * every value's exact tier, since it accepts every type. Before an anonymous
 * argument of another type, an `any` argument later in the call adds nothing
 * to the offer.
 * An operand of an operator inside an `any` argument is typed as any other
 * operand there is, by the operator or else by the argument's types matched
 * as types: no value tile has the `any` type, so none is offered by it.
 *
 * The world is core's module with the usage corpus (`__test__usageCorpus`):
 * `collect` takes any number of untyped bare values, whose parameter tile
 * holds `any`; `configure` takes the named parameter `fallback` of the `any`
 * type among its words; `take-number` takes a required bare number. The suite
 * registers beside them:
 *
 * - `hold`: `bag(optional(anon(any)), optional(m(slowly)))`, one bare value of
 *   the `any` type and a modifier;
 * - `any-first`: `bag(optional(choice(anon(any), anon(number))))`, and
 *   `any-last`, the same choice with its options swapped;
 * - `pair-na`: `bag(optional(anon(number)), optional(anon(any)))`, and
 *   `pair-an`, the same bag with its items swapped;
 * - `one-option`: `bag(optional(choice(bag(optional(anon(number)),
 *   optional(anon(any))))))`, the bag of `pair-na` as the one option of a choice;
 * - `insist`: `bag(p(fallback), optional(m(slowly)))`, a required named
 *   parameter of the `any` type, and `need`: `bag(anon(any))`, a required bare
 *   value of that type;
 * - `peek`: an inline Boolean sensor taking one untyped bare value,
 *   `bag(optional(corpus value))`.
 *
 * Operators and the open paren are offered in `exact` as `Unchecked`, as
 * everywhere; the value tiles and the nil literal are `Exact`.
 *
 * Each case also compiles what the picker offers (`assertEveryOfferCompiles`):
 * every tile offered at the prefix leads, within at most two further offered
 * tiles, to a side `parseRule` accepts with no parse diagnostic and no type
 * diagnostic but a conversion (`DataTypeConverted`).
 */
describe("An argument of the any type", () => {
  let world: BrainServices;
  let catalog: ITileCatalog;
  let hold: IBrainTileDef;
  let anyFirst: IBrainTileDef;
  let anyLast: IBrainTileDef;
  let pairNA: IBrainTileDef;
  let pairAN: IBrainTileDef;
  let oneOption: IBrainTileDef;
  let insist: IBrainTileDef;
  let need: IBrainTileDef;
  let peek: IBrainTileDef;
  let collect: IBrainTileDef;
  let configure: IBrainTileDef;
  let fallback: IBrainTileDef;
  let takeNumber: IBrainTileDef;
  let slowly: IBrainTileDef;
  let nil: IBrainTileDef;
  let openParen: IBrainTileDef;
  let closeParen: IBrainTileDef;
  let negate: IBrainTileDef;
  let not: IBrainTileDef;
  /** The struct accessors of the corpus type `Spot`. */
  let spotX: IBrainTileDef;
  let spotY: IBrainTileDef;
  /** The inline sensor reading a `Spot`, and the head-only sensor reading a `Piece`. */
  let stick: IBrainTileDef;
  let nearest: IBrainTileDef;

  /** The corpus literal or variable tile of the value type `name`. */
  const literal = (name: string) => corpus.valueTile(catalog, name, "literal");
  const variable = (name: string) => corpus.valueTile(catalog, name, "variable");

  before(() => {
    world = __test__removeCoreValueShapers(
      createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices
    );
    catalog = world.edit.tiles;
    catalog.registerTileDef(new BrainTileParameterDef("anon.any", CoreTypeIds.Any, { hidden: true }));
    const anonAny = param("anon.any", { anonymous: true });
    const word = (id: string) => `${corpus.prefix}${id}`;
    const actuator = (fnId: number, key: string, spec: BrainActionCallSpec): IBrainTileDef => {
      const fn = world.runtime.functions.register(fnId, word(key), false, { exec: () => VOID_VALUE }, mkCallDef(spec));
      const tile = new BrainTileActuatorDef(word(key), mkActionDescriptor("actuator", fn));
      catalog.registerTileDef(tile);
      return tile;
    };
    hold = actuator(9830, "hold", bag(optional(anonAny), optional(mod(word("slowly")))));
    anyFirst = actuator(9831, "any-first", bag(optional(choice(anonAny, param("anon.number", { anonymous: true })))));
    anyLast = actuator(9832, "any-last", bag(optional(choice(param("anon.number", { anonymous: true }), anonAny))));
    const anonNumber = param("anon.number", { anonymous: true });
    pairNA = actuator(9834, "pair-na", bag(optional(anonNumber), optional(anonAny)));
    pairAN = actuator(9835, "pair-an", bag(optional(anonAny), optional(anonNumber)));
    oneOption = actuator(9836, "one-option", bag(optional(choice(bag(optional(anonNumber), optional(anonAny))))));
    insist = actuator(9837, "insist", bag(param(word("fallback")), optional(mod(word("slowly")))));
    need = actuator(9838, "need", bag(anonAny));
    const peekFn = world.runtime.functions.register(
      9833,
      word("peek"),
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(bag(optional(param(word("value"), { anonymous: true }))))
    );
    peek = new BrainTileSensorDef(word("peek"), mkActionDescriptor("sensor", peekFn, CoreTypeIds.Boolean));
    catalog.registerTileDef(peek);
    const get = (tileId: string): IBrainTileDef => {
      const tile = catalog.get(tileId);
      assert.ok(tile, tileId);
      return tile;
    };
    collect = get(mkActuatorTileId(word("collect")));
    configure = get(mkActuatorTileId(word("configure")));
    takeNumber = get(mkActuatorTileId(word("take-number")));
    fallback = get(mkParameterTileId(word("fallback")));
    slowly = get(mkModifierTileId(word("slowly")));
    stick = get(mkSensorTileId(word("stick")));
    nearest = get(mkSensorTileId(word("nearest")));
    spotX = get(mkAccessorTileId(corpus.typeIdOf("Spot"), "x"));
    spotY = get(mkAccessorTileId(corpus.typeIdOf("Spot"), "y"));
    nil = catalog
      .getAll()
      .toArray()
      .find((t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Nil)!;
    openParen = get(mkControlFlowTileId(CoreControlFlowId.OpenParen));
    closeParen = get(mkControlFlowTileId(CoreControlFlowId.CloseParen));
    negate = get(mkOperatorTileId(CoreOpId.Negate));
    not = get(mkOperatorTileId(CoreOpId.Not));
  });

  /** The picker's offer on `side` after `tiles`. */
  function offer(side: RuleSide, tiles: IBrainTileDef[]): TileSuggestionResult {
    const context = buildInsertionContext({
      side,
      existingTiles: List.from(tiles),
    });
    return suggestTiles(context, List.from<ITileCatalog>([catalog]), world);
  }

  /** The suggestion of `tile` in `result`, from either list, or undefined. */
  function suggestionOf(result: TileSuggestionResult, tile: IBrainTileDef) {
    return [...result.exact.toArray(), ...result.withConversion.toArray()].find(
      (s) => s.tileDef.tileId === tile.tileId
    );
  }

  /**
   * Asserts that `result` offers every kind of value an argument of the `any`
   * type takes: a literal and a variable of a number, a string, a boolean, a
   * buffer, a struct and an enum, an inline sensor and the nil literal as
   * exact matches at cost 0, the open paren in `exact`, and nothing with a
   * conversion.
   */
  function assertOffersEveryValue(result: TileSuggestionResult, where: string): void {
    const values = [
      ...["number", "string", "boolean", "buffer", "Spot", "Phase"].flatMap((name) => [literal(name), variable(name)]),
      stick,
      nil,
    ];
    for (const tile of values) {
      const suggestion = suggestionOf(result, tile);
      assert.ok(suggestion, `${where}: ${tile.tileId} is offered`);
      assert.equal(suggestion.compatibility, TileCompatibility.Exact, `${where}: ${tile.tileId} is exact`);
      assert.equal(suggestion.conversionCost, 0, `${where}: ${tile.tileId} costs nothing`);
    }
    assert.ok(resultContains(result, openParen.tileId), `${where}: the open paren is in exact`);
    assert.equal(result.withConversion.size(), 0, `${where}: nothing needs a conversion`);
  }

  /**
   * Asserts that `result` offers a bare value as the number argument takes it:
   * a number exactly, a string by a conversion, and no buffer and no enum, which
   * no conversion turns into a number.
   */
  function assertOffersANumber(result: TileSuggestionResult, where: string): void {
    for (const tile of [literal("number"), variable("number")]) {
      assert.equal(suggestionOf(result, tile)?.compatibility, TileCompatibility.Exact, `${where}: ${tile.tileId}`);
    }
    for (const tile of [literal("string"), variable("string")]) {
      assert.equal(suggestionOf(result, tile)?.compatibility, TileCompatibility.Conversion, `${where}: ${tile.tileId}`);
    }
    for (const tile of ["buffer", "Phase"].flatMap((name) => [literal(name), variable(name)])) {
      assert.equal(suggestionOf(result, tile), undefined, `${where}: ${tile.tileId} is not offered`);
    }
  }

  /** The tiles `result` offers, each once; a factory tile is left out, since picking one places the tile it makes. */
  function offeredTiles(result: TileSuggestionResult): IBrainTileDef[] {
    const tiles = new Map<string, IBrainTileDef>();
    for (const suggestion of [...result.exact.toArray(), ...result.withConversion.toArray()]) {
      if (suggestion.tileDef.kind !== "factory") tiles.set(suggestion.tileDef.tileId, suggestion.tileDef);
    }
    return [...tiles.values()];
  }

  const compiled = new Map<string, boolean>();

  /**
   * Whether the rule with `tiles` on `side`, a close paren appended for each
   * group they leave open, and nothing on the other side compiles: `parseRule`
   * reports no parse diagnostic and no type diagnostic but `DataTypeConverted`,
   * a conversion type checking records. The close parens are drained as the
   * consistency oracle (`suggestion-compiler-consistency.spec.ts`) drains them.
   */
  function compiles(side: RuleSide, tiles: IBrainTileDef[]): boolean {
    const key = `${side}|${tiles.map((t) => t.tileId).join(";")}`;
    const known = compiled.get(key);
    if (known !== undefined) return known;
    const list = List.from(tiles);
    for (let i = countUnclosedParens(List.from(tiles)); i > 0; i--) list.push(closeParen);
    const empty = List.empty<IBrainTileDef>();
    const result = parseRule(
      side === RuleSide.When ? list : empty,
      side === RuleSide.When ? empty : list,
      List.from<ITileCatalog>([catalog]),
      world.shared.conversions,
      world.runtime.types,
      world.app.localizer
    );
    const clean =
      result.parseResult.diags.size() === 0 &&
      result.typeInfo.diags.toArray().every((diag) => diag.code === TypeDiagCode.DataTypeConverted);
    compiled.set(key, clean);
    return clean;
  }

  /** Whether `tiles` on `side` compile, or do after at most `further` more tiles, each one the picker offers. */
  function reachesCompile(side: RuleSide, tiles: IBrainTileDef[], further: number): boolean {
    if (compiles(side, tiles)) return true;
    if (further === 0) return false;
    const next = offeredTiles(offer(side, tiles)).map((tile) => [...tiles, tile]);
    return next.some((n) => compiles(side, n)) || next.some((n) => reachesCompile(side, n, further - 1));
  }

  /**
   * Asserts that every tile the picker offers on `side` after `tiles` leads to
   * a rule that compiles within at most two further offered tiles (see
   * `reachesCompile`), save the tiles `excluded` holds.
   */
  function assertEveryOfferCompiles(
    side: RuleSide,
    tiles: IBrainTileDef[],
    where: string,
    excluded: (tile: IBrainTileDef) => boolean = () => false
  ): void {
    for (const tile of offeredTiles(offer(side, tiles))) {
      if (excluded(tile)) continue;
      assert.ok(reachesCompile(side, [...tiles, tile], 2), `${where}: ${tile.tileId} leads to a rule that compiles`);
    }
  }

  /** Whether `result` offers a literal or variable value tile of a corpus type, or the inline sensor. */
  function offersAValue(result: TileSuggestionResult): boolean {
    const values = [...corpus.valueTypes.flatMap((name) => [literal(name), variable(name)]), stick];
    return values.some((tile) => suggestionOf(result, tile) !== undefined);
  }

  test("an open anonymous argument of the any type offers every value as an exact match", () => {
    for (const [where, tiles] of [
      ["collect", [collect]],
      ["hold", [hold]],
      ["need, a required bare value", [need]],
    ] as const) {
      assertOffersEveryValue(offer(RuleSide.Do, [...tiles]), where);
      assertEveryOfferCompiles(RuleSide.Do, [...tiles], where);
    }
  });

  test("an empty group that is the whole value of an argument of the any type offers every value", () => {
    assertOffersEveryValue(offer(RuleSide.Do, [hold, openParen]), "hold (");
    assertEveryOfferCompiles(RuleSide.Do, [hold, openParen], "hold (");
  });

  test("a head-only sensor is not offered at the start of a bare value of the any type", () => {
    // Invariant 9: the bare value of a call stands off the head, where a head-only sensor is refused.
    assert.equal(suggestionOf(offer(RuleSide.Do, [collect]), nearest), undefined);
  });

  test("a named parameter of the any type offers every value after its word", () => {
    for (const [where, tiles] of [
      ["configure fallback", [configure, fallback]],
      ["insist fallback, a required parameter", [insist, fallback]],
    ] as const) {
      assertOffersEveryValue(offer(RuleSide.Do, [...tiles]), where);
      assertEveryOfferCompiles(RuleSide.Do, [...tiles], where);
    }
  });

  test("a required named parameter of the any type leaves the call complete after its value", () => {
    const tiles = [insist, fallback, variable("Spot")];
    assert.ok(resultContains(offer(RuleSide.Do, tiles), slowly.tileId), "the call's word is offered");
    assertEveryOfferCompiles(RuleSide.Do, tiles, "insist fallback $Spot");
  });

  test("a struct value in an argument of the any type leaves the call complete", () => {
    const afterBare = offer(RuleSide.Do, [hold, variable("Spot")]);
    assert.ok(resultContains(afterBare, slowly.tileId), "the call's word is offered after a bare struct");
    assertEveryOfferCompiles(RuleSide.Do, [hold, variable("Spot")], "hold $Spot");
    const afterNamed = offer(RuleSide.Do, [configure, fallback, variable("Spot")]);
    assert.ok(
      resultContains(afterNamed, mkParameterTileId(`${corpus.prefix}amount`)),
      "the call's other words are offered after a struct parameter value"
    );
    assertEveryOfferCompiles(RuleSide.Do, [configure, fallback, variable("Spot")], "configure fallback $Spot");
    // Inside an unclosed group the close paren is offered exactly when every call there is complete (invariant 15).
    const grouped = offer(RuleSide.When, [openParen, peek, variable("Spot")]);
    assert.ok(resultContains(grouped, closeParen.tileId), "the group around the sensor can close");
    assertEveryOfferCompiles(RuleSide.When, [openParen, peek, variable("Spot")], "WHEN ( peek $Spot");
  });

  test("every accessor of a struct value standing in an argument of the any type is offered", () => {
    // Every field type fits the argument, so no accessor is held back (invariant 8), and the struct needs none (invariant 6).
    for (const [where, tiles] of [
      ["a bare value", [hold, variable("Spot")]],
      ["a parameter value", [configure, fallback, literal("Spot")]],
      ["a bare value of the any option of a choice", [anyLast, variable("Spot")]],
    ] as const) {
      const result = offer(RuleSide.Do, [...tiles]);
      for (const accessor of [spotX, spotY]) {
        const suggestion = suggestionOf(result, accessor);
        assert.ok(suggestion, `${where}: ${accessor.tileId}`);
        assert.equal(suggestion.compatibility, TileCompatibility.Exact, `${where}: ${accessor.tileId} is exact`);
      }
      assertEveryOfferCompiles(RuleSide.Do, [...tiles], where);
    }
  });

  test("a second value is offered only where the argument repeats", () => {
    assert.ok(offersAValue(offer(RuleSide.Do, [collect, literal("number")])), "collect repeats its value");
    assertOffersEveryValue(offer(RuleSide.Do, [collect, variable("Spot")]), "collect after a struct");
    assert.ok(!offersAValue(offer(RuleSide.Do, [hold, literal("number")])), "hold takes one value");
    assert.ok(!offersAValue(offer(RuleSide.Do, [configure, fallback, literal("string")])), "fallback takes one value");
    for (const [where, tiles] of [
      ["collect 1", [collect, literal("number")]],
      ["collect $Spot", [collect, variable("Spot")]],
      ["hold 1", [hold, literal("number")]],
      ["configure fallback string", [configure, fallback, literal("string")]],
    ] as const) {
      assertEveryOfferCompiles(RuleSide.Do, [...tiles], where);
    }
  });

  test("a typed bare argument before an any argument types the first bare value", () => {
    // Outside a choice the parser fills anonymous arguments in declaration order: the first value fills the number argument.
    assertOffersANumber(offer(RuleSide.Do, [pairNA]), "pair-na");
    assertEveryOfferCompiles(RuleSide.Do, [pairNA], "pair-na");
    // A struct is offered by a conversion, through an accessor reaching a number (Type Compatibility, rule 5).
    assert.equal(
      suggestionOf(offer(RuleSide.Do, [pairNA]), variable("Spot"))?.compatibility,
      TileCompatibility.Conversion
    );
    // The second value fills the `any` argument.
    assertOffersEveryValue(offer(RuleSide.Do, [pairNA, literal("number")]), "pair-na 1");
    assertEveryOfferCompiles(RuleSide.Do, [pairNA, literal("number")], "pair-na 1");
  });

  test("an any argument before a typed bare argument takes the first bare value", () => {
    assertOffersEveryValue(offer(RuleSide.Do, [pairAN]), "pair-an");
    // The parser fills the `any` argument first, so the operand of `negative` stands in the `any` argument, which
    // constrains nothing: the picker offers it as under `negative` at the side's root, a number among it.
    assert.ok(compiles(RuleSide.Do, [pairAN, negate, literal("number")]), "pair-an negative 1");
    assert.ok(suggestionOf(offer(RuleSide.Do, [pairAN, negate]), literal("number")), "pair-an negative: a number");
    assertEveryOfferCompiles(RuleSide.Do, [pairAN], "pair-an");
    // The second value fills the number argument.
    assertOffersANumber(offer(RuleSide.Do, [pairAN, literal("string")]), "pair-an string");
    assertEveryOfferCompiles(RuleSide.Do, [pairAN, literal("string")], "pair-an string");
  });

  test("a one-option choice of a number and an any argument offers every value exactly at its start", () => {
    // Inside the choice every value is in the tier of the `any` argument, which accepts every type.
    assertOffersEveryValue(offer(RuleSide.Do, [oneOption]), "one-option");
    assertEveryOfferCompiles(RuleSide.Do, [oneOption], "one-option");
    // Once a string fills the `any` argument, the picker offers the nil literal and values by a conversion to the
    // number argument left (a string, a boolean, a struct through an accessor), but the parser holds each bare value
    // of the choice to its tier: the tier of the nil literal, a string, a boolean or a struct is the `any` argument
    // alone, which is filled, so the parser turns the value away. A number fills the number argument and compiles.
    const afterString = [oneOption, literal("string")];
    const turnedAway = new Set([
      nil.tileId,
      ...offer(RuleSide.Do, afterString)
        .withConversion.toArray()
        .map((s) => s.tileDef.tileId),
    ]);
    assert.ok(!compiles(RuleSide.Do, [...afterString, nil]), "one-option string nil");
    assert.ok(!compiles(RuleSide.Do, [...afterString, literal("string")]), "one-option string string");
    assertEveryOfferCompiles(RuleSide.Do, afterString, "one-option string", (tile) => turnedAway.has(tile.tileId));
  });

  test("a choice of an any argument and a number argument offers every value exactly, in both orders", () => {
    // The `any` option lies in every value's exact tier, so no value is matched by a conversion to the number option.
    assertOffersEveryValue(offer(RuleSide.Do, [anyFirst]), "any-first");
    assertOffersEveryValue(offer(RuleSide.Do, [anyLast]), "any-last");
    assertEveryOfferCompiles(RuleSide.Do, [anyFirst], "any-first");
    assertEveryOfferCompiles(RuleSide.Do, [anyLast], "any-last");
  });

  test("after its value the choice of an any argument and a number argument takes no other value", () => {
    for (const [where, tiles] of [
      ["any-first after a number, in the any option", [anyFirst, literal("number")]],
      ["any-first after a string, in the any option", [anyFirst, literal("string")]],
      ["any-last after a number, in the number option", [anyLast, literal("number")]],
      ["any-last after a string, in the any option", [anyLast, literal("string")]],
    ] as const) {
      assert.ok(!offersAValue(offer(RuleSide.Do, [...tiles])), where);
      assertEveryOfferCompiles(RuleSide.Do, [...tiles], where);
    }
  });

  test("an argument of the any type in a nested call offers every value", () => {
    // `peek` is the innermost open call with an available bare value; it takes the value, not `take-number`.
    assertOffersEveryValue(offer(RuleSide.Do, [takeNumber, peek]), "take-number peek");
    assertEveryOfferCompiles(RuleSide.Do, [takeNumber, peek], "take-number peek");
    const after = offer(RuleSide.Do, [takeNumber, peek, variable("Spot")]);
    assert.ok(suggestionOf(after, spotX), "the nested struct value takes its accessors");
    assert.ok(!offersAValue(after), "the nested call takes one value and the outer call's value is its result");
    assertEveryOfferCompiles(RuleSide.Do, [takeNumber, peek, variable("Spot")], "take-number peek $Spot");
  });

  test("what is offered behind a prefix operator inside an argument of the any type is what the root offers there", () => {
    // The argument takes every value, so it adds no constraint: the operand of `not` is typed by `not` alone, as
    // under `not` at the root of a side, which offers the value tiles `not` resolves over, through a conversion
    // too, unchecked. A buffer, which no conversion turns into a type `not` takes, is offered at neither.
    assert.ok(compiles(RuleSide.Do, [hold, not, literal("boolean")]), "hold not boolean");
    const valueIds = (result: TileSuggestionResult, keep: (tile: IBrainTileDef) => boolean = () => true) =>
      [...result.exact.toArray(), ...result.withConversion.toArray()]
        .filter((s) => s.tileDef.kind === "literal" || s.tileDef.kind === "variable" || s.tileDef.kind === "sensor")
        .filter((s) => keep(s.tileDef))
        .map((s) => `${s.tileDef.tileId}:${s.compatibility}`)
        .sort();
    // `( not` at the root is the head of the side, where a head-only sensor stands too; inside an argument it does not.
    const atHead = offer(RuleSide.When, [openParen, not]);
    assert.ok(valueIds(atHead, isHeadOnlyTileDef).length > 0, "( not: a head-only sensor");
    const underNotAtRoot = valueIds(atHead, (tile) => !isHeadOnlyTileDef(tile));
    for (const [where, side, tiles] of [
      ["hold ( not", RuleSide.Do, [hold, openParen, not]],
      ["WHEN ( peek not", RuleSide.When, [openParen, peek, not]],
    ] as const) {
      assert.deepEqual(valueIds(offer(side, [...tiles])), underNotAtRoot, where);
    }
    assert.ok(suggestionOf(offer(RuleSide.Do, [hold, not]), literal("boolean")), "hold not: a boolean is offered");
    assert.equal(suggestionOf(offer(RuleSide.Do, [hold, not]), literal("buffer")), undefined, "hold not: no buffer");
    // A struct under `negative` there waits for an accessor, and the accessors whose field `negative` takes are
    // offered.
    for (const [where, side, tiles] of [
      ["hold negative $Spot", RuleSide.Do, [hold, negate, variable("Spot")]],
      ["hold ( negative $Spot", RuleSide.Do, [hold, openParen, negate, variable("Spot")]],
      ["WHEN ( peek negative $Spot", RuleSide.When, [openParen, peek, negate, variable("Spot")]],
      ["configure fallback negative $Spot", RuleSide.Do, [configure, fallback, negate, variable("Spot")]],
    ] as const) {
      assert.ok(suggestionOf(offer(side, [...tiles]), spotX), `${where}: the accessor is offered`);
      assertEveryOfferCompiles(side, [...tiles], where);
    }
  });
});

/**
 * Invariant 7: nothing is offered at a position whose tiles hold a problem
 * their parse tree shows and no appended tile mends -- any error node of their
 * parse but the missing operand at the position, the zero-width node where the
 * next tile goes, and any assignment node inside an argument value. The error
 * node may lie inside a closed group (`( )` holds the error node of its missing
 * expression, `( 1 + )` that of its missing right operand), under an operator,
 * an accessor, a call's argument or a parameter's value, with tiles after it;
 * it may be a stray tile (`)` where no group is open), the surplus of a group
 * that closes, an assignment whose target takes none or is itself an error
 * node, a missing operand before a call's word, or the side's first expression
 * itself. An assignment to a variable inside an argument value is an assignment
 * node, not an error node: the parser keeps it and reports
 * `AssignmentInArgumentValue` beside the tree, at any depth below a bare value
 * or a parameter's value, inside a group or under an operator; outside every
 * argument value the assignment is valid. No value, operator, accessor, word of
 * a call, nil literal or closing parenthesis is offered where the tiles hold
 * either problem. An unclosed group that a further argument of its call follows
 * is a problem no appended tile mends that the tree does not show; the
 * consistency oracle lists what is offered there. Where the tiles are empty,
 * end at a missing operand, or hold no such problem, the picker offers what
 * fits; those offers are pinned by their size and a member of each kind they
 * hold.
 *
 * Side notation, as in `one-problem-one-diagnostic.spec.ts`: `1` and `$number`
 * are the usage corpus's number literal and variable, `!nudge` its actuator
 * taking an optional bare number, `!plot` its actuator whose word `across`
 * takes a number, `!chant` its actuator needing the modifier `loudly`, whose
 * word `times` takes a number, `!beep` its actuator taking an optional bare
 * number and the modifier `immediately`, `!collect` its actuator taking any
 * number of bare values of any type; `@within` is its sensor taking an
 * optional bare number, `@nearest` its head-only sensor taking a bare struct
 * value and the word `above`; `.x` reads the field `x` of its struct `Spot`.
 * The operators and parentheses are core's.
 */
describe("Nothing is offered where the tiles hold a problem their parse tree shows and no appended tile mends", () => {
  let world: BrainServices;
  let catalog: ITileCatalog;

  before(() => {
    world = __test__removeCoreValueShapers(
      createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices
    );
    catalog = world.edit.tiles;
  });

  /** The tile of one side token (see the header). */
  function tileOf(token: string): IBrainTileDef {
    const operators: Record<string, string> = {
      "+": CoreOpId.Add,
      "<": CoreOpId.LessThan,
      "=": CoreOpId.Assign,
      not: CoreOpId.Not,
    };
    let tile: IBrainTileDef | undefined;
    if (token === "1") tile = corpus.valueTile(catalog, "number", "literal");
    else if (token === "$number") tile = corpus.valueTile(catalog, "number", "variable");
    else if (token === "across" || token === "times") tile = catalog.get(mkParameterTileId(`${corpus.prefix}${token}`));
    else if (token === "above" || token === "immediately")
      tile = catalog.get(mkModifierTileId(`${corpus.prefix}${token}`));
    else if (token.startsWith("!")) tile = catalog.get(mkActuatorTileId(`${corpus.prefix}${token.slice(1)}`));
    else if (token.startsWith("@")) tile = catalog.get(mkSensorTileId(`${corpus.prefix}${token.slice(1)}`));
    else if (token === ".x") tile = catalog.get(mkAccessorTileId(corpus.typeIdOf("Spot"), "x"));
    else if (operators[token] !== undefined) tile = catalog.get(mkOperatorTileId(operators[token]));
    else if (token === "(") tile = catalog.get(mkControlFlowTileId(CoreControlFlowId.OpenParen));
    else if (token === ")") tile = catalog.get(mkControlFlowTileId(CoreControlFlowId.CloseParen));
    assert.ok(tile, `a tile for the side token ${token}`);
    return tile;
  }

  /** The tile ids the picker offers at the end of `side`, tokens separated by spaces, on `ruleSide`. */
  function offeredIds(ruleSide: RuleSide, side: string): string[] {
    const context = buildInsertionContext({
      side: ruleSide,
      existingTiles: List.from(side === "" ? [] : side.split(" ").map(tileOf)),
    });
    const result = suggestTiles(context, List.from<ITileCatalog>([catalog]), world);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((s) => s.tileDef.tileId);
  }

  test("on a WHEN side, a closed group holding a problem, last or with tiles after it, leaves nothing to offer", () => {
    for (const side of [
      "( )",
      "( ( ) )",
      "( 1 + )",
      "( not )",
      "( 1 = 1 )",
      "1 + ( )",
      "1 < ( )",
      "not ( )",
      "1 + ( 1 + )",
      "( ( 1 + ) )",
      "( 1 + ( ) )",
      "( not ( ) )",
      "1 + ( 1 = 1 )",
      "( ( )",
      "( ) +",
      "1 + ( ) +",
      "1 + ( ) + 1",
      "( 1 + ) + 1",
      "( ( ) + 1",
      "( ) .x",
      "1 + ( ) .x",
      "@within ( ) + 1",
      "@nearest ( ) above",
    ]) {
      assert.deepEqual(offeredIds(RuleSide.When, side), [], `WHEN ${side}`);
    }
  });

  test("a group that closes over a surplus, a missing operand before a call's word, and an assignment over an error node leave nothing to offer", () => {
    // The group's surplus is an error node over its tiles; the missing operand
    // stands at the word, not at the append position; the assignment's target is the
    // error node of the empty group.
    for (const side of ["( 1 1 )", "( 1 1 ) + 1", "( ) = 1"]) {
      assert.deepEqual(offeredIds(RuleSide.When, side), [], `WHEN ${side}`);
    }
    for (const side of ["!beep ( 1 immediately )", "!beep 1 + immediately"]) {
      assert.deepEqual(offeredIds(RuleSide.Do, side), [], `DO ${side}`);
    }
  });

  test("after the side's surplus, the tiles its expression leaves, nothing is offered", () => {
    for (const side of ["1 1", "1 1 1", "1 ) 1", "1 ( )"]) {
      assert.deepEqual(offeredIds(RuleSide.When, side), [], `WHEN ${side}`);
    }
    for (const side of ["!collect ) 1 1", "!beep 1 !beep"]) {
      assert.deepEqual(offeredIds(RuleSide.Do, side), [], `DO ${side}`);
    }
  });

  test("on a WHEN side, a stray tile and an assignment to a target that takes none leave nothing to offer", () => {
    for (const side of [")", ") 1", "not )", "1 + )", "1 ) + 1", "1 = 1", "1 = 1 + 1"]) {
      assert.deepEqual(offeredIds(RuleSide.When, side), [], `WHEN ${side}`);
    }
  });

  test("on a DO side, a problem in a bare value, a parameter's value or an assigned value, or before a call's word, leaves nothing to offer", () => {
    for (const side of [
      "!nudge ( )",
      "!nudge 1 + ( )",
      "!nudge ( 1 + )",
      "!nudge not ( )",
      "!nudge ( ( ) )",
      "!nudge ( 1 = )",
      "!nudge ( 1 = 1 )",
      "!nudge ( 1 = 1 ) + 1",
      "!nudge 1 = 1",
      "!nudge 1 = ( )",
      "!collect ( ) 1",
      "!plot across ( )",
      "!plot across 1 + ( )",
      "!plot across 1 = 1",
      "$number = ( )",
      "$number = ( 1 + )",
      // `loudly` is unplaced and the call would take it; no tile mends the group.
      "!chant times ( )",
      "( ) )",
    ]) {
      assert.deepEqual(offeredIds(RuleSide.Do, side), [], `DO ${side}`);
    }
  });

  test("on a DO side, an assignment to a variable inside an argument value leaves nothing to offer", () => {
    for (const side of [
      "!nudge $number =",
      "!nudge $number = 1",
      "!plot across $number = 1",
      "!nudge ( $number = 1 )",
      "!collect 1 $number = 1",
      "!nudge 1 + ( $number = 1 )",
    ]) {
      assert.deepEqual(offeredIds(RuleSide.Do, side), [], `DO ${side}`);
    }
  });

  test("an assignment to a variable outside every argument value offers what fits after it", () => {
    const literal = corpus.valueTile(catalog, "number", "literal").tileId;
    const openParen = mkControlFlowTileId(CoreControlFlowId.OpenParen);
    const add = mkOperatorTileId(CoreOpId.Add);
    for (const [side, size, members] of [
      ["$number =", 48, [literal, openParen]],
      ["$number = 1", 5, [add]],
      ["( $number = 1 )", 5, [add]],
    ] as const) {
      const offered = offeredIds(RuleSide.Do, side);
      assert.equal(offered.length, size, `DO ${side}: the offer's size`);
      for (const member of members) assert.ok(offered.includes(member), `DO ${side}: offers ${member}`);
    }
  });

  test("an empty side, tiles ending at a missing operand and a lone word at the end offer what fits there", () => {
    const literal = corpus.valueTile(catalog, "number", "literal").tileId;
    const openParen = mkControlFlowTileId(CoreControlFlowId.OpenParen);
    const nudge = mkActuatorTileId(`${corpus.prefix}nudge`);
    for (const [ruleSide, side, size, members] of [
      [RuleSide.When, "", 55, [literal, openParen]],
      [RuleSide.When, "1 +", 47, [literal, openParen]],
      // Opening parentheses alone leave the position at the head, where head-only sensors stand too.
      [RuleSide.When, "(", 55, [literal, openParen]],
      [RuleSide.When, "( (", 55, [literal, openParen]],
      [RuleSide.Do, "", 87, [literal, openParen, nudge]],
      [RuleSide.Do, "!nudge 1 +", 47, [literal, openParen]],
      [RuleSide.Do, "!nudge (", 48, [literal, openParen]],
      // The word awaits its number; a lone word at the end is no error node.
      [RuleSide.Do, "!plot across", 48, [literal, openParen]],
    ] as const) {
      const offered = offeredIds(ruleSide, side);
      const where = `${ruleSide === RuleSide.When ? "WHEN" : "DO"} ${side}`;
      assert.equal(offered.length, size, `${where}: the offer's size`);
      for (const member of members) assert.ok(offered.includes(member), `${where}: offers ${member}`);
    }
  });

  test("a closed group holding no problem is a complete value", () => {
    const add = mkOperatorTileId(CoreOpId.Add);
    const closeParen = mkControlFlowTileId(CoreControlFlowId.CloseParen);
    const whenGroup = offeredIds(RuleSide.When, "( 1 + 1 )");
    // The eleven infix operators over a number, and the bit shapers the trailing chain takes.
    assert.equal(whenGroup.length, 11 + bitShaperIds().length, "WHEN ( 1 + 1 ): the offer's size");
    assert.ok(whenGroup.includes(add), "WHEN ( 1 + 1 )");
    assert.ok(whenGroup.includes(mkShaperTileId("once")), "WHEN ( 1 + 1 ): the chain takes `once`");
    assert.ok(!whenGroup.includes(closeParen), "WHEN ( 1 + 1 ): no group is open");
    assert.ok(offeredIds(RuleSide.Do, "!nudge ( 1 )").includes(add), "DO !nudge ( 1 )");
  });
});

/**
 * Values of the `any` type and targets that take every value. A target is an
 * argument's declared type or an assignment's target type; a value fits it as
 * type checking decides (`fitValueToTarget`): a target of the `any` type or of
 * the unknown type takes every value as it is, and a value of the `any` type
 * or of the unknown type fits a typed target only by a registered conversion.
 * An operator's operand is typed by the operator, and no overload takes the
 * `any` type or the unknown type, so a value of either is no operand; under a
 * prefix operator inside a target that takes every value the operand is
 * offered as under that operator at the side's root.
 *
 * Tiles: `anything` a variable of the `any` type, `any reading` an inline
 * sensor of the `any` type, `unk name` and `unk id` variables of the two
 * unknown spellings (`CoreTypeNames.Unknown`, `CoreTypeIds.Unknown`), `count`
 * and `text` variables of a number and a string, `spot` a variable of the
 * struct `AnyPickSpot` and `x` its number field's accessor, `7`, `"s"` and
 * `true` literals, `act` an actuator taking an optional bare number and an
 * optional number word `power`, and `take` one taking an optional bare value
 * of the `any` type. A conversion from the `any` type to a string is
 * registered, so `text` takes a value of the `any` type by it.
 */
describe("Values of the any type and targets that take every value", () => {
  let world: BrainServices;
  const t = {} as Record<
    "anything" | "anySensor" | "unkName" | "unkId" | "count" | "text" | "spot" | "x" | "seven" | "str" | "yes",
    IBrainTileDef
  > &
    Record<"act" | "power" | "take", IBrainTileDef>;
  let add: IBrainTileDef;
  let assign: IBrainTileDef;
  let negate: IBrainTileDef;
  let not: IBrainTileDef;
  let openParen: IBrainTileDef;

  before(() => {
    world = __test__removeCoreValueShapers(__test__createBrainServices());
    const catalog = world.edit.tiles;
    const fns = world.runtime.functions;
    const spotType = world.runtime.types.addStructType("AnyPickSpot", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    t.anything = new BrainTileVariableDef("any-pick.anything", "anything", CoreTypeIds.Any, "any-pick-anything");
    t.anySensor = new BrainTileSensorDef(
      "any-pick-read",
      mkActionDescriptor(
        "sensor",
        fns.register(4796, "any-pick-read", false, { exec: () => NIL_VALUE }, mkCallDef(bag())),
        CoreTypeIds.Any
      ),
      { metadata: { label: "any reading" } }
    );
    t.unkName = new BrainTileVariableDef("any-pick.unkName", "unk name", CoreTypeNames.Unknown, "any-pick-unk-name");
    t.unkId = new BrainTileVariableDef("any-pick.unkId", "unk id", CoreTypeIds.Unknown, "any-pick-unk-id");
    t.count = new BrainTileVariableDef("any-pick.count", "count", CoreTypeIds.Number, "any-pick-count");
    t.text = new BrainTileVariableDef("any-pick.text", "text", CoreTypeIds.String, "any-pick-text");
    t.spot = new BrainTileVariableDef("any-pick.spot", "spot", spotType, "any-pick-spot");
    t.x = new BrainTileAccessorDef(spotType, "x", CoreTypeIds.Number);
    t.seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
    t.str = new BrainTileLiteralDef(CoreTypeIds.String, "s", {}, world);
    t.yes = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, world);
    t.power = new BrainTileParameterDef("any-pick.power", CoreTypeIds.Number);
    const anonAny = new BrainTileParameterDef("any-pick.anon-any", CoreTypeIds.Any, { hidden: true });
    catalog.registerTileDef(anonAny);
    const actuator = (fnId: number, key: string, spec: BrainActionCallSpec) =>
      new BrainTileActuatorDef(
        key,
        mkActionDescriptor("actuator", fns.register(fnId, key, false, { exec: () => VOID_VALUE }, mkCallDef(spec)))
      );
    t.act = actuator(
      4797,
      "any-pick-act",
      bag(optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })), optional(param("any-pick.power")))
    );
    t.take = actuator(4798, "any-pick-take", bag(optional(param("any-pick.anon-any", { anonymous: true }))));
    for (const tile of Object.values(t)) catalog.registerTileDef(tile);
    world.shared.conversions.register({
      id: 4799,
      fromType: CoreTypeIds.Any,
      toType: CoreTypeIds.String,
      cost: 1,
      fn: { exec: () => NIL_VALUE },
    });
    const op = (id: string) => catalog.get(mkOperatorTileId(id))!;
    add = op(CoreOpId.Add);
    assign = op(CoreOpId.Assign);
    negate = op(CoreOpId.Negate);
    not = op(CoreOpId.Not);
    openParen = catalog.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  });

  /** The picker's offer on `side` after `tiles`. */
  function offer(side: RuleSide, tiles: IBrainTileDef[]): TileSuggestionResult {
    const context = buildInsertionContext({
      side,
      existingTiles: List.from(tiles),
    });
    return suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
  }

  /** The suggestion of `tile` in `result`, from either list, or undefined. */
  function suggestionOf(result: TileSuggestionResult, tile: IBrainTileDef) {
    return [...result.exact.toArray(), ...result.withConversion.toArray()].find(
      (s) => s.tileDef.tileId === tile.tileId
    );
  }

  /**
   * Whether the rule with `tiles` on `side` and nothing on the other side is accepted: `parseRule` reports no
   * parse diagnostic and no type diagnostic but `DataTypeConverted`.
   */
  function accepts(side: RuleSide, tiles: IBrainTileDef[]): boolean {
    const list = List.from(tiles);
    const empty = List.empty<IBrainTileDef>();
    const result = parseRule(
      side === RuleSide.When ? list : empty,
      side === RuleSide.When ? empty : list,
      List.from<ITileCatalog>([world.edit.tiles]),
      world.shared.conversions,
      world.runtime.types,
      world.app.localizer
    );
    return (
      result.parseResult.diags.size() === 0 &&
      result.typeInfo.diags.toArray().every((diag) => diag.code === TypeDiagCode.DataTypeConverted)
    );
  }

  /** The tiles before each DO-side position whose open value fills a number target. */
  const typedTargets = () =>
    [
      ["a typed bare value", [t.act]],
      ["a typed parameter's value", [t.act, t.power]],
      ["a group that is a typed bare value", [t.act, openParen]],
      ["a value assigned to a number variable", [t.count, assign]],
      ["a value assigned to a number field", [t.spot, t.x, assign]],
    ] as const;

  /** The tiles before each position where the open value is an operator's operand. */
  const operands = () =>
    [
      ["WHEN: under not", RuleSide.When, [not]],
      ["WHEN: under negative", RuleSide.When, [negate]],
      ["WHEN: the right operand of plus", RuleSide.When, [t.seven, add]],
      ["DO: the right operand of plus in a typed bare value", RuleSide.Do, [t.act, t.seven, add]],
      ["DO: under negative in a typed bare value", RuleSide.Do, [t.act, negate]],
      ["DO: under negative in an argument of the any type", RuleSide.Do, [t.take, negate]],
      ["DO: the right operand of plus in a value assigned to a number", RuleSide.Do, [t.count, assign, t.seven, add]],
      [
        "DO: the right operand of plus in a value assigned to anything",
        RuleSide.Do,
        [t.anything, assign, t.seven, add],
      ],
      ["DO: under negative in a value assigned to anything", RuleSide.Do, [t.anything, assign, negate]],
    ] as const;

  test("the open value of an assignment to a target of the any type offers every value tile as an exact match", () => {
    for (const [where, tiles] of [
      ["anything gets", [t.anything, assign]],
      ["anything gets (", [t.anything, assign, openParen]],
    ] as const) {
      const result = offer(RuleSide.Do, [...tiles]);
      for (const tile of [t.seven, t.str, t.yes, t.count, t.text, t.spot, t.anything, t.anySensor]) {
        const suggestion = suggestionOf(result, tile);
        assert.ok(suggestion, `${where}: ${tile.tileId} is offered`);
        assert.equal(suggestion.compatibility, TileCompatibility.Exact, `${where}: ${tile.tileId} is exact`);
        assert.equal(suggestion.conversionCost, 0, `${where}: ${tile.tileId} costs nothing`);
      }
      assert.equal(result.withConversion.size(), 0, `${where}: nothing needs a conversion`);
    }
  });

  test("an operand under an operator in the value of a target of the any type is typed by the operator", () => {
    // `7 +` takes what it takes at the side's root: a number exactly, a string by a conversion, the struct through
    // its number accessor, and no value of the `any` type.
    const assigned = offer(RuleSide.Do, [t.anything, assign, t.seven, add]);
    const atRoot = offer(RuleSide.Do, [t.seven, add]);
    for (const tile of [t.seven, t.str, t.yes, t.count, t.text, t.spot, t.anything, t.anySensor]) {
      assert.equal(
        suggestionOf(assigned, tile)?.compatibility,
        suggestionOf(atRoot, tile)?.compatibility,
        `${tile.tileId} is offered as at the side's root`
      );
    }
    assert.equal(suggestionOf(assigned, t.count)?.compatibility, TileCompatibility.Exact);
    assert.equal(suggestionOf(assigned, t.text)?.compatibility, TileCompatibility.Conversion);
  });

  test("a struct assigned to a target of the any type waits for no accessor", () => {
    // The target takes the struct as it is, so every accessor is offered and none is required.
    const result = offer(RuleSide.Do, [t.anything, assign, t.spot]);
    assert.equal(suggestionOf(result, t.x)?.compatibility, TileCompatibility.Exact, "the accessor is offered");
    assert.ok(suggestionOf(result, assign), "the assignment operator is offered after the variable");
  });

  test("a value tile of the any type is not offered where a typed argument value or assigned value starts, but a variable an assignment reads", () => {
    // No conversion from the `any` type reaches a number, so type checking reports a mismatch there. Where an
    // assigned value starts, the assignment operator placed after `anything` binds to it and stores the number
    // its own value gives, so `anything` is offered for that assignment (`count gets anything gets 7`).
    for (const [where, tiles] of typedTargets()) {
      const result = offer(RuleSide.Do, [...tiles]);
      const assigned = tiles[tiles.length - 1] === assign;
      assert.equal(suggestionOf(result, t.anySensor), undefined, `${where}: ${t.anySensor.tileId}`);
      assert.equal(suggestionOf(result, t.anything) !== undefined, assigned, `${where}: ${t.anything.tileId}`);
      if (!assigned) continue;
      const placed = [...tiles, t.anything];
      assert.ok(suggestionOf(offer(RuleSide.Do, placed), assign), `${where}: gets after anything`);
      assert.ok(suggestionOf(offer(RuleSide.Do, [...placed, assign]), t.seven), `${where}: 7 after anything gets`);
      assert.ok(accepts(RuleSide.Do, [...placed, assign, t.seven]), `${where}: anything gets 7 is accepted`);
    }
  });

  test("a value tile of the any type is offered by a conversion where a registered conversion reaches the target", () => {
    const result = offer(RuleSide.Do, [t.text, assign]);
    for (const tile of [t.anything, t.anySensor]) {
      assert.equal(suggestionOf(result, tile)?.compatibility, TileCompatibility.Conversion, tile.tileId);
    }
  });

  test("a value tile of the any type or of either unknown spelling is not offered as an operator's operand", () => {
    for (const [where, side, tiles] of operands()) {
      const result = offer(side, [...tiles]);
      for (const tile of [t.anything, t.anySensor, t.unkName, t.unkId]) {
        assert.equal(suggestionOf(result, tile), undefined, `${where}: ${tile.tileId}`);
      }
      assert.ok(suggestionOf(result, t.seven), `${where}: a number is offered`);
    }
  });

  test("under a prefix operator inside a target that takes every value the operand is offered as at the side's root", () => {
    // The target adds no constraint; `negative` alone types its operand, as at the root, where the value tiles
    // `negative` resolves over, through a conversion too, are offered unchecked.
    const atRoot = offer(RuleSide.Do, [negate]);
    for (const [where, tiles] of [
      ["take negative", [t.take, negate]],
      ["anything gets negative", [t.anything, assign, negate]],
    ] as const) {
      const result = offer(RuleSide.Do, [...tiles]);
      for (const tile of [t.seven, t.str, t.yes, t.count, t.text, t.spot, t.anything, t.unkId, negate, not]) {
        assert.equal(
          suggestionOf(result, tile)?.compatibility,
          suggestionOf(atRoot, tile)?.compatibility,
          `${where}: ${tile.tileId} as at the root`
        );
      }
    }
  });

  test("a struct under a prefix operator inside a target that takes every value is offered its accessors", () => {
    // `negative` takes no struct, so the struct waits for an accessor; the target restricts no field type.
    for (const [where, tiles] of [
      ["take negative spot", [t.take, negate, t.spot]],
      ["anything gets negative spot", [t.anything, assign, negate, t.spot]],
    ] as const) {
      assert.ok(suggestionOf(offer(RuleSide.Do, [...tiles]), t.x), where);
    }
  });

  test("after a value of the any type no operator but assignment and no accessor is offered", () => {
    for (const [where, side, tiles] of [
      ["WHEN anything", RuleSide.When, [t.anything]],
      ["WHEN any reading", RuleSide.When, [t.anySensor]],
      ["DO act anything", RuleSide.Do, [t.act, t.anything]],
      ["DO act power any reading", RuleSide.Do, [t.act, t.power, t.anySensor]],
      ["DO count gets anything", RuleSide.Do, [t.count, assign, t.anything]],
    ] as const) {
      const offered = [...offer(side, [...tiles]).exact.toArray(), ...offer(side, [...tiles]).withConversion.toArray()];
      const extending = offered.filter(
        (s) =>
          s.tileDef.kind === "accessor" ||
          (s.tileDef.kind === "operator" &&
            (s.tileDef as BrainTileOperatorDef).op.parse.fixity === "infix" &&
            s.tileDef.tileId !== assign.tileId)
      );
      assert.deepEqual(
        extending.map((s) => s.tileDef.tileId),
        [],
        where
      );
    }
  });

  test("an expected type of either unknown spelling is no constraint", () => {
    // A target of the unknown type takes every value as it is: every value tile is offered, unchecked.
    for (const target of [t.unkName, t.unkId]) {
      const result = offer(RuleSide.Do, [target, assign]);
      for (const tile of [t.seven, t.str, t.spot, t.anything]) {
        assert.equal(
          suggestionOf(result, tile)?.compatibility,
          TileCompatibility.Unchecked,
          `${target.tileId}: ${tile.tileId}`
        );
      }
    }
  });

  test("a value tile of either unknown spelling is not offered where a typed argument value starts, but a variable an assignment reads where a typed assigned value does", () => {
    // Type checking reports a mismatch for a value of the unknown type in a typed target, and no conversion
    // from it is registered. A target of the unknown type takes every value, so where an assigned value starts
    // each variable is offered for the assignment that reads it, as `anything` is.
    for (const [where, tiles] of typedTargets()) {
      const result = offer(RuleSide.Do, [...tiles]);
      const assigned = tiles[tiles.length - 1] === assign;
      for (const tile of [t.unkName, t.unkId]) {
        assert.equal(suggestionOf(result, tile) !== undefined, assigned, `${where}: ${tile.tileId}`);
        if (!assigned) continue;
        assert.ok(suggestionOf(offer(RuleSide.Do, [...tiles, tile]), assign), `${where}: gets after ${tile.tileId}`);
        assert.ok(suggestionOf(offer(RuleSide.Do, [...tiles, tile, assign]), t.seven), `${where}: 7 after gets`);
        assert.ok(accepts(RuleSide.Do, [...tiles, tile, assign, t.seven]), `${where}: ${tile.tileId} gets 7`);
      }
    }
  });

  test("a value tile of either unknown spelling is an exact match where a target that takes every value starts", () => {
    // An argument of the `any` type and a value assigned to anything take a value of the unknown type as it is.
    for (const [where, tiles] of [
      ["an argument of the any type", [t.take]],
      ["a value assigned to anything", [t.anything, assign]],
    ] as const) {
      const result = offer(RuleSide.Do, [...tiles]);
      for (const tile of [t.unkName, t.unkId]) {
        assert.equal(suggestionOf(result, tile)?.compatibility, TileCompatibility.Exact, `${where}: ${tile.tileId}`);
      }
    }
  });
});

/**
 * Invariants 3 and 19 to 21 of `.github/instructions/tile-suggestions.instructions.md`: the picker types an
 * expression by the typing rule of `compiler/value-type.ts` (21), an expression standing as the operand of
 * prefix operators is typed by those operators (`resolveUnaryOperator`, through a conversion too) and then
 * by where the outermost of them stands (19), an infix operator does not end a call other than its own left
 * operand whose result waits for an accessor (20), and every prefix operator starts a value that a target
 * taking every value takes (3).
 *
 * Side notation: `7`, `"s"` and `yes` are literals of number, string and boolean; `$bytes` a buffer variable,
 * which no registered conversion turns into a number, a boolean or a string; `$spot` a variable of the struct
 * `PrefixSpot` whose accessor `x` reads a number; `$opaque` a variable of the struct `PrefixOpaque`, which no
 * accessor reads; `gauge` an inline sensor returning a `PrefixSpot`, with an optional bare number and the
 * optional modifier `soft`; `level` an inline sensor returning a number, with an optional bare number; `!act`
 * an actuator with an optional bare number and an optional number word `power`; `!take` an actuator with an
 * optional bare value of the `any` type; `$count` a number variable and `$anything` one of the `any` type.
 * `not`, `negative`, `plus`, `greater than`, `and`, `or`, `gets` are core's operators.
 */
describe("Typing by the shared rule and the operands of prefix operators", () => {
  let world: BrainServices;
  const t = {} as Record<
    | "seven"
    | "str"
    | "yes"
    | "bytes"
    | "spot"
    | "opaque"
    | "x"
    | "gauge"
    | "soft"
    | "level"
    | "act"
    | "power"
    | "take"
    | "count"
    | "anything",
    IBrainTileDef
  >;
  let not: IBrainTileDef;
  let negate: IBrainTileDef;
  let plus: IBrainTileDef;
  let greaterThan: IBrainTileDef;
  let and: IBrainTileDef;
  let or: IBrainTileDef;
  let gets: IBrainTileDef;

  before(() => {
    world = __test__removeCoreValueShapers(__test__createBrainServices());
    const catalog = world.edit.tiles;
    const fns = world.runtime.functions;
    const spotType = world.runtime.types.addStructType("PrefixSpot", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    const opaqueType = world.runtime.types.addStructType("PrefixOpaque", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "inner", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    const anonNumber = param(CoreParameterId.AnonymousNumber, { anonymous: true });
    t.seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
    t.str = new BrainTileLiteralDef(CoreTypeIds.String, "s", {}, world);
    t.yes = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, world);
    t.bytes = new BrainTileVariableDef("prefix-op.bytes", "bytes", CoreTypeIds.Buffer, "prefix-op-bytes");
    t.spot = new BrainTileVariableDef("prefix-op.spot", "spot", spotType, "prefix-op-spot");
    t.opaque = new BrainTileVariableDef("prefix-op.opaque", "opaque", opaqueType, "prefix-op-opaque");
    t.x = new BrainTileAccessorDef(spotType, "x", CoreTypeIds.Number);
    t.soft = new BrainTileModifierDef("prefix-op.soft");
    t.gauge = new BrainTileSensorDef(
      "prefix-op-gauge",
      mkActionDescriptor(
        "sensor",
        fns.register(
          4880,
          "prefix-op-gauge",
          false,
          { exec: () => NIL_VALUE },
          mkCallDef(bag(optional(anonNumber), optional(mod("prefix-op.soft"))))
        ),
        spotType
      )
    );
    t.level = new BrainTileSensorDef(
      "prefix-op-level",
      mkActionDescriptor(
        "sensor",
        fns.register(4881, "prefix-op-level", false, { exec: () => NIL_VALUE }, mkCallDef(bag(optional(anonNumber)))),
        CoreTypeIds.Number
      )
    );
    t.power = new BrainTileParameterDef("prefix-op.power", CoreTypeIds.Number);
    t.act = new BrainTileActuatorDef(
      "prefix-op-act",
      mkActionDescriptor(
        "actuator",
        fns.register(
          4882,
          "prefix-op-act",
          false,
          { exec: () => VOID_VALUE },
          mkCallDef(bag(optional(anonNumber), optional(param("prefix-op.power"))))
        )
      )
    );
    catalog.registerTileDef(new BrainTileParameterDef("prefix-op.anon-any", CoreTypeIds.Any, { hidden: true }));
    t.take = new BrainTileActuatorDef(
      "prefix-op-take",
      mkActionDescriptor(
        "actuator",
        fns.register(
          4883,
          "prefix-op-take",
          false,
          { exec: () => VOID_VALUE },
          mkCallDef(bag(optional(param("prefix-op.anon-any", { anonymous: true }))))
        )
      )
    );
    t.count = new BrainTileVariableDef("prefix-op.count", "count", CoreTypeIds.Number, "prefix-op-count");
    t.anything = new BrainTileVariableDef("prefix-op.anything", "anything", CoreTypeIds.Any, "prefix-op-anything");
    for (const tile of Object.values(t)) catalog.registerTileDef(tile);
    const op = (id: string) => catalog.get(mkOperatorTileId(id))!;
    not = op(CoreOpId.Not);
    negate = op(CoreOpId.Negate);
    plus = op(CoreOpId.Add);
    greaterThan = op(CoreOpId.GreaterThan);
    and = op(CoreOpId.And);
    or = op(CoreOpId.Or);
    gets = op(CoreOpId.Assign);
  });

  /** The picker's offer on `side` after `tiles`. */
  function offer(side: RuleSide, tiles: IBrainTileDef[]): TileSuggestionResult {
    const context = buildInsertionContext({
      side,
      existingTiles: List.from(tiles),
    });
    return suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
  }

  /** The suggestion of `tile` in `result`, from either list, or undefined. */
  function suggestionOf(result: TileSuggestionResult, tile: IBrainTileDef) {
    return [...result.exact.toArray(), ...result.withConversion.toArray()].find(
      (s) => s.tileDef.tileId === tile.tileId
    );
  }

  /** Asserts which of `tiles` `result` offers (`offered`) and which it does not. */
  function assertOffers(
    result: TileSuggestionResult,
    where: string,
    offered: IBrainTileDef[],
    withheld: IBrainTileDef[]
  ) {
    for (const tile of offered) assert.ok(suggestionOf(result, tile), `${where}: ${tile.tileId} is offered`);
    for (const tile of withheld) assert.equal(suggestionOf(result, tile), undefined, `${where}: ${tile.tileId} is not`);
  }

  /**
   * The tiles before each position where an expression stands under `operator`: at the side's root, in a
   * typed bare value, as the value assigned to a number, and under a second prefix operator.
   */
  const underOperator = (operator: IBrainTileDef) =>
    [
      ["at the root", RuleSide.When, [operator]],
      ["in a typed bare value", RuleSide.Do, [t.act, operator]],
      ["in a value assigned to a number", RuleSide.Do, [t.count, gets, operator]],
      ["under not", RuleSide.When, [not, operator]],
      ["under negative", RuleSide.When, [negate, operator]],
    ] as const;

  test("after an operator typed through a conversion the offer follows the operator's result type", () => {
    // `not 7` is a boolean: `not` takes a number through its conversion to a boolean. `7 plus "s"` is a number:
    // the string converts to a number. An infix operator after each is offered by its overloads over that type.
    assertOffers(offer(RuleSide.When, [not, t.seven]), "not 7", [and, or], [plus, greaterThan]);
    assertOffers(offer(RuleSide.When, [t.seven, plus, t.str]), '7 plus "s"', [plus, greaterThan], [and, or]);
  });

  test("a value is offered under a prefix operator when the operator resolves over its type, directly or through a conversion", () => {
    for (const [operator, direct, converted] of [
      [not, t.yes, t.seven],
      [negate, t.seven, t.str],
    ] as const) {
      for (const [where, side, tiles] of underOperator(operator)) {
        const at = `${where}, ${operator.tileId}`;
        assertOffers(offer(side, [...tiles]), at, [direct, converted], [t.bytes]);
      }
    }
  });

  test("a struct is offered under a prefix operator only when an accessor reaches a type the operator resolves over", () => {
    for (const operator of [not, negate]) {
      for (const [where, side, tiles] of underOperator(operator)) {
        assertOffers(offer(side, [...tiles]), `${where}, ${operator.tileId}`, [t.spot], [t.opaque]);
      }
    }
  });

  test("after a struct-valued call under a prefix operator only its accessors and its own argument tiles are offered", () => {
    // `negative` and `not` take no `PrefixSpot`: the call's result waits for `x`, which they resolve over. The
    // modifier `soft` can end the call, so its words and bare value may stand before the accessor; no infix
    // operator is offered, since once one follows, no accessor can read the result.
    for (const operator of [not, negate]) {
      for (const [where, side, tiles] of underOperator(operator)) {
        const at = `${where}, ${operator.tileId} gauge`;
        const result = offer(side, [...tiles, t.gauge]);
        assertOffers(result, at, [t.x, t.soft, t.seven], [plus, greaterThan, and, or, t.power]);
      }
    }
  });

  test("an infix operator that ends a call whose result waits for an accessor where it stands is not offered", () => {
    // `gauge 7` stands as the right operand of `and`, which takes a boolean, or of `plus`, which takes a
    // number: a `PrefixSpot` fits neither, so it waits for `x`. `and`, `or` and `greater than` end the call;
    // `plus` and the other arithmetic operators extend its bare value instead.
    assertOffers(offer(RuleSide.When, [t.yes, and, t.gauge, t.seven]), "yes and gauge 7", [plus], [and, or]);
    assertOffers(offer(RuleSide.When, [t.seven, plus, t.gauge, t.seven]), "7 plus gauge 7", [plus], [greaterThan, and]);
  });

  test("an infix operator that ends a call whose result fits where it stands is offered", () => {
    // `level 7` is a number: the right operand of `plus` takes it as it is, that of `and` through a conversion.
    assertOffers(offer(RuleSide.When, [t.seven, plus, t.level, t.seven]), "7 plus level 7", [greaterThan], []);
    assertOffers(offer(RuleSide.When, [t.yes, and, t.level, t.seven]), "yes and level 7", [or], []);
  });

  test("every prefix operator starts the value of a target that takes every value, and types the operand after it", () => {
    for (const [where, tiles] of [
      ["anything gets", [t.anything, gets]],
      ["take", [t.take]],
    ] as const) {
      assertOffers(offer(RuleSide.Do, [...tiles]), where, [not, negate], []);
      assertOffers(offer(RuleSide.Do, [...tiles, not]), `${where} not`, [t.yes, t.seven, t.spot], [t.bytes, t.opaque]);
      assertOffers(offer(RuleSide.Do, [...tiles, negate]), `${where} negative`, [t.seven, t.str], [t.bytes, t.opaque]);
    }
  });
});

/**
 * The WHEN result a rule's DO side reads is the type of the value its WHEN side's first expression evaluates
 * to (`whenExprResultType` of `compiler/when-result.ts`, by `valueTypeOf` of `compiler/value-type.ts`):
 * `parseRule` and the build pipeline read it alike. A WHEN that types only through a conversion produces its
 * result: an operator calls its overload over the converted operands, and an `and` or `or` converts each
 * operand as type inference says before it decides and evaluates to the converted operand that decides it,
 * its overload's boolean. A WHEN of the void type, in either spelling, or of the unknown type, in either
 * spelling, produces none. An empty WHEN side gives `Boolean` under an `otherwise` or `then` trigger and the
 * enclosing rule's result under `when` (`ruleWhenResultType`).
 *
 * Tiles: `7`, `0`, `"s"`, `"5"`, `true` and `false` literals; `!needsNumber`, `!needsBool`, `!needsVec` and
 * `!needsAny` actuators consuming a WHEN result of a number, a boolean, the struct type `Vec` and the `any`
 * type, which every result fits; `@void` an inline sensor whose output is the void type id; `!act` an
 * actuator, which types as the void type name; `$unkId` and `$unkName` variables of the two unknown
 * spellings; `$vec` a variable of `Vec`, whose accessor `x` reads a number. `not`, `plus`, `and`, `or` and
 * `equal to` are core's operators.
 */
describe("The WHEN result follows the shared typing rule", () => {
  let world: BrainServices;
  const t = {} as Record<
    | "seven"
    | "zero"
    | "str"
    | "five"
    | "yes"
    | "no"
    | "needsNumber"
    | "needsBool"
    | "needsVec"
    | "needsAny"
    | "voidSensor"
    | "act"
    | "unkId"
    | "unkName"
    | "vec"
    | "x",
    IBrainTileDef
  >;
  let not: IBrainTileDef;
  let plus: IBrainTileDef;
  let and: IBrainTileDef;
  let or: IBrainTileDef;
  let eq: IBrainTileDef;
  let open: IBrainTileDef;
  let close: IBrainTileDef;

  before(() => {
    world = __test__removeCoreValueShapers(__test__createBrainServices());
    const fns = world.runtime.functions;
    const actuator = (fnId: number, key: string, consumesWhenResult?: string) =>
      new BrainTileActuatorDef(
        key,
        mkActionDescriptor("actuator", fns.register(fnId, key, false, { exec: () => VOID_VALUE }, mkCallDef(bag()))),
        { consumesWhenResult }
      );
    const vecTypeId = world.runtime.types.addStructType("WhenTypingVec", {
      atomId: 1180,
      fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    t.seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
    t.zero = new BrainTileLiteralDef(CoreTypeIds.Number, 0, {}, world);
    t.str = new BrainTileLiteralDef(CoreTypeIds.String, "s", {}, world);
    t.five = new BrainTileLiteralDef(CoreTypeIds.String, "5", {}, world);
    t.yes = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, world);
    t.no = new BrainTileLiteralDef(CoreTypeIds.Boolean, false, {}, world);
    t.needsNumber = actuator(4890, "when-typing-needs-number", CoreTypeIds.Number);
    t.needsAny = actuator(4891, "when-typing-needs-any", CoreTypeIds.Any);
    t.act = actuator(4892, "when-typing-act");
    t.needsBool = actuator(4894, "when-typing-needs-bool", CoreTypeIds.Boolean);
    t.needsVec = actuator(4895, "when-typing-needs-vec", vecTypeId);
    t.voidSensor = new BrainTileSensorDef(
      "when-typing-void",
      mkActionDescriptor(
        "sensor",
        fns.register(4893, "when-typing-void", false, { exec: () => VOID_VALUE }, mkCallDef(bag())),
        CoreTypeIds.Void
      )
    );
    t.unkId = new BrainTileVariableDef("when-typing.unkId", "unk id", CoreTypeIds.Unknown, "when-typing-unk-id");
    t.unkName = new BrainTileVariableDef("when-typing.unkName", "unk name", CoreTypeNames.Unknown, "when-typing-unk");
    t.vec = new BrainTileVariableDef("when-typing.vec", "vec", vecTypeId, "when-typing-vec");
    t.x = new BrainTileAccessorDef(vecTypeId, "x", CoreTypeIds.Number);
    for (const tile of Object.values(t)) world.edit.tiles.registerTileDef(tile);
    not = world.edit.tiles.get(mkOperatorTileId(CoreOpId.Not))!;
    plus = world.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
    and = world.edit.tiles.get(mkOperatorTileId(CoreOpId.And))!;
    or = world.edit.tiles.get(mkOperatorTileId(CoreOpId.Or))!;
    eq = world.edit.tiles.get(mkOperatorTileId(CoreOpId.EqualTo))!;
    open = world.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    close = world.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  });

  /**
   * Whether a rule with `when` and `doTiles` reports `TileWhenResultUnavailable` for its DO side, by
   * `parseRule` and by the build pipeline over a brain holding the rule alone.
   */
  function whenResultUnavailable(when: IBrainTileDef[], doTiles: IBrainTileDef[]) {
    const catalogs = List.from<ITileCatalog>([world.edit.tiles]);
    const parsed = parseRule(
      List.from(when),
      List.from(doTiles),
      catalogs,
      world.shared.conversions,
      world.runtime.types,
      world.app.localizer
    );
    const byParseRule = parsed.doParseResult.diags
      .toArray()
      .some((diag) => diag.code === ParseDiagCode.TileWhenResultUnavailable);
    const brain = BrainDef.emptyBrainDef(world, "when-typing");
    const rule = brain.pages().get(0).children().get(0)!;
    for (const tile of when) __test__appendTile(rule.when(), tile);
    for (const tile of doTiles) __test__appendTile(rule.do(), tile);
    const built = runBrainLinkPipeline(
      brain,
      { catalogs, actionResolver: world.runtime.actions, typeRegistry: world.runtime.types },
      world.shared.conversions
    );
    const byPipeline = built.diagnostics
      .toArray()
      .some((diag) => diag.severity === "error" && diag.code === ParseDiagCode.TileWhenResultUnavailable);
    return { byParseRule, byPipeline };
  }

  test("a WHEN that types only through a conversion gives its DO side its result", () => {
    // `not 7` is a boolean through the conversion of the number to a boolean; `7 plus "s"` a number through the
    // conversion of the string. A boolean converts to a number, so a number consumer takes either.
    for (const [where, when] of [
      ["not 7", [not, t.seven]],
      ['7 plus "s"', [t.seven, plus, t.str]],
    ] as const) {
      for (const consumer of [t.needsNumber, t.needsAny]) {
        const verdict = whenResultUnavailable([...when], [consumer]);
        assert.deepEqual(verdict, { byParseRule: false, byPipeline: false }, `${where} DO ${consumer.tileId}`);
      }
    }
  });

  test("a WHEN of the void type or the unknown type, in either spelling, gives its DO side no result", () => {
    // A consumer of the `any` type takes every result, so only the absence of a result turns it away.
    for (const [where, when] of [
      ["the void type id", [t.voidSensor]],
      ["the void type name", [t.act]],
      ["the unknown type id", [t.unkId]],
      ["the unknown type name", [t.unkName]],
    ] as const) {
      const verdict = whenResultUnavailable([...when], [t.needsAny]);
      assert.deepEqual(verdict, { byParseRule: true, byPipeline: true }, where);
    }
  });

  test("an `and` or `or` over an operand that reaches its overload only through a conversion gives a boolean", () => {
    // Each operand that is not a boolean converts on its own before `and` or `or` decides: `7 or true` evaluates to
    // `true`, the 7 converted, `true and "5"` to `true`, the "5" converted, and `7 and 0` to `false`, both numbers
    // converted. A group is its expression. `when-result-type.spec.ts` runs these sides on the VM and reads the
    // boolean the DO side receives.
    for (const [where, when] of [
      ["7 or true", [t.seven, or, t.yes]],
      ["true and 7", [t.yes, and, t.seven]],
      ['"5" or true', [t.five, or, t.yes]],
      ['true and "5"', [t.yes, and, t.five]],
      ["( 7 or true )", [open, t.seven, or, t.yes, close]],
      ["vec x or true", [t.vec, t.x, or, t.yes]],
      ["7 and 0", [t.seven, and, t.zero]],
      ['7 or "5"', [t.seven, or, t.five]],
    ] as const) {
      const verdict = whenResultUnavailable([...when], [t.needsBool]);
      assert.deepEqual(verdict, { byParseRule: false, byPipeline: false }, where);
    }
  });

  test("an `and` or `or` no overload takes gives no result", () => {
    // A struct with no conversion to a boolean leaves `vec and true` with no overload: it is a type problem and
    // evaluates to nothing, as every operator with no overload does. A consumer of the `any` type takes every
    // result, so only the absence of a result turns it away.
    for (const [where, when] of [
      ["vec and true", [t.vec, and, t.yes]],
      ["7 or vec", [t.seven, or, t.vec]],
    ] as const) {
      const verdict = whenResultUnavailable([...when], [t.needsAny]);
      assert.deepEqual(verdict, { byParseRule: true, byPipeline: true }, where);
    }
  });

  test("a WHEN whose value has the type it is given keeps its result", () => {
    // `true and false` evaluates to a boolean operand; a comparison calls its overload, which returns a boolean;
    // `7 plus "5"` and `not 0` call their overloads over the converted operands.
    for (const [where, when, consumer] of [
      ["true and false", [t.yes, and, t.no], t.needsBool],
      ["( true and 7 ) equal to true", [open, t.yes, and, t.seven, close, eq, t.yes], t.needsBool],
      ['7 plus "5"', [t.seven, plus, t.five], t.needsNumber],
      ["not 0", [not, t.zero], t.needsBool],
    ] as const) {
      const verdict = whenResultUnavailable([...when], [consumer]);
      assert.deepEqual(verdict, { byParseRule: false, byPipeline: false }, where);
    }
  });

  /**
   * Whether the second rule at its level, with an empty WHEN side, trigger `trigger` and `consumer` on its DO
   * side, reports `TileWhenResultUnavailable`, by `parseRule` (handed the enclosing rule's result as the editor
   * hands it) and by the build pipeline. With `nested`, the two rules are children of a rule whose WHEN is
   * `$vec`; else they stand at the page's root. The first rule's WHEN is `true`.
   */
  function emptyWhenVerdict(nested: boolean, trigger: RuleTriggerMode, consumer: IBrainTileDef) {
    const catalogs = List.from<ITileCatalog>([world.edit.tiles]);
    const brain = BrainDef.emptyBrainDef(world, "when-typing-trigger");
    const page = brain.pages().get(0);
    const top = page.children().get(0) as BrainRuleDef;
    let first = top;
    let rule: BrainRuleDef;
    if (nested) {
      __test__appendTile(top.when(), t.vec);
      first = top.appendNewRule();
      rule = top.appendNewRule();
    } else {
      rule = page.appendNewRule() as BrainRuleDef;
    }
    __test__appendTile(first.when(), t.yes);
    rule.setTrigger(trigger);
    __test__appendTile(rule.do(), consumer);
    const enclosing = rule.ancestor();
    const parsed = parseRule(
      List.empty(),
      List.from([consumer]),
      catalogs,
      world.shared.conversions,
      world.runtime.types,
      world.app.localizer,
      undefined,
      undefined,
      enclosing ? getRuleWhenResultType(enclosing, world.shared.conversions, world.runtime.types) : undefined,
      true,
      trigger
    );
    const byParseRule = parsed.doParseResult.diags
      .toArray()
      .some((diag) => diag.code === ParseDiagCode.TileWhenResultUnavailable);
    const built = runBrainLinkPipeline(
      brain,
      { catalogs, actionResolver: world.runtime.actions, typeRegistry: world.runtime.types },
      world.shared.conversions
    );
    const byPipeline = built.diagnostics
      .toArray()
      .some((diag) => diag.severity === "error" && diag.code === ParseDiagCode.TileWhenResultUnavailable);
    return { byParseRule, byPipeline };
  }

  test("an empty WHEN under an `otherwise` or `then` trigger gives its DO side a boolean, in the editor and the build", () => {
    // The arming read of `otherwise` and `then` produces a boolean whatever the enclosing rule's result: a
    // boolean consumer is satisfied and a `Vec` consumer is not, at the root and under a rule whose WHEN is `$vec`.
    for (const nested of [false, true]) {
      for (const trigger of [RuleTriggerMode.Otherwise, RuleTriggerMode.Then]) {
        for (const [consumer, unavailable] of [
          [t.needsBool, false],
          [t.needsVec, true],
        ] as const) {
          const verdict = emptyWhenVerdict(nested, trigger, consumer);
          const where = `${nested ? "nested" : "root"} ${trigger} DO ${consumer.tileId}`;
          assert.deepEqual(verdict, { byParseRule: unavailable, byPipeline: unavailable }, where);
        }
      }
    }
  });
});

/**
 * A complete value standing as the right operand of equal-to is judged against the overloads that take the
 * left operand's type and do not take nil on the right: the nil overload a type such as number has does not
 * leave the right operand unconstrained. A struct that no such overload takes waits for an accessor, so after
 * it only an accessor whose field type one takes is offered, as the compiler accepts nothing else there.
 *
 * Tiles: `7` and `true` literals; `$vec`, a variable of the struct `Vec`, whose accessor `x` reads a number;
 * `gauge`, an inline sensor taking an optional bare number and an optional modifier `soft`, whose
 * result is a `Vec`; `$pair`, a variable of
 * the struct `Pair`, with equal-to overloads `(Pair, Pair)` and `(Pair, nil)`, whose accessor `p` reads a
 * number. `equal to`, `plus`, `and`, `or` and `greater than` are core's operators.
 */
describe("A struct standing as the right operand of equal-to", () => {
  let world: BrainServices;
  const t = {} as Record<"seven" | "yes" | "vec" | "x" | "gauge" | "soft" | "pair" | "p", IBrainTileDef>;
  let ops: Record<"eq" | "plus" | "and" | "or" | "gt", IBrainTileDef>;

  before(() => {
    world = __test__removeCoreValueShapers(__test__createBrainServices());
    const types = world.runtime.types;
    const vecTypeId = types.addStructType("RightOperandVec", {
      atomId: 1181,
      fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    const pairTypeId = types.addStructType("RightOperandPair", {
      atomId: 1182,
      fields: List.from([{ name: "p", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    const overloads = world.edit.operatorOverloads;
    overloads.binary(
      CoreOpId.EqualTo,
      pairTypeId,
      pairTypeId,
      CoreTypeIds.Boolean,
      4897,
      { exec: () => TRUE_VALUE },
      false
    );
    overloads.binary(
      CoreOpId.EqualTo,
      pairTypeId,
      CoreTypeIds.Nil,
      CoreTypeIds.Boolean,
      4898,
      { exec: () => TRUE_VALUE },
      false
    );
    const gaugeFn = world.runtime.functions.register(
      4896,
      "right-operand-gauge",
      false,
      { exec: () => NIL_VALUE },
      mkCallDef(
        bag(optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })), optional(mod("right-operand.soft")))
      )
    );
    t.seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
    t.yes = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, world);
    t.vec = new BrainTileVariableDef("right-operand.vec", "vec", vecTypeId, "right-operand-vec");
    t.x = new BrainTileAccessorDef(vecTypeId, "x", CoreTypeIds.Number);
    t.gauge = new BrainTileSensorDef("right-operand-gauge", mkActionDescriptor("sensor", gaugeFn, vecTypeId));
    t.soft = new BrainTileModifierDef("right-operand.soft");
    t.pair = new BrainTileVariableDef("right-operand.pair", "pair", pairTypeId, "right-operand-pair");
    t.p = new BrainTileAccessorDef(pairTypeId, "p", CoreTypeIds.Number);
    for (const tile of Object.values(t)) world.edit.tiles.registerTileDef(tile);
    const op = (id: string) => world.edit.tiles.get(mkOperatorTileId(id))!;
    ops = {
      eq: op(CoreOpId.EqualTo),
      plus: op(CoreOpId.Add),
      and: op(CoreOpId.And),
      or: op(CoreOpId.Or),
      gt: op(CoreOpId.GreaterThan),
    };
  });

  /** Whether the picker offers `tile` after `tiles` on the WHEN side, in either list. */
  function offered(tiles: IBrainTileDef[], tile: IBrainTileDef): boolean {
    const context = buildInsertionContext({
      side: RuleSide.When,
      existingTiles: List.from(tiles),
    });
    const result = suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].some((s) => s.tileDef === tile);
  }

  /** Whether `parseRule` reports no problem for the WHEN side `tiles`: no diagnostic other than an info. */
  function accepted(tiles: IBrainTileDef[]): boolean {
    const parsed = parseRule(
      List.from(tiles),
      List.empty(),
      List.from<ITileCatalog>([world.edit.tiles]),
      world.shared.conversions,
      world.runtime.types,
      world.app.localizer
    );
    const codes = [...parsed.whenParseResult.diags.toArray(), ...parsed.typeInfo.diags.toArray()].map((d) => d.code);
    return codes.every((code) => diagnosticSeverity(code) === "info");
  }

  test("after a struct the right operand's overloads do not take, the picker offers what the compiler accepts", () => {
    // A candidate is accepted when the compiler accepts it followed by one of a few completions: nothing, a
    // number or a boolean operand, an accessor, or an operand and an accessor, with `soft` before the accessor
    // too (an accessor after a call's modifier reads the call's result; one after its bare value reads that). `$pair` is the control: equal-to takes it as
    // it is on the right of a `$pair`, so `and` and `or` follow it, and its accessor's number does not fit.
    const completions: IBrainTileDef[][] = [[], [t.seven], [t.yes]];
    for (const accessor of [t.x, t.p]) {
      completions.push([accessor], [t.seven, accessor], [t.soft, accessor], [t.seven, t.soft, accessor]);
    }
    for (const [where, tiles] of [
      ["7 equal to $vec", [t.seven, ops.eq, t.vec]],
      ["7 equal to gauge 7", [t.seven, ops.eq, t.gauge, t.seven]],
      ["$pair equal to $pair", [t.pair, ops.eq, t.pair]],
    ] as const) {
      for (const candidate of [t.x, t.p, ops.plus, ops.gt, ops.and, ops.or]) {
        const byCompiler = completions.some((completion) => accepted([...tiles, candidate, ...completion]));
        assert.equal(offered([...tiles], candidate), byCompiler, `${where} then ${candidate.tileId}`);
      }
    }
  });
});

describe("the right operand of `and` and `or` after a value that is not a boolean", () => {
  // `and` and `or` convert each operand that is not a boolean to a boolean on its own: after a number on the left, a
  // right operand is accepted when it is a boolean or converts to one, so a number is offered and a struct with no
  // conversion to a boolean is not. `and` and `or` themselves are not offered after a number (no overload takes a
  // number as its first operand); the side here holds the operator already.
  let world: BrainServices;
  const t: Record<string, IBrainTileDef> = {};

  before(() => {
    world = __test__removeCoreValueShapers(__test__createBrainServices());
    const crateTypeId = world.runtime.types.addStructType("RightOperandCrate", { atomId: 1190, fields: List.empty() });
    t.seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
    t.count = new BrainTileVariableDef("right-operand.count", "count", CoreTypeIds.Number, "right-operand-count");
    t.crate = new BrainTileVariableDef("right-operand.crate", "crate", crateTypeId, "right-operand-crate");
    for (const tile of Object.values(t)) world.edit.tiles.registerTileDef(tile);
  });

  /** Whether the picker offers `tile` at the end of the WHEN side `tiles`, in either list. */
  function offered(tiles: IBrainTileDef[], tile: IBrainTileDef): boolean {
    const context = buildInsertionContext({
      side: RuleSide.When,
      existingTiles: List.from(tiles),
    });
    const result = suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].some((s) => s.tileDef === tile);
  }

  test("after a number, a number is offered and a struct with no conversion to a boolean is not", () => {
    for (const opId of [CoreOpId.And, CoreOpId.Or]) {
      const operator = world.edit.tiles.get(mkOperatorTileId(opId))!;
      assert.ok(offered([t.seven, operator], t.count), `7 ${opId}: a number variable`);
      assert.ok(!offered([t.seven, operator], t.crate), `7 ${opId}: a struct variable`);
    }
  });
});

describe("Nothing is offered where the typing rule shows a problem no placed tile mends", () => {
  // A call's struct result that waits for an accessor where it stands is read only by an accessor directly after
  // the call's tile, a modifier or a lone word of a parameter that declares `optionalValue`, or after the closing
  // parenthesis of a group holding exactly the call; an accessor after a bare value or a parameter's value reads
  // that value. An infix operator that ends the call as its own left operand also reads the result, when the picker
  // offers it after the result (an overload takes the result's type first) and it resolves over that type to a
  // result accepted where the call stands: in `true AND mark 7 equal to mark` the parser makes `mark 7` the left
  // operand of equal-to, which leaves the sensor's bare value and binds above it. After `7 equal to mark 7` an
  // appended equal-to takes `7 equal to mark 7` instead, and the comparisons that bind tighter than equal-to and do
  // take the call do not resolve over a `Mark`. After `true AND stamp 7` less-than takes the call but yields a
  // `Tally`, which AND does not take; after `true OR dial 7` no operator the picker offers takes a `Dial`, though
  // one resolves over it through its conversion. The same operators read a complete value or call result that
  // waits for an accessor, and are offered beside its accessors: after `true AND mark` and `true AND $pair`,
  // equal-to; after `7 equal to mark`, `true AND stamp` and `true OR dial`, none. And an operator resolves only
  // by `resolveBinaryOperator` or `resolveUnaryOperator`. A placed tile changes only the append spine: it gives an
  // operator there its right operand or operand, an accessor or an argument, or makes the whole side a left
  // operand; every other operator expression is closed. So an infix operator whose left operand has a type over
  // which no right operand makes it resolve is never mended, wherever it stands; nor is a closed operator
  // expression whose operands each have a type it does not resolve over; nor is a closed argument value whose type
  // its argument takes neither as it is nor by a registered conversion (`fitValueToTarget`), since a later tile of
  // its call ends it and the slot check never moves it. The last value of an open call is on the spine and not
  // judged so. A primary that declares the unknown type (`$unknown`) is judged by that type, as type checking
  // judges it: no operator resolves over it except through a registered conversion, and a typed argument does not
  // take it. An operand with no type is not judged; an operator expression that fails is judged at its own node.
  // The `any` type is judged like any other.
  //
  // `locate` takes an optional bare number; `gauge` that and an optional `soft`; `probe` that and an optional
  // `pace` declaring `optionalValue`; `scope` that and an optional `reach`, which does not end the call: each
  // returns the `Spot` struct, whose accessor `x` reads a number. `mark` takes an optional bare number and returns
  // the `Mark` struct, which equal-to compares with a `Mark`; `pairUp` takes the same and returns the struct of
  // `$pair`. `stamp` takes an optional bare number and returns the `Tag` struct, whose accessor `on` reads a
  // boolean and which less-than compares with a `Tag`, yielding the `Tally` struct that no operator takes and
  // nothing converts. `dial` takes the same and returns the `Dial` struct, whose accessor `lit` reads a boolean,
  // which converts to a number and which no operator takes. `wiggle` returns a number from an optional bare
  // number, and `hold` a boolean from an optional bare `Spot`. `$meter` is a struct converting to a number, `$pair`
  // a struct whose only equal-to overload takes nil on the right. All the sensors are inline. On DO, `tow` takes an
  // optional bare number, `reach` and `soft`; `carry` an optional bare value and an optional `cargo`, both of the
  // `any` type, and `soft`. `$unkName` declares the unknown type by its type name, from which a registered
  // conversion reaches a number; `$unknown` declares it by its type id, from which none does. `markOf` requires a
  // bare number and returns the `Mark` struct. `$code` and `code` (an optional bare number) give the `Code` struct,
  // which equal-to compares with a `Code`, yielding a buffer, a type nothing converts to a boolean; `$knot` is a
  // `Knot` struct, which less-than compares with a `Knot`, yielding a `Knot`; `$wrap` is a `Wrap` struct, which
  // converts to a `Mark` and which no operator takes first. None of `Code`, `Knot` and `Wrap` has a field. `qb` takes
  // an optional bare number and returns the `Qb` struct, which has no field and which AND and OR alone take, with a
  // boolean on the right. `$pn` is a `Pn` struct, which has no field and whose only overload is less-than with nil on
  // the right.
  let world: BrainServices;
  const t = {} as Record<
    | "seven"
    | "yes"
    | "spot"
    | "x"
    | "locate"
    | "gauge"
    | "probe"
    | "scope"
    | "mark"
    | "pairUp"
    | "stamp"
    | "dial"
    | "on"
    | "lit"
    | "wiggle"
    | "hold"
    | "soft"
    | "pace"
    | "reach"
    | "spotArg"
    | "num"
    | "anything"
    | "unknown"
    | "meter"
    | "pair"
    | "tow"
    | "carry"
    | "anyArg"
    | "cargo"
    | "unkName"
    | "markOf"
    | "code"
    | "codeVar"
    | "knot"
    | "wrap"
    | "qb"
    | "pn",
    IBrainTileDef
  >;
  let ops: Record<"eq" | "lt" | "plus" | "and" | "or" | "not" | "assign" | "open" | "close", IBrainTileDef>;

  before(() => {
    world = __test__removeCoreValueShapers(__test__createBrainServices());
    const types = world.runtime.types;
    const spotTypeId = types.addStructType("UnmendableSpot", {
      atomId: 1195,
      fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    const meterTypeId = types.addStructType("UnmendableMeter", { atomId: 1196, fields: List.empty() });
    const pairTypeId = types.addStructType("UnmendablePair", { atomId: 1197, fields: List.empty() });
    const markTypeId = types.addStructType("UnmendableMark", { atomId: 1198, fields: List.empty() });
    const tagTypeId = types.addStructType("UnmendableTag", {
      atomId: 1199,
      fields: List.from([{ name: "on", typeId: CoreTypeIds.Boolean, fieldIndex: 0 }]),
    });
    const tallyTypeId = types.addStructType("UnmendableTally", { atomId: 1200, fields: List.empty() });
    const dialTypeId = types.addStructType("UnmendableDial", {
      atomId: 1201,
      fields: List.from([{ name: "lit", typeId: CoreTypeIds.Boolean, fieldIndex: 0 }]),
    });
    world.shared.conversions.register({
      id: 4878,
      fromType: meterTypeId,
      toType: CoreTypeIds.Number,
      cost: 1,
      fn: { exec: () => NIL_VALUE },
    });
    world.edit.operatorOverloads.binary(
      CoreOpId.EqualTo,
      pairTypeId,
      CoreTypeIds.Nil,
      CoreTypeIds.Boolean,
      4879,
      { exec: () => TRUE_VALUE },
      false
    );
    world.edit.operatorOverloads.binary(
      CoreOpId.EqualTo,
      markTypeId,
      markTypeId,
      CoreTypeIds.Boolean,
      4884,
      { exec: () => TRUE_VALUE },
      false
    );
    world.edit.operatorOverloads.binary(
      CoreOpId.LessThan,
      tagTypeId,
      tagTypeId,
      tallyTypeId,
      4885,
      { exec: () => NIL_VALUE },
      false
    );
    world.shared.conversions.register({
      id: 4886,
      fromType: dialTypeId,
      toType: CoreTypeIds.Number,
      cost: 1,
      fn: { exec: () => NIL_VALUE },
    });
    const bareNumber = () => optional(param(CoreParameterId.AnonymousNumber, { anonymous: true }));
    const inline = (fnId: number, name: string, spec: BrainActionCallSpec, outType: string) =>
      new BrainTileSensorDef(
        name,
        mkActionDescriptor(
          "sensor",
          world.runtime.functions.register(fnId, name, false, { exec: () => NIL_VALUE }, mkCallDef(spec)),
          outType
        )
      );
    t.seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
    t.yes = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, world);
    t.spot = new BrainTileVariableDef("unmendable.spot", "spot", spotTypeId, "unmendable-spot");
    t.x = new BrainTileAccessorDef(spotTypeId, "x", CoreTypeIds.Number);
    t.soft = new BrainTileModifierDef("unmendable.soft");
    t.pace = new BrainTileParameterDef("unmendable.pace", CoreTypeIds.Number);
    t.reach = new BrainTileParameterDef("unmendable.reach", CoreTypeIds.Number);
    t.spotArg = new BrainTileParameterDef("unmendable.spotArg", spotTypeId, { hidden: true });
    t.locate = inline(4870, "unmendable-locate", bag(bareNumber()), spotTypeId);
    t.gauge = inline(4871, "unmendable-gauge", bag(bareNumber(), optional(mod("unmendable.soft"))), spotTypeId);
    t.probe = inline(
      4872,
      "unmendable-probe",
      bag(bareNumber(), optional(param("unmendable.pace", { optionalValue: true }))),
      spotTypeId
    );
    t.scope = inline(4873, "unmendable-scope", bag(bareNumber(), optional(param("unmendable.reach"))), spotTypeId);
    t.mark = inline(4876, "unmendable-mark", bag(bareNumber()), markTypeId);
    t.pairUp = inline(4877, "unmendable-pair-up", bag(bareNumber()), pairTypeId);
    t.stamp = inline(4887, "unmendable-stamp", bag(bareNumber()), tagTypeId);
    t.dial = inline(4888, "unmendable-dial", bag(bareNumber()), dialTypeId);
    t.on = new BrainTileAccessorDef(tagTypeId, "on", CoreTypeIds.Boolean);
    t.lit = new BrainTileAccessorDef(dialTypeId, "lit", CoreTypeIds.Boolean);
    t.wiggle = inline(4874, "unmendable-wiggle", bag(bareNumber()), CoreTypeIds.Number);
    t.hold = inline(
      4875,
      "unmendable-hold",
      bag(optional(param("unmendable.spotArg", { anonymous: true }))),
      CoreTypeIds.Boolean
    );
    t.num = new BrainTileVariableDef("unmendable.num", "num", CoreTypeIds.Number, "unmendable-num");
    t.anything = new BrainTileVariableDef("unmendable.anything", "anything", CoreTypeIds.Any, "unmendable-anything");
    t.unknown = new BrainTileVariableDef("unmendable.unknown", "unknown", CoreTypeIds.Unknown, "unmendable-unknown");
    t.meter = new BrainTileVariableDef("unmendable.meter", "meter", meterTypeId, "unmendable-meter");
    t.pair = new BrainTileVariableDef("unmendable.pair", "pair", pairTypeId, "unmendable-pair");
    const actuator = (fnId: number, name: string, spec: BrainActionCallSpec) =>
      new BrainTileActuatorDef(
        name,
        mkActionDescriptor(
          "actuator",
          world.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec))
        )
      );
    t.tow = actuator(
      4889,
      "unmendable-tow",
      bag(bareNumber(), optional(param("unmendable.reach")), optional(mod("unmendable.soft")))
    );
    t.anyArg = new BrainTileParameterDef("unmendable.anyArg", CoreTypeIds.Any, { hidden: true });
    t.cargo = new BrainTileParameterDef("unmendable.cargo", CoreTypeIds.Any);
    t.carry = actuator(
      4890,
      "unmendable-carry",
      bag(
        optional(param("unmendable.anyArg", { anonymous: true })),
        optional(param("unmendable.cargo")),
        optional(mod("unmendable.soft"))
      )
    );
    t.unkName = new BrainTileVariableDef(
      "unmendable.unkName",
      "unk name",
      CoreTypeNames.Unknown,
      "unmendable-unk-name"
    );
    world.shared.conversions.register({
      id: 4891,
      fromType: CoreTypeNames.Unknown,
      toType: CoreTypeIds.Number,
      cost: 1,
      fn: { exec: () => NIL_VALUE },
    });
    const codeTypeId = types.addStructType("UnmendableCode", { atomId: 1202, fields: List.empty() });
    const knotTypeId = types.addStructType("UnmendableKnot", { atomId: 1203, fields: List.empty() });
    const wrapTypeId = types.addStructType("UnmendableWrap", { atomId: 1204, fields: List.empty() });
    world.edit.operatorOverloads.binary(
      CoreOpId.EqualTo,
      codeTypeId,
      codeTypeId,
      CoreTypeIds.Buffer,
      4900,
      { exec: () => NIL_VALUE },
      false
    );
    world.edit.operatorOverloads.binary(
      CoreOpId.LessThan,
      knotTypeId,
      knotTypeId,
      knotTypeId,
      4901,
      { exec: () => NIL_VALUE },
      false
    );
    world.shared.conversions.register({
      id: 4902,
      fromType: wrapTypeId,
      toType: markTypeId,
      cost: 1,
      fn: { exec: () => NIL_VALUE },
    });
    t.markOf = inline(
      4903,
      "unmendable-mark-of",
      bag(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
      markTypeId
    );
    t.code = inline(4904, "unmendable-code", bag(bareNumber()), codeTypeId);
    t.codeVar = new BrainTileVariableDef("unmendable.code", "code", codeTypeId, "unmendable-code-var");
    t.knot = new BrainTileVariableDef("unmendable.knot", "knot", knotTypeId, "unmendable-knot");
    t.wrap = new BrainTileVariableDef("unmendable.wrap", "wrap", wrapTypeId, "unmendable-wrap");
    const qbTypeId = types.addStructType("UnmendableQb", { atomId: 1205, fields: List.empty() });
    for (const [opId, fnId] of [
      [CoreOpId.And, 4905],
      [CoreOpId.Or, 4906],
    ] as const) {
      world.edit.operatorOverloads.binary(
        opId,
        qbTypeId,
        CoreTypeIds.Boolean,
        CoreTypeIds.Boolean,
        fnId,
        { exec: () => TRUE_VALUE },
        false
      );
    }
    t.qb = inline(4907, "unmendable-qb", bag(bareNumber()), qbTypeId);
    const pnTypeId = types.addStructType("UnmendablePn", { atomId: 1206, fields: List.empty() });
    world.edit.operatorOverloads.binary(
      CoreOpId.LessThan,
      pnTypeId,
      CoreTypeIds.Nil,
      CoreTypeIds.Boolean,
      4908,
      { exec: () => TRUE_VALUE },
      false
    );
    t.pn = new BrainTileVariableDef("unmendable.pn", "pn", pnTypeId, "unmendable-pn");
    for (const tile of Object.values(t)) world.edit.tiles.registerTileDef(tile);
    const tile = (id: string) => world.edit.tiles.get(id)!;
    ops = {
      eq: tile(mkOperatorTileId(CoreOpId.EqualTo)),
      lt: tile(mkOperatorTileId(CoreOpId.LessThan)),
      plus: tile(mkOperatorTileId(CoreOpId.Add)),
      and: tile(mkOperatorTileId(CoreOpId.And)),
      or: tile(mkOperatorTileId(CoreOpId.Or)),
      not: tile(mkOperatorTileId(CoreOpId.Not)),
      assign: tile(mkOperatorTileId(CoreOpId.Assign)),
      open: tile(mkControlFlowTileId(CoreControlFlowId.OpenParen)),
      close: tile(mkControlFlowTileId(CoreControlFlowId.CloseParen)),
    };
  });

  /** The tiles the picker offers at the end of `tiles` on `side`, in either list. */
  function offers(tiles: IBrainTileDef[], side: RuleSide = RuleSide.When): IBrainTileDef[] {
    const context = buildInsertionContext({
      side,
      existingTiles: List.from(tiles),
    });
    const result = suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((s) => s.tileDef);
  }

  /** The ids of `tiles`, in order. */
  function ids(tiles: IBrainTileDef[]): string[] {
    return tiles.map((tile) => tile.tileId);
  }

  /** Whether `offered` holds a tile of `tile`'s id: the `true` literal here shares its id with core's. */
  function holds(offered: IBrainTileDef[], tile: IBrainTileDef): boolean {
    return offered.some((candidate) => candidate.tileId === tile.tileId);
  }

  test("into a call whose struct result waits for an accessor and that nothing can end, nothing is offered", () => {
    for (const [where, tiles, side] of [
      ["7 equal to locate 7", [t.seven, ops.eq, t.locate, t.seven], RuleSide.When],
      ["7 equal to locate 7 plus", [t.seven, ops.eq, t.locate, t.seven, ops.plus], RuleSide.When],
      ["7 equal to locate wiggle", [t.seven, ops.eq, t.locate, t.wiggle], RuleSide.When],
      ["$num gets locate 7", [t.num, ops.assign, t.locate, t.seven], RuleSide.Do],
      ["NOT locate 7", [ops.not, t.locate, t.seven], RuleSide.When],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles], side)), [], `${where}: nothing`);
    }
  });

  test("a parameter word without `optionalValue` does not make the call's result readable", () => {
    assert.deepEqual(
      ids(offers([t.seven, ops.eq, t.scope, t.seven])),
      [],
      "7 equal to scope 7: nothing, reach included"
    );
    assert.ok(!holds(offers([t.seven, ops.eq, t.scope]), t.seven), "7 equal to scope: no bare value");
    assert.ok(holds(offers([t.seven, ops.eq, t.scope]), t.x), "7 equal to scope: its accessor reads the result");
  });

  test("a bare value and an operator extending it are offered while a word that can end the call stays available", () => {
    for (const [where, call, word, wordName] of [
      ["gauge", t.gauge, t.soft, "soft"],
      ["probe", t.probe, t.pace, "pace"],
    ] as const) {
      const atCall = offers([t.seven, ops.eq, call]);
      assert.ok(holds(atCall, t.seven), `7 equal to ${where}: a bare value`);
      assert.ok(holds(atCall, t.x), `7 equal to ${where}: the accessor`);
      const afterValue = offers([t.seven, ops.eq, call, t.seven]);
      assert.ok(holds(afterValue, ops.plus), `7 equal to ${where} 7: an operator extending the value`);
      assert.ok(holds(afterValue, word), `7 equal to ${where} 7: the word that ends the call`);
      assert.ok(holds(offers([t.seven, ops.eq, call, t.seven, ops.plus]), t.seven), `7 equal to ${where} 7 plus: 7`);
      assert.ok(holds(offers([t.seven, ops.eq, call, t.seven, word]), t.x), `7 equal to ${where} 7 ${wordName}: x`);
    }
    assert.ok(!holds(offers([t.seven, ops.eq, t.locate]), t.seven), "7 equal to locate: no bare value");
    assert.ok(holds(offers([t.seven, ops.eq, t.locate]), t.x), "7 equal to locate: its accessor reads the result");
  });

  test("a call that is the whole content of an unclosed group stays readable through the closing parenthesis", () => {
    const grouped = offers([t.seven, ops.eq, ops.open, t.locate, t.seven]);
    assert.ok(holds(grouped, ops.plus), "7 equal to ( locate 7: an operator extending the value");
    assert.ok(holds(grouped, ops.close), "7 equal to ( locate 7: the closing parenthesis");
    assert.ok(holds(offers([t.seven, ops.eq, ops.open, t.locate]), t.seven), "7 equal to ( locate: a bare value");
  });

  test("an infix operator that takes the call as its own left operand and resolves over its result keeps the call's offers", () => {
    for (const [where, tiles] of [
      ["true AND mark 7", [t.yes, ops.and, t.mark, t.seven]],
      ["true OR mark 7", [t.yes, ops.or, t.mark, t.seven]],
      ["7 AND mark 7", [t.seven, ops.and, t.mark, t.seven]],
      ["true AND pairUp 7, equal to with nil on the right", [t.yes, ops.and, t.pairUp, t.seven]],
    ] as const) {
      const offered = offers([...tiles]);
      assert.ok(holds(offered, ops.plus), `${where}: an operator extending the value`);
      assert.ok(holds(offered, ops.eq), `${where}: equal to, taking the call as its left operand`);
    }
    // The operator follows once the open operand or group is complete.
    assert.ok(holds(offers([t.yes, ops.and, t.mark, t.seven, ops.plus]), t.seven), "true AND mark 7 plus: 7");
    assert.ok(holds(offers([t.yes, ops.and, t.mark, ops.open]), t.seven), "true AND mark (: 7");
  });

  test("an infix operator whose result is not accepted where the call stands does not make its result readable", () => {
    for (const [where, tiles] of [
      ["true AND stamp", [t.yes, ops.and, t.stamp]],
      ["7 equal to stamp", [t.seven, ops.eq, t.stamp]],
    ] as const) {
      const offered = offers([...tiles]);
      assert.ok(!holds(offered, t.seven), `${where}: no bare value`);
      assert.ok(holds(offered, t.on), `${where}: its accessor reads the result`);
    }
    assert.deepEqual(
      ids(offers([t.yes, ops.and, t.stamp, t.seven])),
      [],
      "true AND stamp 7: nothing, less-than included"
    );
  });

  test("an infix operator the picker does not offer over the call's result does not make it readable", () => {
    const offered = offers([t.yes, ops.or, t.dial]);
    assert.ok(!holds(offered, t.seven), "true OR dial: no bare value");
    assert.ok(holds(offered, t.lit), "true OR dial: its accessor reads the result");
    assert.deepEqual(ids(offers([t.yes, ops.or, t.dial, t.seven])), [], "true OR dial 7: nothing");
  });

  test("an infix operator that takes the call only inside a larger left operand does not make its result readable", () => {
    for (const [where, tiles] of [
      ["7 equal to mark 7", [t.seven, ops.eq, t.mark, t.seven]],
      ["7 equal to mark 7 plus", [t.seven, ops.eq, t.mark, t.seven, ops.plus]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles])), [], `${where}: nothing`);
    }
  });

  test("a complete value or call result waiting for an accessor offers each infix operator that reads it", () => {
    // Neither `Mark` nor the struct of `$pair` has a field, so no accessor reads them: equal-to alone does.
    const afterMark = offers([t.yes, ops.and, t.mark]);
    assert.ok(holds(afterMark, ops.eq), "true AND mark: equal to, taking the call as its left operand");
    assert.ok(holds(afterMark, t.seven), "true AND mark: its bare value, after which equal-to reads the result");
    assert.ok(holds(offers([t.yes, ops.or, t.mark]), ops.eq), "true OR mark: equal to");
    assert.ok(holds(offers([t.yes, ops.and, t.pair]), ops.eq), "true AND $pair: equal to, nil on the right");
    const grouped = offers([t.yes, ops.and, ops.open, t.pair]);
    assert.ok(holds(grouped, ops.eq), "true AND ( $pair: equal to");
    assert.ok(holds(grouped, ops.close), "true AND ( $pair: the closing parenthesis, before equal to");
  });

  test("an infix operator that does not read the waiting expression with an accepted result is not offered after it", () => {
    // After `7 equal to mark` an appended equal-to takes `7 equal to mark` as its left operand, and the operators
    // that bind tighter do not resolve over a `Mark`; less-than yields a `Tally` AND does not take; and every
    // operator that resolves over a `Dial` does so only through its conversion, which the picker does not offer over.
    assert.deepEqual(ids(offers([t.seven, ops.eq, t.mark])), [], "7 equal to mark: nothing");
    assert.ok(
      offers([t.yes, ops.and, t.stamp]).every((tile) => tile.kind !== "operator"),
      "true AND stamp: no operator, less-than included"
    );
    assert.ok(
      offers([t.yes, ops.or, t.dial]).every((tile) => tile.kind !== "operator"),
      "true OR dial: no operator, plus and the comparisons included"
    );
  });

  test("a call whose result is accepted where it stands keeps its offers", () => {
    for (const [where, tiles, side] of [
      ["locate 7 at the WHEN root", [t.locate, t.seven], RuleSide.When],
      ["hold locate 7, an argument of the struct type", [t.hold, t.locate, t.seven], RuleSide.When],
      [
        "$anything gets locate 7, a target that takes every value",
        [t.anything, ops.assign, t.locate, t.seven],
        RuleSide.Do,
      ],
    ] as const) {
      assert.ok(holds(offers([...tiles], side), ops.plus), `${where}: an operator extending the value`);
    }
  });

  test("at the open right operand of an operator no right operand makes resolve over its left operand, nothing is offered", () => {
    for (const [where, tiles] of [
      ["$spot AND", [t.spot, ops.and]],
      ["$spot OR", [t.spot, ops.or]],
      ["$spot plus", [t.spot, ops.plus]],
      ["$spot equal to", [t.spot, ops.eq]],
      ["$spot AND NOT", [t.spot, ops.and, ops.not]],
      ["$spot AND (", [t.spot, ops.and, ops.open]],
      ["$spot AND 7 plus", [t.spot, ops.and, t.seven, ops.plus]],
      ["hold ( $spot AND", [t.hold, ops.open, t.spot, ops.and]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles])), [], `${where}: nothing`);
    }
  });

  test("a left operand that converts to a type an overload takes keeps the right operand's offers", () => {
    assert.ok(holds(offers([t.seven, ops.and]), t.yes), "7 AND: a number converts to a boolean");
    assert.ok(holds(offers([t.seven, ops.or]), t.seven), "7 OR: a number converts to a boolean");
    assert.ok(holds(offers([t.meter, ops.plus]), t.seven), "$meter plus: the meter converts to a number");
  });

  test("an operator that resolves with nil on the right keeps what it offers", () => {
    const isNil = (tile: IBrainTileDef) =>
      tile.kind === "literal" && (tile as BrainTileLiteralDef).valueType === CoreTypeIds.Nil;
    assert.ok(offers([t.pair, ops.eq]).some(isNil), "$pair equal to: the nil literal");
    const afterNumber = offers([t.seven, ops.eq]);
    assert.ok(holds(afterNumber, t.seven), "7 equal to: a number");
  });

  test("a left operand of the any type is judged like any other: no right operand makes an operator resolve over it", () => {
    for (const [where, tiles] of [
      ["$anything AND", [t.anything, ops.and]],
      ["$anything plus", [t.anything, ops.plus]],
      ["$anything equal to", [t.anything, ops.eq]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles])), [], `${where}: nothing`);
    }
  });

  test("an infix operator no right operand makes resolve over its left operand is not mended once its right operand is complete", () => {
    for (const [where, tiles] of [
      ["$spot AND 7", [t.spot, ops.and, t.seven]],
      ["$spot plus 7", [t.spot, ops.plus, t.seven]],
      ["$spot AND 7 plus 7", [t.spot, ops.and, t.seven, ops.plus, t.seven]],
      ["$spot plus 7 AND, the sum a left operand", [t.spot, ops.plus, t.seven, ops.and]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles])), [], `${where}: nothing`);
    }
  });

  test("an infix operator no right operand makes resolve over its left operand is not mended inside a closed group", () => {
    // The left operand's type shows the problem whatever the right operand is, here one of the unknown type.
    for (const [where, tiles] of [
      ["( $spot AND $unknown )", [ops.open, t.spot, ops.and, t.unknown, ops.close]],
      ["NOT ( $spot AND $unknown )", [ops.not, ops.open, t.spot, ops.and, t.unknown, ops.close]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles])), [], `${where}: nothing`);
    }
  });

  test("a closed infix operator expression whose operand types it does not resolve over is not mended", () => {
    // `7 plus $spot` resolves over neither order of a number and a Spot; closed, no accessor reaches `$spot`.
    for (const [where, tiles] of [
      ["( 7 plus $spot )", [ops.open, t.seven, ops.plus, t.spot, ops.close]],
      ["7 plus $spot AND, the sum a left operand", [t.seven, ops.plus, t.spot, ops.and]],
      ["( 7 plus $spot ) AND", [ops.open, t.seven, ops.plus, t.spot, ops.close, ops.and]],
      ["scope 7 plus $spot reach, a bare value the word ends", [t.scope, t.seven, ops.plus, t.spot, t.reach]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles])), [], `${where}: nothing`);
    }
  });

  test("a closed prefix operator expression whose operand type it does not resolve over is not mended", () => {
    for (const [where, tiles] of [
      ["NOT $spot AND, the negation a left operand", [ops.not, t.spot, ops.and]],
      ["( NOT $spot )", [ops.open, ops.not, t.spot, ops.close]],
      ["( NOT $spot ) OR", [ops.open, ops.not, t.spot, ops.close, ops.or]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles])), [], `${where}: nothing`);
    }
  });

  test("an operator expression a placed tile can change keeps its offers", () => {
    // An accessor after `$spot` reads its field, so `7 plus $spot x` and `NOT $spot x` resolve.
    assert.ok(holds(offers([t.seven, ops.plus, t.spot]), t.x), "7 plus $spot: the accessor");
    assert.ok(holds(offers([ops.not, t.spot]), t.x), "NOT $spot: the accessor");
    assert.ok(holds(offers([ops.open, t.seven, ops.plus, t.spot]), t.x), "( 7 plus $spot: the accessor");
  });

  test("operators that resolve, directly or through a conversion, leave the side's offers untouched", () => {
    assert.ok(holds(offers([t.seven, ops.plus, t.seven]), ops.plus), "7 plus 7: an operator");
    assert.ok(
      holds(offers([ops.open, t.seven, ops.plus, t.seven, ops.close, ops.and]), t.yes),
      "( 7 plus 7 ) AND: a value"
    );
    assert.ok(
      holds(offers([ops.open, t.seven, ops.and, t.yes, ops.close, ops.or]), t.yes),
      "( 7 AND true ) OR: a value"
    );
    assert.ok(
      holds(offers([ops.open, t.meter, ops.plus, t.seven, ops.close, ops.plus]), t.seven),
      "( $meter plus 7 ) plus: 7"
    );
    assert.ok(holds(offers([ops.not, t.seven, ops.or]), t.yes), "NOT 7 OR: a value");
  });

  test("a closed parameter value whose type its argument does not take is not mended", () => {
    for (const [where, tiles] of [
      ["tow reach $spot soft", [t.tow, t.reach, t.spot, t.soft]],
      ["tow reach $spot 7, the bare value ending it", [t.tow, t.reach, t.spot, t.seven]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles], RuleSide.Do)), [], `${where}: nothing`);
    }
    assert.deepEqual(ids(offers([t.scope, t.reach, t.spot, t.seven])), [], "scope reach $spot 7: nothing");
  });

  test("a closed bare value whose type its argument does not take is not mended", () => {
    for (const [where, tiles] of [
      ["tow $spot reach", [t.tow, t.spot, t.reach]],
      ["tow $spot soft", [t.tow, t.spot, t.soft]],
      ["tow $spot reach 7", [t.tow, t.spot, t.reach, t.seven]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles], RuleSide.Do)), [], `${where}: nothing`);
    }
    assert.deepEqual(ids(offers([t.gauge, t.spot, t.soft])), [], "gauge $spot soft: nothing");
  });

  test("a closed value inside a nested call's arguments whose type its argument does not take is not mended", () => {
    // `wiggle` claims `$spot` as its bare value; `reach` and `soft` are not wiggle's, so they end it and stand in tow.
    for (const [where, tiles] of [
      ["tow wiggle $spot reach", [t.tow, t.wiggle, t.spot, t.reach]],
      ["tow wiggle $spot soft", [t.tow, t.wiggle, t.spot, t.soft]],
      ["tow reach wiggle $spot soft", [t.tow, t.reach, t.wiggle, t.spot, t.soft]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles], RuleSide.Do)), [], `${where}: nothing`);
    }
  });

  test("a closed value its argument takes through a registered conversion keeps the side's offers", () => {
    assert.ok(holds(offers([t.tow, t.meter, t.soft], RuleSide.Do), t.reach), "tow $meter soft: reach");
    const afterWord = offers([t.tow, t.meter, t.reach], RuleSide.Do);
    assert.ok(holds(afterWord, t.seven), "tow $meter reach: a number for reach");
    assert.ok(holds(offers([t.tow, t.reach, t.meter, t.soft], RuleSide.Do), t.seven), "tow reach $meter soft: 7");
  });

  test("the last value of an open call stands on the spine and keeps its accessor offers", () => {
    for (const [where, tiles] of [
      ["tow $spot", [t.tow, t.spot]],
      ["tow reach $spot", [t.tow, t.reach, t.spot]],
      ["tow wiggle $spot", [t.tow, t.wiggle, t.spot]],
    ] as const) {
      assert.ok(holds(offers([...tiles], RuleSide.Do), t.x), `${where}: the accessor`);
    }
    assert.ok(holds(offers([t.tow, t.spot, t.x, t.soft], RuleSide.Do), t.reach), "tow $spot x soft: reach");
  });

  test("an argument of the any type takes every value, so a closed value there keeps the side's offers", () => {
    for (const [where, tiles] of [
      ["carry cargo $spot soft", [t.carry, t.cargo, t.spot, t.soft]],
      ["carry $spot cargo", [t.carry, t.spot, t.cargo]],
      ["carry cargo $unknown soft", [t.carry, t.cargo, t.unknown, t.soft]],
      ["carry $anything cargo", [t.carry, t.anything, t.cargo]],
    ] as const) {
      assert.ok(holds(offers([...tiles], RuleSide.Do), t.seven), `${where}: a value`);
    }
  });

  test("a left operand that declares the unknown type is judged by it: no right operand makes an operator resolve", () => {
    for (const [where, tiles] of [
      ["$unknown plus", [t.unknown, ops.plus]],
      ["$unknown AND", [t.unknown, ops.and]],
      ["$unknown equal to", [t.unknown, ops.eq]],
      ["$unknown plus 7", [t.unknown, ops.plus, t.seven]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles])), [], `${where}: nothing`);
    }
    // The resolvers decide: a registered conversion from the type name reaches a number, so plus resolves.
    assert.ok(holds(offers([t.unkName, ops.plus]), t.seven), "$unkName plus: 7");
  });

  test("a right operand that declares the unknown type in a closed operator expression is judged by it", () => {
    for (const [where, tiles] of [
      ["( 7 plus $unknown )", [ops.open, t.seven, ops.plus, t.unknown, ops.close]],
      ["7 plus $unknown AND, the sum a left operand", [t.seven, ops.plus, t.unknown, ops.and]],
      ["( NOT $unknown )", [ops.open, ops.not, t.unknown, ops.close]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles])), [], `${where}: nothing`);
    }
  });

  test("a struct value or call an infix operator reads where it stands is offered where a value starts", () => {
    // Placed there, `$pair` is read by equal-to with nil on the right, and `mark` and `markOf` by equal-to with a
    // `Mark`: the operator binds to the value as its own left operand and yields a boolean, which AND, OR and NOT
    // take. `markOf` is read once its required bare value is complete. No accessor reads any of them.
    for (const [where, tiles] of [
      ["true AND", [t.yes, ops.and]],
      ["true OR", [t.yes, ops.or]],
      ["true AND (", [t.yes, ops.and, ops.open]],
      ["NOT (", [ops.not, ops.open]],
    ] as const) {
      const offered = offers([...tiles]);
      for (const tile of [t.pair, t.mark, t.markOf]) {
        assert.ok(holds(offered, tile), `${where}: ${tile.tileId}`);
      }
    }
  });

  test("a struct is not offered where an operator appended after it takes a larger left operand", () => {
    // After `7 equal to $pair` an appended equal-to takes the comparison as its left operand; after `NOT $pair`
    // the prefix operator binds tighter than equal-to, which takes the negation.
    for (const [where, tiles] of [
      ["7 equal to", [t.seven, ops.eq]],
      ["NOT", [ops.not]],
    ] as const) {
      const offered = offers([...tiles]);
      assert.deepEqual(ids([t.pair, t.mark, t.markOf].filter((tile) => holds(offered, tile))), [], `${where}: none`);
    }
  });

  test("a struct whose reading operator yields a result not accepted there, or that an operator takes only through a conversion, is not offered", () => {
    // Equal-to yields a buffer from a `Code`, which AND does not take; less-than yields a `Knot`, which AND does
    // not take; and equal-to resolves over a `Wrap` only through its conversion to a `Mark`.
    const offered = offers([t.yes, ops.and]);
    const struct = [t.codeVar, t.code, t.knot, t.wrap];
    assert.deepEqual(ids(struct.filter((tile) => holds(offered, tile))), [], "true AND: none");
  });

  test("an infix operator whose result neither fits nor converts where the struct stands does not read it", () => {
    assert.deepEqual(ids(offers([t.yes, ops.and, t.codeVar])), [], "true AND $code: nothing, equal to included");
    assert.deepEqual(ids(offers([t.yes, ops.and, t.code])), [], "true AND code: nothing, its bare value included");
    assert.deepEqual(ids(offers([t.yes, ops.and, t.code, t.seven])), [], "true AND code 7: nothing");
  });

  test("a struct an accessor reads to a value accepted where a value starts is offered", () => {
    const offered = offers([t.yes, ops.and]);
    assert.ok(holds(offered, t.stamp), "true AND: stamp, whose accessor reads a boolean");
    assert.ok(holds(offers([t.seven, ops.plus]), t.spot), "7 plus: $spot, whose accessor reads a number");
  });

  test("a closed argument value that declares the unknown type is judged by it: a typed argument does not take it", () => {
    for (const [where, tiles] of [
      ["tow $unknown soft", [t.tow, t.unknown, t.soft]],
      ["tow reach $unknown soft", [t.tow, t.reach, t.unknown, t.soft]],
    ] as const) {
      assert.deepEqual(ids(offers([...tiles], RuleSide.Do)), [], `${where}: nothing`);
    }
  });

  test("no tile of an enclosing call is offered while a call inside it leaves a result waiting for an accessor", () => {
    // `qb 7` as tow's `reach` value is a `Qb` where a number is taken, read only by AND or OR after it; `gauge 7`
    // there is a `Spot` its `soft` can end before `x` reads it. A bare value or word of tow, or of scope, would end
    // the call unread, so none is offered; the inner call's own word and the operators reading or extending its
    // last value are.
    for (const [where, tiles, side, kept] of [
      ["tow reach qb 7", [t.tow, t.reach, t.qb, t.seven], RuleSide.Do, [ops.and, ops.plus]],
      ["tow reach gauge 7", [t.tow, t.reach, t.gauge, t.seven], RuleSide.Do, [t.soft, ops.plus]],
      ["scope reach gauge 7", [t.scope, t.reach, t.gauge, t.seven], RuleSide.When, [t.soft, ops.plus]],
    ] as const) {
      const offered = offers([...tiles], side);
      for (const tile of [t.seven, t.num, ops.open]) assert.ok(!holds(offered, tile), `${where}: no ${tile.tileId}`);
      for (const tile of kept) assert.ok(holds(offered, tile), `${where}: ${tile.tileId}`);
    }
    assert.ok(!holds(offers([t.tow, t.reach, t.qb, t.seven], RuleSide.Do), t.soft), "tow reach qb 7: no soft");
    assert.ok(!holds(offers([t.tow, t.gauge, t.seven], RuleSide.Do), t.reach), "tow gauge 7: no reach");
  });

  test("a closing parenthesis is not offered around more than a call whose result waits for an accessor", () => {
    // Closed, `( true AND mark 7 )` holds a `Mark` AND does not take, and `( 7 plus gauge 7 )` a `Spot` plus does
    // not take; a group holding exactly the call closes before the operator or accessor that reads it.
    assert.ok(!holds(offers([ops.open, t.yes, ops.and, t.mark, t.seven]), ops.close), "( true AND mark 7: no )");
    assert.ok(
      !holds(offers([t.tow, ops.open, t.seven, ops.plus, t.gauge, t.seven], RuleSide.Do), ops.close),
      "tow ( 7 plus gauge 7: no )"
    );
    assert.ok(holds(offers([t.yes, ops.and, ops.open, t.mark, t.seven]), ops.close), "true AND ( mark 7: )");
    assert.ok(holds(offers([t.tow, t.reach, ops.open, t.qb, t.seven], RuleSide.Do), ops.close), "tow reach ( qb 7: )");
  });

  test("an enclosing call's tiles stay offered after a call whose result is accepted where it stands", () => {
    // `cargo` takes every value, a `Spot` included.
    for (const [where, tiles] of [
      ["tow reach wiggle 7", [t.tow, t.reach, t.wiggle, t.seven]],
      ["carry cargo locate 7", [t.carry, t.cargo, t.locate, t.seven]],
    ] as const) {
      const offered = offers([...tiles], RuleSide.Do);
      assert.ok(holds(offered, t.soft), `${where}: soft`);
      assert.ok(holds(offered, t.seven), `${where}: a bare value`);
    }
    assert.ok(holds(offers([ops.open, t.yes, ops.and, t.wiggle, t.seven]), ops.close), "( true AND wiggle 7: )");
  });

  test("where only an overload taking nil on the right takes the left operand, the nil literal and a group start", () => {
    // `$pair` is compared with nil alone: `$pair equal to ( nil )` and `$pair equal to ( ( nil ) )` build, and no
    // other right operand does, inside a group or not.
    const isNil = (tile: IBrainTileDef) =>
      tile.kind === "literal" && (tile as BrainTileLiteralDef).valueType === CoreTypeIds.Nil;
    for (const [where, tiles] of [
      ["$pair equal to", [t.pair, ops.eq]],
      ["true AND $pair equal to", [t.yes, ops.and, t.pair, ops.eq]],
      ["true AND $pair equal to (", [t.yes, ops.and, t.pair, ops.eq, ops.open]],
      ["true AND $pair equal to ( (", [t.yes, ops.and, t.pair, ops.eq, ops.open, ops.open]],
    ] as const) {
      const offered = offers([...tiles]);
      assert.ok(offered.some(isNil), `${where}: the nil literal`);
      assert.deepEqual(ids(offered.filter((tile) => !isNil(tile))), [ops.open.tileId], `${where}: and ( alone`);
    }
  });

  test("a group where an overload takes more than nil on the right keeps the values it takes", () => {
    assert.ok(holds(offers([t.seven, ops.eq, ops.open]), t.seven), "7 equal to (: 7");
    assert.ok(holds(offers([t.yes, ops.and, t.mark, ops.eq, ops.open]), t.mark), "true AND mark equal to (: mark");
  });

  test("any infix operator whose only overload for the left operand takes nil on the right offers the nil literal", () => {
    // `$pn less than nil` and `$pn less than ( nil )` build, and no other right operand does: the nil literal is
    // offered by the same test as after equal-to, inside groups or not and under an enclosing operator.
    const isNil = (tile: IBrainTileDef) =>
      tile.kind === "literal" && (tile as BrainTileLiteralDef).valueType === CoreTypeIds.Nil;
    for (const [where, tiles] of [
      ["$pn less than", [t.pn, ops.lt]],
      ["$pn less than (", [t.pn, ops.lt, ops.open]],
      ["$pn less than ( (", [t.pn, ops.lt, ops.open, ops.open]],
      ["true AND $pn less than", [t.yes, ops.and, t.pn, ops.lt]],
      ["NOT ( $pn less than", [ops.not, ops.open, t.pn, ops.lt]],
    ] as const) {
      const offered = offers([...tiles]);
      assert.ok(offered.some(isNil), `${where}: the nil literal`);
      assert.deepEqual(ids(offered.filter((tile) => !isNil(tile))), [ops.open.tileId], `${where}: and ( alone`);
    }
  });

  test("the nil literal is not offered after an infix operator with no overload taking the left operand and nil", () => {
    // Number has no less-than or plus overload with nil on the right, so `7 less than nil` and `7 plus nil` do not
    // build; and an equal-to after the nil literal there would bind to the whole comparison or sum, not to nil.
    const isNil = (tile: IBrainTileDef) =>
      tile.kind === "literal" && (tile as BrainTileLiteralDef).valueType === CoreTypeIds.Nil;
    for (const [where, tiles] of [
      ["7 less than", [t.seven, ops.lt]],
      ["7 plus", [t.seven, ops.plus]],
    ] as const) {
      const offered = offers([...tiles]);
      assert.ok(holds(offered, t.seven), `${where}: 7`);
      assert.ok(!offered.some(isNil), `${where}: no nil literal`);
    }
  });
});

// ---- Argument offers read off the parse ----

/**
 * The picker reads every fact of matching off a parse of the tiles before the
 * position, and what a call declares off its definition ("Open-End Parsing" of
 * `docs/devs/call-spec-matching.md`): the open-end parse gates the position and
 * keeps a match that waits for a tile; the default parse is a second reading
 * where it shows no problem and is another tree; a word or a value is offered
 * where its own trial places it in a call. The specs use the grammar kit's
 * words (`m` a modifier, `p` a parameter, `pv` one declaring `optionalValue`,
 * `anon` a bare number, `astr` a bare string, `aany` an untyped one); `offers`
 * lists the kit's symbols the picker offers at the end of `[call, ...prefix]`
 * on a DO side, and `complete` whether it offers the closing parenthesis at the
 * end of `[(, sensor, ...prefix]`, the sensor of the same spec, which it does
 * exactly when the call reads complete there.
 */
describe("Argument offers read off the parse", () => {
  let kitServices: BrainServices;
  let harness: __test__GrammarHarness;
  const { m, p, pv, anon, astr, aany, named } = grammar;

  before(() => {
    kitServices = __test__removeCoreValueShapers(__test__createBrainServices());
    harness = grammar.createHarness(kitServices, { firstFnId: 56000 });
  });

  /** What the picker offers of the spec's own symbols at the end of `prefix`, and whether it reads the call complete. */
  function reading(spec: BrainActionCallSpec, prefix: string): { offers: string[]; complete: boolean } {
    const subject = grammar.pickerSubject(harness, kitServices, spec, grammar.printSpec(spec));
    const read = grammar.pickerReading(harness, kitServices, subject, grammar.symbols(subject.alphabet, prefix));
    return { offers: [...read.offered].sort(), complete: read.complete };
  }

  /** The kit's tile of the symbol named `name` of `spec`'s alphabet. */
  function symbolTile(spec: BrainActionCallSpec, name: string): IBrainTileDef {
    const symbol = grammar.alphabetOf(spec).find((s) => s.name === name);
    assert.ok(symbol, name);
    return harness.tileOf(symbol);
  }

  /** The ids the picker offers after `tiles` on `side`, from `offerable` and the services' catalog. */
  function offeredAfter(tiles: IBrainTileDef[], offerable: IBrainTileDef[], side = RuleSide.Do): string[] {
    const catalog = new TileCatalog();
    for (const tile of offerable) if (!catalog.has(tile.tileId)) catalog.add(tile);
    const result = suggestTiles(
      { ruleSide: side, tilesBefore: List.from(tiles) },
      List.from<ITileCatalog>([kitServices.edit.tiles, catalog]),
      kitServices
    );
    return [...result.exact.toArray(), ...result.withConversion.toArray()].map((s) => s.tileDef.tileId);
  }

  describe("a match the open end keeps", () => {
    test("optional(seq(m A, m B)) after A: B continues the waiting match, and the call is not complete", () => {
      assert.deepEqual(reading(optional(seq(m("A"), m("B"))), "A"), { offers: ["B"], complete: false });
    });

    test("choice(seq(m A, m B), m A) after A: B continues, and the default reading completes the call", () => {
      assert.deepEqual(reading(choice(seq(m("A"), m("B")), m("A")), "A"), { offers: ["B"], complete: true });
    });

    test("repeated(seq(m A, anon), min 2): after A its value, after A 1 the second repetition's word", () => {
      const spec = repeated(seq(m("A"), anon()), { min: 2 });
      assert.deepEqual(reading(spec, "A"), { offers: ["1"], complete: false });
      assert.deepEqual(reading(spec, "A 1"), { offers: ["A"], complete: false });
    });

    test("bag(seq(m A, anon), m C) after A: the item's value, and no other item before it", () => {
      assert.deepEqual(reading(bag(seq(m("A"), anon()), m("C")), "A"), { offers: ["1"], complete: false });
    });

    test("seq(optional(m A), anon) after A: the value, and A no more", () => {
      assert.deepEqual(reading(seq(optional(m("A")), anon()), "A"), { offers: ["1"], complete: false });
    });

    test("choice(seq(anon, m A), seq(anon string, m B)): each value's own option continues", () => {
      const spec = choice(seq(anon(), m("A")), seq(astr(), m("B")));
      assert.deepEqual(reading(spec, "1"), { offers: ["A"], complete: false });
      assert.deepEqual(reading(spec, '"s"'), { offers: ["B"], complete: false });
    });

    test("optional(seq(anon, m A, anon)): after 1 the word, after 1 A the second value", () => {
      const spec = optional(seq(anon(), m("A"), anon()));
      assert.deepEqual(reading(spec, "1"), { offers: ["A"], complete: false });
      assert.deepEqual(reading(spec, "1 A"), { offers: ["1"], complete: false });
    });

    test("choice(seq(anon, m X), seq(anon string, m X)): after a value of either type the modifier", () => {
      const spec = choice(seq(anon(), m("X")), seq(astr(), m("X")));
      assert.deepEqual(reading(spec, "1").offers, ["X"]);
      assert.deepEqual(reading(spec, '"s"').offers, ["X"]);
    });
  });

  describe("a lone word a tile follows keeps no match", () => {
    test("choice(seq(p P, m A, m B), seq(pv P, m A)) after P A: the side is free of problems and the call complete", () => {
      const spec = choice(seq(p("P"), m("A"), m("B")), seq(pv("P"), m("A")));
      assert.deepEqual(reading(spec, "P A"), { offers: [], complete: true });
    });

    test("choice(seq(p P, choice(seq(m A, m B))), seq(pv P, m A)) after P A: the same", () => {
      const spec = choice(seq(p("P"), choice(seq(m("A"), m("B")))), seq(pv("P"), m("A")));
      assert.deepEqual(reading(spec, "P A"), { offers: [], complete: true });
    });
  });

  describe("a word after a lone parameter word is offered where its own trial takes it", () => {
    test("choice(seq(p P, m A), seq(pv P, m B)) after P: its value, and B, which binds P to the option declaring optionalValue", () => {
      const spec = choice(seq(p("P"), m("A")), seq(pv("P"), m("B")));
      assert.deepEqual(reading(spec, "P").offers, ["1", "B"]);
    });

    test("choice(seq(p P, choice(seq(m A, m B))), seq(pv P, m A)) after P: its value, and A, which binds P the same way", () => {
      const spec = choice(seq(p("P"), choice(seq(m("A"), m("B")))), seq(pv("P"), m("A")));
      assert.deepEqual(reading(spec, "P").offers, ["1", "A"]);
    });

    test("seq(p P, m A) after P: its value only, since A strands the lone word", () => {
      assert.deepEqual(reading(seq(p("P"), m("A")), "P").offers, ["1"]);
    });
  });

  describe("seq order, repeats, choices in repeats and conditionals", () => {
    test("seq(m A, anon) at the call offers A and no value", () => {
      assert.deepEqual(reading(seq(m("A"), anon()), "").offers, ["A"]);
    });

    test("seq(optional(m A), anon) after the value does not offer A", () => {
      assert.deepEqual(reading(seq(optional(m("A")), anon()), "1").offers, []);
    });

    test("a repeat's max is counted over the repeat, whichever option each repetition took", () => {
      const spec = bag(repeated(choice(m("A"), m("B")), { max: 2 }), optional(m("X")));
      assert.deepEqual(reading(spec, "A B").offers, ["X"]);
      assert.deepEqual(reading(spec, "A").offers, ["A", "B", "X"]);
    });

    test("a choice inside a repeat chooses anew at each repetition", () => {
      assert.deepEqual(reading(repeated(choice(m("A"), m("B"))), "A").offers, ["A", "B"]);
    });

    test("a conditional that kept its else branch does not offer the then word", () => {
      const spec = bag(optional(named("l", m("L"))), conditional("l", m("A"), m("Y")));
      assert.deepEqual(reading(spec, "Y L"), { offers: [], complete: true });
      assert.deepEqual(reading(spec, "L").offers, ["A"]);
    });
  });

  describe("a bare value is held to the tier of its own type", () => {
    test("in a continued repeat of a typed option a number continues and a string is turned away", () => {
      const spec = bag(choice(repeated(anon()), astr()), optional(m("X")));
      assert.deepEqual(reading(spec, "1 X").offers, ["1"]);
      assert.deepEqual(reading(spec, '"s" X').offers, []);
    });

    test("in a continued repeat of strings a number is turned away though it converts to a string", () => {
      const spec = bag(choice(repeated(astr()), anon()), optional(m("X")));
      assert.deepEqual(reading(spec, '"s" X').offers, ['"s"']);
    });

    test("beside an untyped argument a number continues its repeat, where a value of an undeclared type is turned away", () => {
      const spec = choice(repeated(anon()), aany());
      assert.deepEqual(reading(spec, "1").offers, ["1"]);
      assert.deepEqual(reading(bag(spec, optional(m("X"))), "1 X").offers, ["1"]);
    });

    test("an untyped argument in a seq beside a number repeat: after 1 the word and a number", () => {
      const spec = choice(seq(aany(), m("A")), repeated(anon()));
      assert.deepEqual(reading(spec, "1").offers, ["1", "A"]);
    });

    test("in an empty group that is a bare value's whole value, nil is held to its own type as every value there is", () => {
      // After `1` the number repeat goes on; a value of the nil type goes to
      // the untyped argument, which the repeat already passed, so `( nil )`
      // completes no call and nil is withheld where the number is offered.
      const spec = choice(repeated(anon()), aany());
      const subject = grammar.pickerSubject(harness, kitServices, spec, grammar.printSpec(spec));
      const one = symbolTile(spec, "1");
      const open = kitServices.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
      const nil = kitServices.edit.tiles
        .getAll()
        .toArray()
        .find((t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Nil)!;
      const extra = new TileCatalog();
      extra.add(open);
      extra.add(nil);
      const offeredAt = (tiles: IBrainTileDef[]) => {
        const catalogs = List.from<ITileCatalog>([...subject.catalogs.toArray(), extra]);
        const result = suggestTiles({ ruleSide: RuleSide.Do, tilesBefore: List.from(tiles) }, catalogs, kitServices);
        return [...result.exact.toArray(), ...result.withConversion.toArray()].map((s) => s.tileDef.tileId);
      };
      const offered = offeredAt([subject.call, one, open]);
      assert.ok(offered.includes(one.tileId), "the number continues the repeat");
      assert.ok(!offered.includes(nil.tileId), "nil is not taken there");
      assert.ok(offeredAt([subject.call, open]).includes(nil.tileId), "nil starts the untyped argument");
    });
  });

  test("an unclosed group a further argument follows offers nothing", () => {
    const spec = bag(repeated(anon()));
    const call = harness.mkCall(spec);
    const one = symbolTile(spec, "1");
    const open = kitServices.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    assert.deepEqual(offeredAfter([call, open, one, one], [one]), []);
    assert.ok(offeredAfter([call, open, one], [one]).length > 0, "before the further argument the group is open");
  });

  describe("nested calls", () => {
    const outer = seq(anon(), pv("P"), m("A"));
    const inner = optional(seq(p("P"), m("A"), m("B")));

    test("an inner call sharing the outer call's words keeps its waiting match; the default reading completes both", () => {
      const head = harness.mkCall(outer);
      const sensor = harness.mkSensor(inner, true);
      const [P, A, B, one] = ["P", "A", "B", "1"].map((name) => symbolTile(inner, name));
      const offers = offeredAfter([head, sensor, P, one, A], [P, A, B, one]);
      assert.ok(offers.includes(B.tileId), "the inner call's B continues its match");
      // In a group, with the outer call inline: the default parse gives the
      // inner call no tile and `P 1 A` to the outer call, which is complete.
      const open = kitServices.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
      const close = mkControlFlowTileId(CoreControlFlowId.CloseParen);
      const grouped = offeredAfter(
        [open, harness.mkSensor(outer, true), sensor, P, one, A],
        [P, A, B, one],
        RuleSide.When
      );
      assert.ok(grouped.includes(B.tileId), "in a group, B continues the inner match");
      assert.ok(grouped.includes(close), "the default reading completes both calls");
    });

    test("with the words apart, the inner call's waiting match offers its word and not the outer call's", () => {
      const own = grammar.withWordPrefix(inner, "i");
      const head = harness.mkCall(outer);
      const sensor = harness.mkSensor(own, true);
      const [iP, iA, iB, one] = ["iP", "iA", "iB", "1"].map((name) => symbolTile(own, name));
      const [P, A] = ["P", "A"].map((name) => symbolTile(outer, name));
      const offers = offeredAfter([head, sensor, iP, one, iA], [iP, iA, iB, one, P, A]);
      assert.ok(offers.includes(iB.tileId), "the inner call's word continues its match");
      assert.ok(!offers.includes(P.tileId) && !offers.includes(A.tileId), "the outer call waits for the inner one");
    });

    test("an outer and an inner call each with a waiting match: the word continuing either is offered", () => {
      // After `O I A` the open end keeps A in I, waiting for B. With D placed
      // instead, the inner optional fails at D and gives A back, and the outer
      // optional takes `A D`: D's own trial places it in O with no problem.
      const outerSpec = seq(anon(), optional(seq(m("A"), m("D"))));
      const innerSpec = optional(seq(m("A"), m("B")));
      const head = harness.mkCall(outerSpec);
      const sensor = harness.mkSensor(innerSpec, true);
      const [A, B] = ["A", "B"].map((name) => symbolTile(innerSpec, name));
      const D = symbolTile(outerSpec, "D");
      const offers = offeredAfter([head, sensor, A], [A, B, D]);
      assert.ok(offers.includes(B.tileId), "B continues the inner call's match");
      assert.ok(offers.includes(D.tileId), "D continues the outer call's match once the inner one gives A back");
    });

    test("the inner call waits under a prefix operator, as an infix operand and in a group alike", () => {
      const sensor = harness.mkSensor(inner, true);
      const [P, A, B, one] = ["P", "A", "B", "1"].map((name) => symbolTile(inner, name));
      const not = kitServices.edit.tiles.get(mkOperatorTileId(CoreOpId.Not))!;
      const add = kitServices.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
      const open = kitServices.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
      for (const [where, before] of [
        ["under a prefix operator", [not]],
        ["as an infix operand", [one, add]],
        ["in a group", [open]],
      ] as const) {
        const offers = offeredAfter([...before, sensor, P, one, A], [P, A, B, one], RuleSide.When);
        assert.ok(offers.includes(B.tileId), `${where}: B continues the inner match`);
      }
    });
  });

  describe("a value whose field goes to the call around the one that holds the position", () => {
    // `Trial mark` is a struct with a number field `x`. The inline sensor
    // `inner` takes a mark and a number in a one-option choice around a bag,
    // so each value is held to the tier of its type; the actuator `outer`
    // takes a bare number, which `inner` fills, and a bare boolean.
    let markVar: IBrainTileDef;
    let fieldX: IBrainTileDef;
    let outer: IBrainTileDef;
    let inner: IBrainTileDef;
    let one: IBrainTileDef;

    before(() => {
      const types = kitServices.runtime.types;
      const markType = types.addStructType("TrialMark", {
        atomId: 1300,
        fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
      });
      kitServices.edit.tiles.registerTileDef(new BrainTileParameterDef("anon.TrialMark", markType, { hidden: true }));
      markVar = new BrainTileVariableDef("trial.mark", "mark", markType, "trial-mark");
      fieldX = new BrainTileAccessorDef(markType, "x", CoreTypeIds.Number);
      const markArg = param("anon.TrialMark", { anonymous: true });
      const numberArg = param(CoreParameterId.AnonymousNumber, { anonymous: true });
      const fns = kitServices.runtime.functions;
      inner = new BrainTileSensorDef(
        "trial-inner",
        mkActionDescriptor(
          "sensor",
          fns.register(
            4891,
            "trial-inner",
            false,
            { exec: () => NIL_VALUE },
            mkCallDef(choice(bag(optional(markArg), optional(numberArg))))
          ),
          CoreTypeIds.Number
        )
      );
      outer = new BrainTileActuatorDef(
        "trial-outer",
        mkActionDescriptor(
          "actuator",
          fns.register(
            4892,
            "trial-outer",
            false,
            { exec: () => VOID_VALUE },
            mkCallDef(
              bag(
                optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
                optional(param(CoreParameterId.AnonymousBoolean, { anonymous: true }))
              )
            )
          )
        )
      );
      one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, kitServices);
    });

    test("an open value whose field the call around it takes is offered that field", () => {
      // `outer inner 1 $mark x`: the field is a number, which `inner` turns
      // away (its number argument is filled), so the value `$mark x` goes to
      // `outer`, whose boolean argument takes a number by a conversion.
      const offers = offeredAfter([outer, inner, one, markVar], [fieldX]);
      assert.ok(offers.includes(fieldX.tileId));
    });
  });

  test("after `nil equal to` only a value the operator resolves over with nil on the left is offered", () => {
    // The overloads of equal-to share no right-operand type over nil, so each
    // value is held to its own type where equal-to resolves over the two.
    const opaqueType = kitServices.runtime.types.addStructType("TrialOpaque", { atomId: 1301, fields: List.empty() });
    const opaque = new BrainTileVariableDef("trial.opaque", "opaque", opaqueType, "trial-opaque");
    const nil = kitServices.edit.tiles.get(mkLiteralTileId(CoreTypeIds.Nil, "nil"))!;
    const eq = kitServices.edit.tiles.get(mkOperatorTileId(CoreOpId.EqualTo))!;
    const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, kitServices);
    const offered = offeredAfter([nil, eq], [opaque, one], RuleSide.When);
    assert.ok(!offered.includes(opaque.tileId), "a struct equal-to does not resolve over");
    assert.ok(offered.includes(one.tileId), "a number, which equal-to compares with nil");
  });

  test("`$pair equal to 7`, a number where equal-to takes a pair with nil alone, offers nothing", () => {
    const pairType = kitServices.runtime.types.addStructType("TrialPair", { atomId: 1302, fields: List.empty() });
    kitServices.edit.operatorOverloads.binary(
      CoreOpId.EqualTo,
      pairType,
      CoreTypeIds.Nil,
      CoreTypeIds.Boolean,
      4893,
      { exec: () => TRUE_VALUE },
      false
    );
    const pair = new BrainTileVariableDef("trial.pair", "pair", pairType, "trial-pair");
    const eq = kitServices.edit.tiles.get(mkOperatorTileId(CoreOpId.EqualTo))!;
    const seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, kitServices);
    assert.deepEqual(offeredAfter([pair, eq, seven], [], RuleSide.When), []);
    assert.ok(offeredAfter([pair, eq], [], RuleSide.When).includes(mkLiteralTileId(CoreTypeIds.Nil, "nil")));
  });

  describe("an open value", () => {
    let world: BrainServices;
    let worldCatalog: ITileCatalog;
    const word = (id: string) => worldCatalog.get(`tile.modifier->${corpus.prefix}${id}`)!;

    before(() => {
      world = __test__removeCoreValueShapers(
        createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices
      );
      worldCatalog = world.edit.tiles;
    });

    /** The accessor ids the picker offers after `tiles` on a DO side. */
    function accessorsAfter(tiles: IBrainTileDef[]): string[] {
      const result = suggestTiles(
        { ruleSide: RuleSide.Do, tilesBefore: List.from(tiles) },
        List.from<ITileCatalog>([worldCatalog]),
        world
      );
      return [...result.exact.toArray(), ...result.withConversion.toArray()]
        .filter((s) => s.tileDef.kind === "accessor")
        .map((s) => s.tileDef.tileId)
        .sort();
    }

    test("a struct value in a choice of typed arguments is offered the accessors whose field type the parser takes there", () => {
      const place = worldCatalog.get(`tile.actuator->${corpus.prefix}place`)!;
      const piece = corpus.valueTile(worldCatalog, "Piece", "variable");
      const one = corpus.valueTile(worldCatalog, "number", "literal");
      const size = mkAccessorTileId(corpus.typeIdOf("Piece"), "size");
      assert.ok(accessorsAfter([place, piece]).includes(size), "the number argument is free: the size field is taken");
      assert.ok(
        !accessorsAfter([place, word("above"), one, piece]).includes(size),
        "the number argument is filled: a number is turned away there"
      );
    });

    test("after `travel place $Spot` the second `place` word that completes the call is offered", () => {
      // `travel` takes the `Spot` parameter `place` twice in a seq; a `Spot`
      // is accepted as the first one's value, so the second word may end it.
      const travel = worldCatalog.get(`tile.actuator->${corpus.prefix}travel`)!;
      const placeWord = worldCatalog.get(`tile.parameter->${corpus.prefix}place`)!;
      const spot = corpus.valueTile(worldCatalog, "Spot", "variable");
      const result = suggestTiles(
        { ruleSide: RuleSide.Do, tilesBefore: List.from([travel, placeWord, spot]) },
        List.from<ITileCatalog>([worldCatalog]),
        world
      );
      assert.ok(resultContains(result, placeWord.tileId));
    });
  });

  describe("the limits of the open end, pinned as limits", () => {
    test("a dead spec: the picker offers a tile after which no sequence completes the call", () => {
      // The inner repeat takes every A in the first repetition, so the outer `min` is never met.
      assert.deepEqual(reading(repeated(repeated(m("A")), { min: 2 }), "A").offers, ["A"]);
    });

    test("a repeat below its min in a bag item whose match went on: the picker offers the item's last word first", () => {
      // `B` leaves the repeat below its `min`, and no later tile raises it.
      assert.deepEqual(reading(bag(seq(repeated(m("A"), { min: 2 }), m("B"))), "").offers, ["A", "B"]);
    });

    test("a nested call whose repeat takes every tile the call around it needs: its word is offered at every repetition", () => {
      const spec = repeated(seq(m("A"), anon()), { min: 2 });
      const head = harness.mkCall(spec);
      const sensor = harness.mkSensor(spec, true);
      const [A, one] = ["A", "1"].map((name) => symbolTile(spec, name));
      // The head call never gets its second repetition: every `A 1` after the
      // sensor is the sensor's, and a group opened before it is the only way out.
      assert.ok(offeredAfter([head, A, sensor], [A, one]).includes(A.tileId));
      assert.ok(offeredAfter([head, A, sensor, A, one, A, one], [A, one]).includes(A.tileId));
    });

    test("an infix operator whose reading neither the open-end nor the default parse gives is withheld", () => {
      // At `O 1 I A` the open-end parse keeps the inner call I waiting for B,
      // and the default parse leaves a surplus, so it is no reading. Yet
      // `O 1 I A add 1 A` parses clean: I complete by its second option, read
      // by `add`, with O's match waiting for its A. A tile that is not an
      // argument is offered only in the open-end and the default reading.
      const outer = bag(seq(aany(), m("A")), optional(anon()));
      const inner = choice(seq(m("A"), m("B")), m("A"));
      const head = harness.mkCall(outer);
      const sensor = harness.mkSensor(inner, true);
      const [A, B] = ["A", "B"].map((name) => symbolTile(inner, name));
      const one = symbolTile(outer, "1");
      const add = kitServices.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
      // The parameter tile of O's untyped argument, which holds the inner call:
      // the picker reads the argument's type off it.
      const anyArgument = grammar.pickerSubject(harness, kitServices, outer, "O").catalogs.get(0).get(aany().tileId)!;
      const offered = offeredAfter([head, one, sensor, A], [A, B, one, add, anyArgument]);
      assert.ok(offered.includes(A.tileId) && offered.includes(B.tileId), "the words of either call");
      assert.ok(!offered.includes(add.tileId), "add is withheld");
      const clean = [head, one, sensor, A, add, one, A];
      const parsed = parseBrainTiles(
        List.from<IBrainTileDef>(clean),
        kitServices.shared.conversions,
        kitServices.runtime.types,
        kitServices.app.localizer
      );
      assert.equal(parsed.diags.size(), 0, "the side with add parses clean");
    });
  });
});
