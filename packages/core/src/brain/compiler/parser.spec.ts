/**
 * Parser tests -- verifies that the brain tile parser correctly handles
 * action call specs, parentheses, conditionals, field access, and bag
 * repeat interleaving.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List, type ReadonlyList } from "@wendoo/core";
import { type BrainServices, CoreControlFlowId, type IBrainTileDef, mkVariableTileId } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ActuatorExpr, Expr, ParseResult, SensorExpr, SlotExpr } from "@wendoo/core/brain/compiler";
import {
  diagnosticSeverity,
  ParseDiagCode,
  parseBrainTiles,
  parseRule,
  TypeDiagCode,
  whenResultConsumerEligible,
} from "@wendoo/core/brain/compiler";
import {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileControlFlowDef,
  BrainTileLiteralDef,
  BrainTileMissingDef,
  BrainTileModifierDef,
  BrainTileOperatorDef,
  BrainTileOutputDef,
  BrainTilePageDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  type BrainActionCallSpec,
  bag,
  CoreParameterId,
  CoreTypeIds,
  choice,
  conditional,
  mkActionDescriptor,
  mkCallDef,
  mkModifierTileId,
  mkParameterTileId,
  mkTypeId,
  mod,
  NativeType,
  optional,
  param,
  repeated,
  seq,
  VOID_VALUE,
} from "@wendoo/core/runtime";

// ---- Shared setup ----

let nextTypeAtomId = 20000;

function mkTestAtomId(): number {
  return nextTypeAtomId++;
}

let services: BrainServices;
let everySensor: BrainTileSensorDef;
let modTimeMs: BrainTileModifierDef;
let modTimeSecs: BrainTileModifierDef;
let paramDelayMs: BrainTileParameterDef;
let literal5: BrainTileLiteralDef;
let literal1000: BrainTileLiteralDef;
let literal2: BrainTileLiteralDef;
let literal3: BrainTileLiteralDef;
let literal10: BrainTileLiteralDef;
let opAdd: BrainTileOperatorDef;
let opMultiply: BrainTileOperatorDef;
let opSubtract: BrainTileOperatorDef;
let opAssign: BrainTileOperatorDef;
let opNot: BrainTileOperatorDef;
let openParen: BrainTileControlFlowDef;
let closeParen: BrainTileControlFlowDef;

before(() => {
  services = __test__createBrainServices();

  const kParameterId_AnonymousNumber = "anon.number";
  const kModifierId_TimeMs = "time.ms";
  const kModifierId_TimeSecs = "time.secs";
  const kSensorId_Every = "every";
  const kParameterId_DelayMs = "delay.ms";

  const kEverySensorCallSpec: BrainActionCallSpec = {
    type: "bag",
    items: [
      {
        type: "arg",
        name: "anonNumber",
        tileId: mkParameterTileId(kParameterId_AnonymousNumber),
        required: true,
        anonymous: true,
      },
      {
        type: "conditional",
        condition: "anonNumber",
        then: {
          type: "optional",
          item: {
            type: "choice",
            options: [
              { type: "arg", tileId: mkModifierTileId(kModifierId_TimeMs) },
              { type: "arg", tileId: mkModifierTileId(kModifierId_TimeSecs) },
            ],
          },
        },
      },
      {
        type: "optional",
        item: {
          type: "arg",
          tileId: mkParameterTileId(kParameterId_DelayMs),
        },
      },
    ],
  };

  const everyFnEntry = services.runtime.functions.register(
    4001,
    kSensorId_Every,
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(kEverySensorCallSpec)
  );

  everySensor = new BrainTileSensorDef(kSensorId_Every, mkActionDescriptor("sensor", everyFnEntry, CoreTypeIds.Void));
  modTimeMs = new BrainTileModifierDef(kModifierId_TimeMs);
  modTimeSecs = new BrainTileModifierDef(kModifierId_TimeSecs);
  paramDelayMs = new BrainTileParameterDef(kParameterId_DelayMs, CoreTypeIds.Number);
  literal5 = new BrainTileLiteralDef(CoreTypeIds.Number, 5, {}, services);
  literal1000 = new BrainTileLiteralDef(CoreTypeIds.Number, 1000, {}, services);
  literal2 = new BrainTileLiteralDef(CoreTypeIds.Number, 2, {}, services);
  literal3 = new BrainTileLiteralDef(CoreTypeIds.Number, 3, {}, services);
  literal10 = new BrainTileLiteralDef(CoreTypeIds.Number, 10, {}, services);
  opAdd = new BrainTileOperatorDef("add", {}, services);
  opMultiply = new BrainTileOperatorDef("mul", {}, services);
  opSubtract = new BrainTileOperatorDef("sub", {}, services);
  opAssign = new BrainTileOperatorDef("assign", {}, services);
  opNot = new BrainTileOperatorDef("not", {}, services);
  openParen = new BrainTileControlFlowDef(CoreControlFlowId.OpenParen);
  closeParen = new BrainTileControlFlowDef(CoreControlFlowId.CloseParen);
});

// ---- Helpers ----

interface TestCase {
  name: string;
  tiles: IBrainTileDef[];
  shouldPass: boolean;
}

function runParseTest(tc: TestCase): void {
  test(tc.name, () => {
    const tiles = List.from(tc.tiles);
    const emptyTiles = List.empty<IBrainTileDef>();
    const result = parseRule(
      tiles,
      emptyTiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const hasDiags = result.parseResult.diags.size() > 0;

    if (tc.shouldPass) {
      assert.ok(!hasDiags, `Expected no diagnostics but got ${result.parseResult.diags.size()}`);
    } else {
      assert.ok(hasDiags, "Expected diagnostics but got none");
    }
  });
}

// ---- Every sensor call spec tests ----

describe("Every sensor call spec", () => {
  const cases: TestCase[] = [
    { name: "Every [5] - anonymous parameter only", tiles: () => [everySensor, literal5], shouldPass: true } as never,
  ];

  test("Every [5] - anonymous parameter only", () => {
    runParseTest({ name: "Every [5]", tiles: [everySensor, literal5], shouldPass: true });
  });
  test("Every [5] TimeMs - anonymous parameter with child modifier", () => {
    runParseTest({ name: "Every [5] TimeMs", tiles: [everySensor, literal5, modTimeMs], shouldPass: true });
  });
  test("Every [5] TimeSecs - anonymous parameter with different child modifier", () => {
    runParseTest({ name: "Every [5] TimeSecs", tiles: [everySensor, literal5, modTimeSecs], shouldPass: true });
  });
  test("Every TimeMs - child modifier without required parent arg", () => {
    runParseTest({ name: "Every TimeMs", tiles: [everySensor, modTimeMs], shouldPass: false });
  });
  test("Every [5] TimeMs TimeSecs - both child modifiers (should reject second)", () => {
    runParseTest({ name: "both mods", tiles: [everySensor, literal5, modTimeMs, modTimeSecs], shouldPass: false });
  });
  test("Every [5] TimeMs TimeMs - duplicate modifier", () => {
    runParseTest({ name: "dup mod", tiles: [everySensor, literal5, modTimeMs, modTimeMs], shouldPass: false });
  });
  test("Every [5] [5] - duplicate anon parameter", () => {
    runParseTest({ name: "dup anon", tiles: [everySensor, literal5, literal5], shouldPass: false });
  });
  test("Every [5] TimeMs delayMs [1000] - full valid with all args", () => {
    runParseTest({
      name: "full valid",
      tiles: [everySensor, literal5, modTimeMs, paramDelayMs, literal1000],
      shouldPass: true,
    });
  });
  test("Every [5] delayMs [1000] TimeMs - full valid, reordered", () => {
    runParseTest({
      name: "reordered",
      tiles: [everySensor, literal5, paramDelayMs, literal1000, modTimeMs],
      shouldPass: true,
    });
  });
  test("Every delayMs [1000] [5] TimeMs - full valid, reordered v2", () => {
    runParseTest({
      name: "reordered v2",
      tiles: [everySensor, paramDelayMs, literal1000, literal5, modTimeMs],
      shouldPass: true,
    });
  });
  test("Every delayMs [1000] - missing required anonymous parameter", () => {
    runParseTest({
      name: "missing anon",
      tiles: [everySensor, paramDelayMs, literal1000],
      shouldPass: false,
    });
  });
  test("Every - missing required anonymous parameter (empty)", () => {
    runParseTest({ name: "empty", tiles: [everySensor], shouldPass: false });
  });
});

// ---- Parentheses expression tests ----

describe("Parentheses expressions", () => {
  test("Every (5) - parenthesized literal", () => {
    runParseTest({
      name: "(5)",
      tiles: [everySensor, openParen, literal5, closeParen],
      shouldPass: true,
    });
  });
  test("Every (2 + 3) - parenthesized addition", () => {
    runParseTest({
      name: "(2+3)",
      tiles: [everySensor, openParen, literal2, opAdd, literal3, closeParen],
      shouldPass: true,
    });
  });
  test("Every (2 + 3) * 10 - parentheses override precedence", () => {
    runParseTest({
      name: "(2+3)*10",
      tiles: [everySensor, openParen, literal2, opAdd, literal3, closeParen, opMultiply, literal10],
      shouldPass: true,
    });
  });
  test("Every ((2 + 3)) - nested parentheses", () => {
    runParseTest({
      name: "((2+3))",
      tiles: [everySensor, openParen, openParen, literal2, opAdd, literal3, closeParen, closeParen],
      shouldPass: true,
    });
  });
  test("Every 2 * (3 + (5 - 2)) - complex nested parentheses", () => {
    runParseTest({
      name: "2*(3+(5-2))",
      tiles: [
        everySensor,
        literal2,
        opMultiply,
        openParen,
        literal3,
        opAdd,
        openParen,
        literal5,
        opSubtract,
        literal2,
        closeParen,
        closeParen,
      ],
      shouldPass: true,
    });
  });
  test("Every (2 + 3) TimeMs delayMs [1000] - parentheses with modifiers", () => {
    runParseTest({
      name: "(2+3) with mods",
      tiles: [everySensor, openParen, literal2, opAdd, literal3, closeParen, modTimeMs, paramDelayMs, literal1000],
      shouldPass: true,
    });
  });
  test("Every (2 + 3 - missing closing paren", () => {
    runParseTest({
      name: "missing close",
      tiles: [everySensor, openParen, literal2, opAdd, literal3],
      shouldPass: false,
    });
  });
  test("Every 2 + 3) - unmatched closing paren", () => {
    runParseTest({
      name: "unmatched close",
      tiles: [everySensor, literal2, opAdd, literal3, closeParen],
      shouldPass: false,
    });
  });
  test("Every () - empty parentheses", () => {
    runParseTest({
      name: "empty parens",
      tiles: [everySensor, openParen, closeParen],
      shouldPass: false,
    });
  });
  test("Every (2 + (3 - missing inner closing paren", () => {
    runParseTest({
      name: "missing inner close",
      tiles: [everySensor, openParen, literal2, opAdd, openParen, literal3, closeParen],
      shouldPass: false,
    });
  });
  test("Every (+) - operator without operands in parentheses", () => {
    runParseTest({
      name: "(+)",
      tiles: [everySensor, openParen, opAdd, closeParen],
      shouldPass: false,
    });
  });

  test("a closing parenthesis where an operand is missing is no operand: the group closes over the missing one, one report", () => {
    // The closing parenthesis ends the group's expression, so the operand
    // there is a zero-width error node and the group consumes the parenthesis:
    // `( )`, `( 2 + )` and `not ( )` each report the missing operand alone.
    const parse = (tiles: IBrainTileDef[]) =>
      parseBrainTiles(List.from(tiles), services.shared.conversions, services.runtime.types, services.app.localizer);
    const diags = (result: ParseResult) =>
      result.diags.toArray().map((d) => `${ParseDiagCode[d.code]}@${d.span.from}-${d.span.to}`);

    const empty = parse([openParen, closeParen]);
    assert.deepEqual(diags(empty), ["ExpectedExpressionInSubExpr@1-1"]);
    const emptyRoot = empty.exprs.get(0);
    assert.equal(emptyRoot.kind, "errorExpr");
    assert.equal(emptyRoot.parenGroup, "closed");

    const dangling = parse([openParen, literal2, opAdd, closeParen]);
    assert.deepEqual(diags(dangling), ["ExpectedExpressionInSubExpr@3-3"]);
    const danglingRoot = dangling.exprs.get(0);
    if (danglingRoot.kind !== "binaryOp") assert.fail(`expected an operation, got ${danglingRoot.kind}`);
    assert.equal(danglingRoot.parenGroup, "closed");
    assert.equal(danglingRoot.right.kind, "errorExpr", "the missing right operand");

    const underPrefix = parse([opNot, openParen, closeParen]);
    assert.deepEqual(diags(underPrefix), ["ExpectedExpressionInSubExpr@2-2"]);
    const prefixRoot = underPrefix.exprs.get(0);
    if (prefixRoot.kind !== "unaryOp") assert.fail(`expected a prefix operation, got ${prefixRoot.kind}`);
    assert.equal(prefixRoot.operand.parenGroup, "closed");
    assert.equal(underPrefix.exprs.size(), 1, "one expression on the side");
  });

  test("a group marks the expression it holds with its closure state", () => {
    const closed = parseBrainTiles(
      List.from<IBrainTileDef>([openParen, literal2, opAdd, literal3, closeParen]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    assert.equal(closed.exprs.get(0).parenGroup, "closed");

    const unclosed = parseBrainTiles(
      List.from<IBrainTileDef>([openParen, literal2, opAdd, literal3]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    assert.equal(unclosed.exprs.get(0).parenGroup, "unclosed");

    const ungrouped = parseBrainTiles(
      List.from<IBrainTileDef>([literal2, opAdd, literal3]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    assert.equal(ungrouped.exprs.get(0).parenGroup, undefined);
  });

  test("directly nested groups keep the innermost group's state", () => {
    const outerOpen = parseBrainTiles(
      List.from<IBrainTileDef>([openParen, openParen, literal2, closeParen]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    assert.equal(outerOpen.exprs.get(0).parenGroup, "closed");
  });

  test("a group inside a call marks the argument, not the call", () => {
    const parsed = parseBrainTiles(
      List.from<IBrainTileDef>([everySensor, openParen, literal2, opAdd, literal3, closeParen]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const call = parsed.exprs.get(0);
    assert.equal(call.kind, "sensor");
    assert.equal(call.parenGroup, undefined);
    assert.equal((call as SensorExpr).anons.get(0).expr.parenGroup, "closed");
  });

  describe("a group records its own span, its parentheses included, on the expression it holds", () => {
    const parse = (...tiles: IBrainTileDef[]) =>
      parseBrainTiles(
        List.from(tiles),
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      ).exprs.get(0);
    const spanOf = (expr: Expr) => (expr.kind === "empty" ? undefined : expr.span);
    const groupSpans = (expr: Expr) => expr.groupSpans?.toArray();

    test("one group: the expression's own span leaves the parentheses out", () => {
      const root = parse(openParen, literal2, opAdd, literal3, closeParen);
      assert.deepEqual(spanOf(root), { from: 1, to: 4 });
      assert.deepEqual(groupSpans(root), [{ from: 0, to: 5 }]);
    });

    test("directly nested groups are each recorded, innermost first", () => {
      const root = parse(openParen, openParen, literal2, closeParen, closeParen);
      assert.deepEqual(spanOf(root), { from: 2, to: 3 });
      assert.deepEqual(groupSpans(root), [
        { from: 1, to: 4 },
        { from: 0, to: 5 },
      ]);
    });

    test("an unclosed group reaches through the last tile it holds, a closed group in it included", () => {
      assert.deepEqual(groupSpans(parse(openParen, literal2, opAdd, literal3)), [{ from: 0, to: 4 }]);
      assert.deepEqual(groupSpans(parse(openParen, openParen, literal2, closeParen)), [
        { from: 1, to: 4 },
        { from: 0, to: 4 },
      ]);
    });

    test("a group as an operand is recorded on the operand alone", () => {
      const root = parse(literal2, opAdd, openParen, literal2, opAdd, literal3, closeParen);
      if (root.kind !== "binaryOp") assert.fail(`expected an operation, got ${root.kind}`);
      assert.deepEqual(spanOf(root), { from: 0, to: 7 });
      assert.equal(root.groupSpans, undefined);
      assert.equal(root.left.groupSpans, undefined);
      assert.deepEqual(groupSpans(root.right), [{ from: 2, to: 7 }]);
    });

    test("a group as an argument is recorded on the argument, not the call", () => {
      const call = parse(everySensor, openParen, literal2, opAdd, literal3, closeParen);
      if (call.kind !== "sensor") assert.fail(`expected a sensor call, got ${call.kind}`);
      assert.equal(call.groupSpans, undefined);
      assert.deepEqual(groupSpans(call.anons.get(0).expr), [{ from: 1, to: 6 }]);
    });
  });
});

// ---- Parentheses in parameter value tests ----

describe("Parentheses in parameter values", () => {
  test("Every [5] delayMs [(2 + 3)] - parentheses in named parameter value", () => {
    runParseTest({
      name: "parens in param",
      tiles: [everySensor, literal5, paramDelayMs, openParen, literal2, opAdd, literal3, closeParen],
      shouldPass: true,
    });
  });
  test("Every delayMs [(2 + 3) * 10] [5] - complex expression in parameter value", () => {
    runParseTest({
      name: "complex in param",
      tiles: [
        everySensor,
        paramDelayMs,
        openParen,
        literal2,
        opAdd,
        literal3,
        closeParen,
        opMultiply,
        literal10,
        literal5,
      ],
      shouldPass: true,
    });
  });
  test("Every delayMs [((2 + 3))] [10] - nested parentheses in parameter value", () => {
    runParseTest({
      name: "nested in param",
      tiles: [
        everySensor,
        paramDelayMs,
        openParen,
        openParen,
        literal2,
        opAdd,
        literal3,
        closeParen,
        closeParen,
        literal10,
      ],
      shouldPass: true,
    });
  });
  test("Every [2 + 3] delayMs [(5 * 2)] - parentheses in both anon and named", () => {
    runParseTest({
      name: "parens in both",
      tiles: [
        everySensor,
        literal2,
        opAdd,
        literal3,
        paramDelayMs,
        openParen,
        literal5,
        opMultiply,
        literal2,
        closeParen,
      ],
      shouldPass: true,
    });
  });
  test("Every [(2 + 3)] delayMs [10] TimeMs - parens in anon with modifiers", () => {
    runParseTest({
      name: "parens anon + mods",
      tiles: [everySensor, openParen, literal2, opAdd, literal3, closeParen, paramDelayMs, literal10, modTimeMs],
      shouldPass: true,
    });
  });
  test("Every delayMs [2 * (3 + 5)] [(1000)] - nested parens in param", () => {
    runParseTest({
      name: "nested parens mix",
      tiles: [
        everySensor,
        paramDelayMs,
        literal2,
        opMultiply,
        openParen,
        literal3,
        opAdd,
        literal5,
        closeParen,
        openParen,
        literal1000,
        closeParen,
      ],
      shouldPass: true,
    });
  });
  test("Every [5] delayMs [(2 + 3] - missing closing paren in parameter value", () => {
    runParseTest({
      name: "missing close in param",
      tiles: [everySensor, literal5, paramDelayMs, openParen, literal2, opAdd, literal3],
      shouldPass: false,
    });
  });
  test("Every delayMs [2 + 3)] [5] - unmatched closing paren in parameter value", () => {
    runParseTest({
      name: "unmatched close in param",
      tiles: [everySensor, paramDelayMs, literal2, opAdd, literal3, closeParen, literal5],
      shouldPass: false,
    });
  });
  test("Every [(5] delayMs [10] - missing closing paren in anonymous parameter", () => {
    runParseTest({
      name: "missing close in anon",
      tiles: [everySensor, openParen, literal5, paramDelayMs, literal10],
      shouldPass: false,
    });
  });
  test("Every delayMs [()] [5] - empty parentheses in parameter value", () => {
    runParseTest({
      name: "empty parens in param",
      tiles: [everySensor, paramDelayMs, openParen, closeParen, literal5],
      shouldPass: false,
    });
  });
  test("Every [5] delayMs [(2 + (3)] - mismatched nested parens in parameter", () => {
    runParseTest({
      name: "mismatched nested",
      tiles: [everySensor, literal5, paramDelayMs, openParen, literal2, opAdd, openParen, literal3, closeParen],
      shouldPass: false,
    });
  });
});

// ---- Conditional call spec tests ----

describe("Conditional call specs", () => {
  test("Every [5] TimeMs - conditional allows TimeMs when anon present", () => {
    runParseTest({
      name: "cond allows mod",
      tiles: [everySensor, literal5, modTimeMs],
      shouldPass: true,
    });
  });
  test("Every TimeMs [5] - conditional rejects TimeMs before anon", () => {
    runParseTest({
      name: "cond rejects early mod",
      tiles: [everySensor, modTimeMs, literal5],
      shouldPass: false,
    });
  });

  test("ConditionalTest RequiredFirst - just required modifier", () => {
    const kSensorId = "conditional-test";
    const kModRequired = "required-first";
    const kParamOptional = "optional-after";

    const callSpec: BrainActionCallSpec = {
      type: "bag",
      items: [
        { type: "arg", name: "requiredFirstMod", tileId: mkModifierTileId(kModRequired), required: true },
        {
          type: "conditional",
          condition: "requiredFirstMod",
          then: { type: "optional", item: { type: "arg", tileId: mkParameterTileId(kParamOptional) } },
        },
      ],
    };

    const fnEntry = services.runtime.functions.register(
      4002,
      kSensorId,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(callSpec)
    );

    const sensor = new BrainTileSensorDef(kSensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Void));
    const modReq = new BrainTileModifierDef(kModRequired);
    const paramOpt = new BrainTileParameterDef(kParamOptional, CoreTypeIds.Number);

    runParseTest({ name: "just required mod", tiles: [sensor, modReq], shouldPass: true });
  });

  test("ConditionalTest RequiredFirst OptionalAfter [100] - modifier enables param", () => {
    const kSensorId = "conditional-test-2";
    const kModRequired = "required-first-2";
    const kParamOptional = "optional-after-2";

    const callSpec: BrainActionCallSpec = {
      type: "bag",
      items: [
        { type: "arg", name: "requiredFirstMod", tileId: mkModifierTileId(kModRequired), required: true },
        {
          type: "conditional",
          condition: "requiredFirstMod",
          then: { type: "optional", item: { type: "arg", tileId: mkParameterTileId(kParamOptional) } },
        },
      ],
    };

    const fnEntry = services.runtime.functions.register(
      4003,
      kSensorId,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(callSpec)
    );

    const sensor = new BrainTileSensorDef(kSensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Void));
    const modReq = new BrainTileModifierDef(kModRequired);
    const paramOpt = new BrainTileParameterDef(kParamOptional, CoreTypeIds.Number);

    runParseTest({
      name: "mod enables param",
      tiles: [sensor, modReq, paramOpt, literal1000],
      shouldPass: true,
    });
  });

  test("ConditionalTest OptionalAfter [100] - parameter without required modifier fails", () => {
    const kSensorId = "conditional-test-3";
    const kModRequired = "required-first-3";
    const kParamOptional = "optional-after-3";

    const callSpec: BrainActionCallSpec = {
      type: "bag",
      items: [
        { type: "arg", name: "requiredFirstMod", tileId: mkModifierTileId(kModRequired), required: true },
        {
          type: "conditional",
          condition: "requiredFirstMod",
          then: { type: "optional", item: { type: "arg", tileId: mkParameterTileId(kParamOptional) } },
        },
      ],
    };

    const fnEntry = services.runtime.functions.register(
      4004,
      kSensorId,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(callSpec)
    );

    const sensor = new BrainTileSensorDef(kSensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Void));
    const paramOpt = new BrainTileParameterDef(kParamOptional, CoreTypeIds.Number);

    runParseTest({
      name: "param without mod fails",
      tiles: [sensor, paramOpt, literal1000],
      shouldPass: false,
    });
  });

  test("ConditionalTest - missing required modifier", () => {
    const kSensorId = "conditional-test-4";
    const kModRequired = "required-first-4";

    const callSpec: BrainActionCallSpec = {
      type: "bag",
      items: [{ type: "arg", name: "requiredFirstMod", tileId: mkModifierTileId(kModRequired), required: true }],
    };

    const fnEntry = services.runtime.functions.register(
      4005,
      kSensorId,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(callSpec)
    );

    const sensor = new BrainTileSensorDef(kSensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Void));

    runParseTest({ name: "missing required mod", tiles: [sensor], shouldPass: false });
  });
});

// ---- Conditional with else branch ----

describe("Conditional with else branch", () => {
  let condElseSensor: BrainTileSensorDef;
  let modToggle: BrainTileModifierDef;
  let paramWhenPresent: BrainTileParameterDef;
  let paramWhenAbsent: BrainTileParameterDef;

  before(() => {
    const kSensorId = "conditional-else-test";
    const kModToggle = "toggle";
    const kParamPresent = "when-present";
    const kParamAbsent = "when-absent";

    const callSpec: BrainActionCallSpec = {
      type: "bag",
      items: [
        { type: "arg", name: "toggleMod", tileId: mkModifierTileId(kModToggle), required: false },
        {
          type: "conditional",
          condition: "toggleMod",
          then: { type: "optional", item: { type: "arg", tileId: mkParameterTileId(kParamPresent) } },
          else: { type: "optional", item: { type: "arg", tileId: mkParameterTileId(kParamAbsent) } },
        },
      ],
    };

    const fnEntry = services.runtime.functions.register(
      4006,
      kSensorId,
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(callSpec)
    );

    condElseSensor = new BrainTileSensorDef(kSensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Void));
    modToggle = new BrainTileModifierDef(kModToggle);
    paramWhenPresent = new BrainTileParameterDef(kParamPresent, CoreTypeIds.Number);
    paramWhenAbsent = new BrainTileParameterDef(kParamAbsent, CoreTypeIds.Number);
  });

  test("Toggle WhenPresent [5] - toggle present, use then branch", () => {
    runParseTest({
      name: "then branch",
      tiles: [condElseSensor, modToggle, paramWhenPresent, literal5],
      shouldPass: true,
    });
  });
  test("WhenAbsent [5] - no toggle, use else branch", () => {
    runParseTest({
      name: "else branch",
      tiles: [condElseSensor, paramWhenAbsent, literal5],
      shouldPass: true,
    });
  });
  test("Toggle WhenAbsent [5] - toggle present but wrong param", () => {
    runParseTest({
      name: "wrong branch param",
      tiles: [condElseSensor, modToggle, paramWhenAbsent, literal5],
      shouldPass: false,
    });
  });
  test("WhenPresent [5] - no toggle but using then param", () => {
    runParseTest({
      name: "then without toggle",
      tiles: [condElseSensor, paramWhenPresent, literal5],
      shouldPass: false,
    });
  });
  test("Toggle - toggle alone with no optional params", () => {
    runParseTest({ name: "toggle alone", tiles: [condElseSensor, modToggle], shouldPass: true });
  });
  test("Empty - empty call with optional params available from else", () => {
    runParseTest({ name: "empty call", tiles: [condElseSensor], shouldPass: true });
  });
});

// ---- Conditional ordering in bags ----

describe("Conditional ordering in bags", () => {
  test("Every [5] delayMs [1000] - has-param allows delayMs", () => {
    runParseTest({
      name: "has-param",
      tiles: [everySensor, literal5, paramDelayMs, literal1000],
      shouldPass: true,
    });
  });
  test("Every delayMs [1000] [5] TimeMs - bag reorders to satisfy conditional", () => {
    runParseTest({
      name: "bag reorder",
      tiles: [everySensor, paramDelayMs, literal1000, literal5, modTimeMs],
      shouldPass: true,
    });
  });
  test("Every TimeMs delayMs [1000] [5] - TimeMs tried first but fails before anon", () => {
    runParseTest({
      name: "TimeMs before anon",
      tiles: [everySensor, modTimeMs, paramDelayMs, literal1000, literal5],
      shouldPass: false,
    });
  });
});

// ---- Field access (accessor tile) tests ----

describe("Field access (accessor tiles)", () => {
  let varPosition: BrainTileVariableDef;
  let accessorX: BrainTileAccessorDef;
  let accessorY: BrainTileAccessorDef;
  let accessorMag: BrainTileAccessorDef;

  before(() => {
    const vector2TypeId = mkTypeId(NativeType.Struct, "vector2");
    accessorX = new BrainTileAccessorDef(vector2TypeId, "x", CoreTypeIds.Number);
    accessorY = new BrainTileAccessorDef(vector2TypeId, "y", CoreTypeIds.Number);
    accessorMag = new BrainTileAccessorDef(vector2TypeId, "mag", CoreTypeIds.Number, { readOnly: true });
    varPosition = new BrainTileVariableDef(
      mkVariableTileId("my-position"),
      "my_position",
      vector2TypeId,
      "my-position"
    );
  });

  test("[$pos] [x] - simple field access", () => {
    runParseTest({ name: "pos.x", tiles: [varPosition, accessorX], shouldPass: true });
  });
  test("[$pos] [y] - simple field access (y)", () => {
    runParseTest({ name: "pos.y", tiles: [varPosition, accessorY], shouldPass: true });
  });
  test("[$pos] [x] + [5] - field access in arithmetic", () => {
    runParseTest({ name: "pos.x+5", tiles: [varPosition, accessorX, opAdd, literal5], shouldPass: true });
  });
  test("[5] + [$pos] [x] - field access on right side", () => {
    runParseTest({ name: "5+pos.x", tiles: [literal5, opAdd, varPosition, accessorX], shouldPass: true });
  });
  test("[$pos] [x] + [$pos] [y] - two field accesses", () => {
    runParseTest({
      name: "pos.x+pos.y",
      tiles: [varPosition, accessorX, opAdd, varPosition, accessorY],
      shouldPass: true,
    });
  });
  test("[$pos] [x] * [2] + [$pos] [y] - with precedence", () => {
    runParseTest({
      name: "pos.x*2+pos.y",
      tiles: [varPosition, accessorX, opMultiply, literal2, opAdd, varPosition, accessorY],
      shouldPass: true,
    });
  });
  test("([$pos] [x]) - in parentheses", () => {
    runParseTest({
      name: "(pos.x)",
      tiles: [openParen, varPosition, accessorX, closeParen],
      shouldPass: true,
    });
  });
  test("([$pos] [x] + [3]) * [2] - complex parenthesized", () => {
    runParseTest({
      name: "(pos.x+3)*2",
      tiles: [openParen, varPosition, accessorX, opAdd, literal3, closeParen, opMultiply, literal2],
      shouldPass: true,
    });
  });
  test("[$pos] [x] = [10] - field assignment", () => {
    runParseTest({
      name: "pos.x=10",
      tiles: [varPosition, accessorX, opAssign, literal10],
      shouldPass: true,
    });
  });
  test("[$pos] [y] = [5] + [3] - field assignment with expression", () => {
    runParseTest({
      name: "pos.y=5+3",
      tiles: [varPosition, accessorY, opAssign, literal5, opAdd, literal3],
      shouldPass: true,
    });
  });
  test("[x] - accessor without object (bare accessor)", () => {
    runParseTest({ name: "bare x", tiles: [accessorX], shouldPass: false });
  });
  test("[5] [x] - accessor on non-struct literal (parser allows, type checker rejects)", () => {
    runParseTest({ name: "5.x", tiles: [literal5, accessorX], shouldPass: true });
  });
  test("[5] = [10] - assignment to literal", () => {
    runParseTest({ name: "5=10", tiles: [literal5, opAssign, literal10], shouldPass: false });
  });
  test("[$pos] [mag] = [10] - assignment to read-only field", () => {
    runParseTest({
      name: "pos.mag=10",
      tiles: [varPosition, accessorMag, opAssign, literal10],
      shouldPass: false,
    });
  });
});

// ---- Field access AST shape checks ----

describe("Field access AST shape", () => {
  let varPosition: BrainTileVariableDef;
  let accessorX: BrainTileAccessorDef;
  let accessorMag: BrainTileAccessorDef;

  before(() => {
    const vector2TypeId = mkTypeId(NativeType.Struct, "vector2-shape");
    accessorX = new BrainTileAccessorDef(vector2TypeId, "x", CoreTypeIds.Number);
    accessorMag = new BrainTileAccessorDef(vector2TypeId, "mag", CoreTypeIds.Number, { readOnly: true });
    varPosition = new BrainTileVariableDef(
      mkVariableTileId("my-position-shape"),
      "my_position",
      vector2TypeId,
      "my-position-shape"
    );
  });

  test("[$pos] [x] produces fieldAccess node", () => {
    const tiles = List.from<IBrainTileDef>([varPosition, accessorX]);
    const emptyTiles = List.empty<IBrainTileDef>();
    const result = parseRule(
      tiles,
      emptyTiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const expr = result.parseResult.exprs.get(0);

    assert.equal(expr.kind, "fieldAccess");
    if (expr.kind === "fieldAccess") {
      assert.equal(expr.object.kind, "variable");
      assert.equal(expr.accessor.fieldName, "x");
    }
  });

  test("[$pos] [x] + [5] produces binaryOp(fieldAccess, literal)", () => {
    const tiles = List.from<IBrainTileDef>([varPosition, accessorX, opAdd, literal5]);
    const emptyTiles = List.empty<IBrainTileDef>();
    const result = parseRule(
      tiles,
      emptyTiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const expr = result.parseResult.exprs.get(0);

    assert.equal(expr.kind, "binaryOp");
    if (expr.kind === "binaryOp") {
      assert.equal(expr.left.kind, "fieldAccess");
      assert.equal(expr.right.kind, "literal");
    }
  });

  test("[$pos] [x] = [10] produces assignment(fieldAccess, literal)", () => {
    const tiles = List.from<IBrainTileDef>([varPosition, accessorX, opAssign, literal10]);
    const emptyTiles = List.empty<IBrainTileDef>();
    const result = parseRule(
      tiles,
      emptyTiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const expr = result.parseResult.exprs.get(0);

    assert.equal(expr.kind, "assignment");
    if (expr.kind === "assignment") {
      assert.equal(expr.target.kind, "fieldAccess");
      assert.equal(expr.value.kind, "literal");
    }
  });

  test("[$pos] [mag] = [10] produces errorExpr (read-only)", () => {
    const tiles = List.from<IBrainTileDef>([varPosition, accessorMag, opAssign, literal10]);
    const emptyTiles = List.empty<IBrainTileDef>();
    const result = parseRule(
      tiles,
      emptyTiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const expr = result.parseResult.exprs.get(0);

    assert.equal(expr.kind, "errorExpr");
    assert.ok(result.parseResult.diags.size() > 0, "should have diagnostic for read-only assignment");
    const diag = result.parseResult.diags.get(0);
    assert.equal(diag.code, 1014, "diagnostic code should be ReadOnlyFieldAssignment (1014)");
  });
});

// ---- Assignment target l-value (base-aware) tests ----

describe("Assignment target l-value (read-only sensor result)", () => {
  let accessorX: BrainTileAccessorDef;
  let accessorInner: BrainTileAccessorDef;
  let structVar: BrainTileVariableDef;
  let readOnlySensor: BrainTileSensorDef;
  let writableSensor: BrainTileSensorDef;

  before(() => {
    const outerTypeId = mkTypeId(NativeType.Struct, "lvalue-outer");
    const innerTypeId = mkTypeId(NativeType.Struct, "lvalue-inner");
    accessorX = new BrainTileAccessorDef(innerTypeId, "x", CoreTypeIds.Number);
    accessorInner = new BrainTileAccessorDef(outerTypeId, "inner", innerTypeId);
    structVar = new BrainTileVariableDef(mkVariableTileId("lvalue-var"), "my_struct", innerTypeId, "lvalue-var");

    const roFn = services.runtime.functions.register(
      4901,
      "lvalue-ro-sensor",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    readOnlySensor = new BrainTileSensorDef("lvalue-ro-sensor", mkActionDescriptor("sensor", roFn, innerTypeId), {
      metadata: { label: "stick position" },
    });

    const rwFn = services.runtime.functions.register(
      4902,
      "lvalue-rw-sensor",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    writableSensor = new BrainTileSensorDef("lvalue-rw-sensor", mkActionDescriptor("sensor", rwFn, innerTypeId), {
      metadata: { label: "game actor" },
      writableResult: true,
    });
  });

  function parse(tiles: IBrainTileDef[]) {
    return parseRule(
      List.from(tiles),
      List.empty<IBrainTileDef>(),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    ).parseResult;
  }

  test("[sensor] [x] = [10] -> rejected with ReadOnlyResultFieldAssignment (1015)", () => {
    const result = parse([readOnlySensor, accessorX, opAssign, literal10]);
    const expr = result.exprs.get(0);
    assert.equal(expr.kind, "errorExpr");
    assert.ok(result.diags.size() > 0, "should have a diagnostic");
    const diag = result.diags.get(0);
    assert.equal(diag.code, 1015, "diagnostic code should be ReadOnlyResultFieldAssignment (1015)");
    assert.ok(diag.message.indexOf("stick position") >= 0, "message should name the sensor");
    assert.ok(diag.message.indexOf("read-only") >= 0, "message should say the result is read-only");
  });

  test("[writableSensor] [x] = [10] -> accepted (writableResult opt-in)", () => {
    const result = parse([writableSensor, accessorX, opAssign, literal10]);
    const expr = result.exprs.get(0);
    assert.equal(expr.kind, "assignment");
    assert.equal(result.diags.size(), 0, "should have no diagnostics");
  });

  test("[5] [x] = [10] -> rejected (literal base is not an l-value)", () => {
    const result = parse([literal5, accessorX, opAssign, literal10]);
    const expr = result.exprs.get(0);
    assert.equal(expr.kind, "errorExpr");
    const diag = result.diags.get(0);
    assert.equal(diag.code, 1015, "literal base yields ReadOnlyResultFieldAssignment (1015)");
  });

  test("[$struct] [x] = [10] -> accepted (variable base)", () => {
    const result = parse([structVar, accessorX, opAssign, literal10]);
    const expr = result.exprs.get(0);
    assert.equal(expr.kind, "assignment");
    assert.equal(result.diags.size(), 0, "variable base is an l-value");
  });

  test("[sensor] [inner] [x] = [10] -> rejected (recurses through read-only base)", () => {
    const result = parse([readOnlySensor, accessorInner, accessorX, opAssign, literal10]);
    const expr = result.exprs.get(0);
    assert.equal(expr.kind, "errorExpr");
    assert.equal(result.diags.get(0).code, 1015);
  });

  test("[$struct] [inner] [x] = [10] -> accepted (variable root, all writable)", () => {
    const result = parse([structVar, accessorInner, accessorX, opAssign, literal10]);
    const expr = result.exprs.get(0);
    assert.equal(expr.kind, "assignment");
    assert.equal(result.diags.size(), 0);
  });
});

describe("Assignment target l-value (output base)", () => {
  let accessorX: BrainTileAccessorDef;
  let accessorMag: BrainTileAccessorDef;
  let accessorInner: BrainTileAccessorDef;
  let readOnlyOutput: BrainTileOutputDef;
  let writableOutput: BrainTileOutputDef;
  let writableOuterOutput: BrainTileOutputDef;
  let readOnlyOuterOutput: BrainTileOutputDef;

  before(() => {
    const outerTypeId = mkTypeId(NativeType.Struct, "lvalue-out-outer");
    const innerTypeId = mkTypeId(NativeType.Struct, "lvalue-out-inner");
    accessorX = new BrainTileAccessorDef(innerTypeId, "x", CoreTypeIds.Number);
    accessorMag = new BrainTileAccessorDef(innerTypeId, "mag", CoreTypeIds.Number, { readOnly: true });
    accessorInner = new BrainTileAccessorDef(outerTypeId, "inner", innerTypeId);
    readOnlyOutput = new BrainTileOutputDef(innerTypeId, "seen", { metadata: { label: "seen spot" } });
    writableOutput = new BrainTileOutputDef(innerTypeId, "found", {
      metadata: { label: "found spot" },
      writableResult: true,
    });
    writableOuterOutput = new BrainTileOutputDef(outerTypeId, "found", { writableResult: true });
    readOnlyOuterOutput = new BrainTileOutputDef(outerTypeId, "seen");
  });

  function parse(tiles: IBrainTileDef[]) {
    return parseBrainTiles(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
  }

  test("[writableOutput] [x] = [10] -> accepted (writableResult opt-in)", () => {
    const result = parse([writableOutput, accessorX, opAssign, literal10]);
    const expr = result.exprs.get(0);
    assert.equal(expr.kind, "assignment");
    if (expr.kind === "assignment") {
      assert.equal(expr.target.kind, "fieldAccess");
      if (expr.target.kind === "fieldAccess") {
        assert.equal(expr.target.object.kind, "output");
      }
    }
    assert.equal(result.diags.size(), 0, "should have no diagnostics");
  });

  test("[output] [x] = [10] -> rejected with ReadOnlyResultFieldAssignment (1015) naming the output", () => {
    const result = parse([readOnlyOutput, accessorX, opAssign, literal10]);
    const expr = result.exprs.get(0);
    assert.equal(expr.kind, "errorExpr");
    assert.equal(result.diags.size(), 1);
    const diag = result.diags.get(0);
    assert.equal(diag.code, 1015, "diagnostic code should be ReadOnlyResultFieldAssignment (1015)");
    assert.equal(diag.params?.tileId, readOnlyOutput.tileId, "the diagnostic should name the read-only output tile");
  });

  test("[writableOutput] = [10] -> rejected with InvalidAssignmentTarget (1013): the output itself is no target", () => {
    const result = parse([writableOutput, opAssign, literal10]);
    const expr = result.exprs.get(0);
    assert.equal(expr.kind, "errorExpr");
    assert.equal(result.diags.size(), 1);
    assert.equal(result.diags.get(0).code, 1013, "diagnostic code should be InvalidAssignmentTarget (1013)");
  });

  test("[writableOutput] [mag] = [10] -> rejected with ReadOnlyFieldAssignment (1014): the field stays read-only", () => {
    const result = parse([writableOutput, accessorMag, opAssign, literal10]);
    const expr = result.exprs.get(0);
    assert.equal(expr.kind, "errorExpr");
    assert.equal(result.diags.size(), 1);
    assert.equal(result.diags.get(0).code, 1014, "diagnostic code should be ReadOnlyFieldAssignment (1014)");
  });

  test("[writableOuterOutput] [inner] [x] = [10] -> accepted (writable output root, all writable)", () => {
    const result = parse([writableOuterOutput, accessorInner, accessorX, opAssign, literal10]);
    assert.equal(result.exprs.get(0).kind, "assignment");
    assert.equal(result.diags.size(), 0);
  });

  test("[outerOutput] [inner] [x] = [10] -> rejected (recurses through the read-only output base)", () => {
    const result = parse([readOnlyOuterOutput, accessorInner, accessorX, opAssign, literal10]);
    assert.equal(result.exprs.get(0).kind, "errorExpr");
    const diag = result.diags.get(0);
    assert.equal(diag.code, 1015);
    assert.equal(diag.params?.tileId, readOnlyOuterOutput.tileId);
  });
});

describe("Assignment target l-value (literal base)", () => {
  let accessorX: BrainTileAccessorDef;
  let accessorLevel: BrainTileAccessorDef;
  let accessorIndex: BrainTileAccessorDef;
  let accessorInner: BrainTileAccessorDef;
  let accessorRoutedInner: BrainTileAccessorDef;
  let innerLiteral: BrainTileLiteralDef;
  let outerLiteral: BrainTileLiteralDef;

  before(() => {
    const innerTypeId = services.runtime.types.addStructType("LValueLitInner", {
      atomId: mkTestAtomId(),
      fields: List.empty(),
    });
    const outerTypeId = services.runtime.types.addStructType("LValueLitOuter", {
      atomId: mkTestAtomId(),
      fields: List.empty(),
    });
    accessorX = new BrainTileAccessorDef(innerTypeId, "x", CoreTypeIds.Number);
    accessorLevel = new BrainTileAccessorDef(innerTypeId, "level", CoreTypeIds.Number, { routed: true });
    accessorIndex = new BrainTileAccessorDef(innerTypeId, "index", CoreTypeIds.Number, { readOnly: true });
    accessorInner = new BrainTileAccessorDef(outerTypeId, "inner", innerTypeId);
    accessorRoutedInner = new BrainTileAccessorDef(outerTypeId, "routed inner", innerTypeId, { routed: true });
    innerLiteral = new BrainTileLiteralDef(innerTypeId, VOID_VALUE, { valueLabel: "dial one" }, services);
    outerLiteral = new BrainTileLiteralDef(outerTypeId, VOID_VALUE, { valueLabel: "rig one" }, services);
  });

  function parse(tiles: IBrainTileDef[]) {
    return parseBrainTiles(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
  }

  test("[literal] [routed] = [10] -> accepted: the store routes through the type's setter", () => {
    const result = parse([innerLiteral, accessorLevel, opAssign, literal10]);
    assert.equal(result.exprs.get(0).kind, "assignment");
    assert.equal(result.diags.size(), 0);
  });

  test("[literal] [plain] = [10] -> rejected with ReadOnlyResultFieldAssignment (1015) naming the literal", () => {
    const result = parse([innerLiteral, accessorX, opAssign, literal10]);
    assert.equal(result.exprs.get(0).kind, "errorExpr");
    assert.equal(result.diags.size(), 1);
    const diag = result.diags.get(0);
    assert.equal(diag.code, 1015);
    assert.equal(diag.params?.tileId, innerLiteral.tileId, "the diagnostic should name the literal tile");
  });

  test("[literal] [read-only] = [10] -> rejected with ReadOnlyFieldAssignment (1014)", () => {
    const result = parse([innerLiteral, accessorIndex, opAssign, literal10]);
    assert.equal(result.exprs.get(0).kind, "errorExpr");
    assert.equal(result.diags.get(0).code, 1014);
  });

  test("[literal] [plain] [routed] = [10] -> accepted: the terminal field decides", () => {
    const result = parse([outerLiteral, accessorInner, accessorLevel, opAssign, literal10]);
    assert.equal(result.exprs.get(0).kind, "assignment");
    assert.equal(result.diags.size(), 0);
  });

  test("[literal] [routed] [plain] = [10] -> rejected: a routed link above a plain terminal does not admit it", () => {
    const result = parse([outerLiteral, accessorRoutedInner, accessorX, opAssign, literal10]);
    assert.equal(result.exprs.get(0).kind, "errorExpr");
    const diag = result.diags.get(0);
    assert.equal(diag.code, 1015);
    assert.equal(diag.params?.tileId, outerLiteral.tileId);
  });
});

// ---- Bag repeat interleaving tests ----

describe("Bag repeat interleaving", () => {
  test("[act] [slowly] [priority] [1] [slowly] -- interleaved repeat", () => {
    const kActId = "bag-repeat-test";
    const kModSlowly = "bag-repeat.slowly";
    const kModQuickly = "bag-repeat.quickly";
    const kParamPriority = "bag-repeat.priority";

    const callDef = mkCallDef(
      bag(
        optional(choice(repeated(mod(kModSlowly), { max: 3 }), repeated(mod(kModQuickly), { max: 3 }))),
        optional(param(kParamPriority))
      )
    );
    const fnEntry = services.runtime.functions.register(4007, kActId, false, { exec: () => VOID_VALUE }, callDef);
    const actuator = new BrainTileActuatorDef(kActId, mkActionDescriptor("actuator", fnEntry));
    const modSlowly = new BrainTileModifierDef(kModSlowly);
    const paramPriority = new BrainTileParameterDef(kParamPriority, CoreTypeIds.Number);

    const tiles = List.from<IBrainTileDef>([actuator, modSlowly, paramPriority, literal1000, modSlowly]);
    const emptyTiles = List.empty<IBrainTileDef>();
    const result = parseRule(
      emptyTiles,
      tiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const expr = result.parseResult.exprs.get(0);

    assert.equal(result.parseResult.diags.size(), 0, "should have no diagnostics");
    if (expr.kind === "actuator") {
      assert.equal(expr.modifiers.size(), 2, "2 modifier slots filled");
      assert.equal(expr.parameters.size(), 1, "1 parameter slot filled");
    }
  });

  test("[act] [slowly] [slowly] [priority] [1] -- consecutive repeats", () => {
    const kActId = "bag-repeat-test-2";
    const kModSlowly = "bag-repeat.slowly2";
    const kModQuickly = "bag-repeat.quickly2";
    const kParamPriority = "bag-repeat.priority2";

    const callDef = mkCallDef(
      bag(
        optional(choice(repeated(mod(kModSlowly), { max: 3 }), repeated(mod(kModQuickly), { max: 3 }))),
        optional(param(kParamPriority))
      )
    );
    const fnEntry = services.runtime.functions.register(4008, kActId, false, { exec: () => VOID_VALUE }, callDef);
    const actuator = new BrainTileActuatorDef(kActId, mkActionDescriptor("actuator", fnEntry));
    const modSlowly = new BrainTileModifierDef(kModSlowly);
    const paramPriority = new BrainTileParameterDef(kParamPriority, CoreTypeIds.Number);

    const tiles = List.from<IBrainTileDef>([actuator, modSlowly, modSlowly, paramPriority, literal1000]);
    const emptyTiles = List.empty<IBrainTileDef>();
    const result = parseRule(
      emptyTiles,
      tiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

    assert.equal(result.parseResult.diags.size(), 0, "should have no diagnostics");
  });

  test("[act] [slowly] [priority] [1] [slowly] [slowly] -- three repeats interleaved", () => {
    const kActId = "bag-repeat-test-3";
    const kModSlowly = "bag-repeat.slowly3";
    const kModQuickly = "bag-repeat.quickly3";
    const kParamPriority = "bag-repeat.priority3";

    const callDef = mkCallDef(
      bag(
        optional(choice(repeated(mod(kModSlowly), { max: 3 }), repeated(mod(kModQuickly), { max: 3 }))),
        optional(param(kParamPriority))
      )
    );
    const fnEntry = services.runtime.functions.register(4009, kActId, false, { exec: () => VOID_VALUE }, callDef);
    const actuator = new BrainTileActuatorDef(kActId, mkActionDescriptor("actuator", fnEntry));
    const modSlowly = new BrainTileModifierDef(kModSlowly);
    const paramPriority = new BrainTileParameterDef(kParamPriority, CoreTypeIds.Number);

    const tiles = List.from<IBrainTileDef>([actuator, modSlowly, paramPriority, literal1000, modSlowly, modSlowly]);
    const emptyTiles = List.empty<IBrainTileDef>();
    const result = parseRule(
      emptyTiles,
      tiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

    assert.equal(result.parseResult.diags.size(), 0, "should have no diagnostics");
  });
});

describe("A bag item's choice and repeat hold across its matches", () => {
  const kModA = "bag-hold.a";
  const kModB = "bag-hold.b";
  const kParamP = "bag-hold.p";
  const kParamV = "bag-hold.v";
  let call: BrainTileActuatorDef;
  let inner: BrainTileSensorDef;
  let outer: BrainTileActuatorDef;
  let tick: BrainTileActuatorDef;
  let modA: BrainTileModifierDef;
  let modB: BrainTileModifierDef;
  let paramP: BrainTileParameterDef;
  let paramV: BrainTileParameterDef;
  let literal7: BrainTileLiteralDef;

  /** The speed-modifier shape: a choice of two repeated modifiers beside an optional parameter. */
  const speedSpec = (): BrainActionCallSpec =>
    bag(optional(choice(repeated(mod(kModA), { max: 3 }), repeated(mod(kModB), { max: 3 }))), optional(param(kParamP)));

  before(() => {
    const noop = { exec: () => VOID_VALUE };
    const callFn = services.runtime.functions.register(4080, "bag-hold-call", false, noop, mkCallDef(speedSpec()));
    call = new BrainTileActuatorDef("bag-hold-call", mkActionDescriptor("actuator", callFn));
    const innerFn = services.runtime.functions.register(4081, "bag-hold-inner", false, noop, mkCallDef(speedSpec()));
    inner = new BrainTileSensorDef("bag-hold-inner", mkActionDescriptor("sensor", innerFn, CoreTypeIds.Number));
    const outerFn = services.runtime.functions.register(
      4082,
      "bag-hold-outer",
      false,
      noop,
      mkCallDef(bag(optional(param(kParamV))))
    );
    outer = new BrainTileActuatorDef("bag-hold-outer", mkActionDescriptor("actuator", outerFn));
    const tickFn = services.runtime.functions.register(
      4083,
      "bag-hold-tick",
      false,
      noop,
      mkCallDef(bag(repeated(param("anon.number", { anonymous: true }), { min: 1, max: 2 })))
    );
    tick = new BrainTileActuatorDef("bag-hold-tick", mkActionDescriptor("actuator", tickFn));
    modA = new BrainTileModifierDef(kModA);
    modB = new BrainTileModifierDef(kModB);
    paramP = new BrainTileParameterDef(kParamP, CoreTypeIds.Number);
    paramV = new BrainTileParameterDef(kParamV, CoreTypeIds.Number);
    literal7 = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, services);
  });

  const parse = (tiles: IBrainTileDef[]): ParseResult =>
    parseBrainTiles(
      List.from<IBrainTileDef>(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

  /** The tile indexes some diagnostic's span covers, among `indexes`. */
  const covered = (result: ParseResult, indexes: number[]): number[] =>
    indexes.filter((index) => result.diags.toArray().some((d) => d.span.from <= index && index < d.span.to));

  /** The tile ids of the modifiers the call `expr` holds, in order. */
  const modifierIds = (expr: Expr): string[] => {
    if (expr.kind !== "actuator" && expr.kind !== "sensor") assert.fail(`expected a call, got ${expr.kind}`);
    return expr.modifiers.toArray().map((m) => (m.expr.kind === "modifier" ? m.expr.tileDef.tileId : m.expr.kind));
  };

  test("a tile of the choice's other branch after a match is reported and left unfilled", () => {
    const result = parse([call, modB, modA, modA]);
    assert.deepEqual(covered(result, [2, 3]), [2, 3], "a diagnostic covers each turned-away tile");
    assert.deepEqual(covered(result, [0, 1]), [], "no diagnostic covers the call or its filled tile");
    assert.deepEqual(modifierIds(result.exprs.get(0)), [modB.tileId]);
  });

  test("a repeated modifier past its max is reported", () => {
    const result = parse([call, modA, modA, modA, modA]);
    assert.deepEqual(covered(result, [0, 1, 2, 3, 4]), [4]);
    assert.deepEqual(modifierIds(result.exprs.get(0)), [modA.tileId, modA.tileId, modA.tileId]);
  });

  test("the repeated modifier at its max parses clean", () => {
    const result = parse([call, modA, modA, modA]);
    assert.deepEqual(result.diags.toArray(), []);
  });

  test("the same branch interleaved with another bag item parses clean with every fill", () => {
    const result = parse([call, modA, paramP, literal1000, modA]);
    assert.deepEqual(result.diags.toArray(), []);
    assert.deepEqual(modifierIds(result.exprs.get(0)), [modA.tileId, modA.tileId]);
  });

  test("the other branch after an interleaved bag item is reported", () => {
    const result = parse([call, modA, paramP, literal1000, modB]);
    assert.deepEqual(covered(result, [0, 1, 2, 3, 4]), [4]);
    assert.deepEqual(modifierIds(result.exprs.get(0)), [modA.tileId]);
  });

  test("a repeated bare value past its max is reported", () => {
    const result = parse([tick, literal7, literal7, literal7]);
    assert.deepEqual(covered(result, [0, 1, 2, 3]), [3]);
    const expr = result.exprs.get(0);
    if (expr.kind !== "actuator") assert.fail(`expected an actuator, got ${expr.kind}`);
    assert.equal(expr.anons.size(), 2);
  });

  test("a nested call standing as an argument value holds its choice", () => {
    const result = parse([outer, paramV, inner, modB, modA, modA]);
    assert.deepEqual(covered(result, [0, 1, 2, 3, 4, 5]), [4, 5]);
    const outerExpr = result.exprs.get(0);
    if (outerExpr.kind !== "actuator") assert.fail(`expected an actuator, got ${outerExpr.kind}`);
    const value = outerExpr.parameters.get(0).expr;
    if (value.kind !== "parameter" || value.value === undefined) assert.fail("expected the parameter's value");
    assert.deepEqual(modifierIds(value.value), [modB.tileId]);
  });

  test("a nested call standing as an argument value holds its repeat's max", () => {
    const result = parse([outer, paramV, inner, modA, paramP, literal1000, modA, modA, modA]);
    assert.deepEqual(covered(result, [0, 1, 2, 3, 4, 5, 6, 7, 8]), [8]);
  });
});

describe("A bag item continues its first match", () => {
  const kModA = "bag-cont.a";
  const kModB = "bag-cont.b";
  const kModX = "bag-cont.x";
  const kModY = "bag-cont.y";
  const kParamP = "bag-cont.p";
  let nextFnId = 4090;
  let modA: BrainTileModifierDef;
  let modB: BrainTileModifierDef;
  let modX: BrainTileModifierDef;
  let modY: BrainTileModifierDef;
  let paramP: BrainTileParameterDef;
  let literal1: BrainTileLiteralDef;
  let literalS: BrainTileLiteralDef;

  before(() => {
    modA = new BrainTileModifierDef(kModA);
    modB = new BrainTileModifierDef(kModB);
    modX = new BrainTileModifierDef(kModX);
    modY = new BrainTileModifierDef(kModY);
    paramP = new BrainTileParameterDef(kParamP, CoreTypeIds.Number);
    literal1 = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
    literalS = new BrainTileLiteralDef(CoreTypeIds.String, "s", {}, services);
  });

  /** An actuator whose call spec is `spec`. */
  const mkCall = (spec: BrainActionCallSpec): BrainTileActuatorDef => {
    const fnId = nextFnId++;
    const name = `bag-cont-call-${fnId}`;
    const fn = services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec));
    return new BrainTileActuatorDef(name, mkActionDescriptor("actuator", fn));
  };

  const parse = (tiles: IBrainTileDef[]): ParseResult =>
    parseBrainTiles(
      List.from<IBrainTileDef>(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

  /** The tile indexes some diagnostic's span covers, among `indexes`. */
  const covered = (result: ParseResult, indexes: number[]): number[] =>
    indexes.filter((index) => result.diags.toArray().some((d) => d.span.from <= index && index < d.span.to));

  /** The call the side's first expression holds. */
  const callOf = (result: ParseResult): ActuatorExpr => {
    const expr = result.exprs.get(0);
    if (expr.kind !== "actuator") assert.fail(`expected an actuator, got ${expr.kind}`);
    return expr;
  };

  /** The tile ids of the modifiers the call holds, in order. */
  const modifierIds = (result: ParseResult): string[] =>
    callOf(result)
      .modifiers.toArray()
      .map((m) => (m.expr.kind === "modifier" ? m.expr.tileDef.tileId : m.expr.kind));

  const optP = () => optional(param(kParamP));

  test("a repeat whose item fills two slots continues with a whole repetition", () => {
    const call = mkCall(bag(repeated(seq(mod(kModA), mod(kModB)), { max: 2 }), optP()));
    const result = parse([call, modA, modB, paramP, literal1, modA, modB]);
    assert.deepEqual(result.diags.toArray(), []);
    assert.deepEqual(modifierIds(result), [modA.tileId, modB.tileId, modA.tileId, modB.tileId]);
  });

  test("a choice inside a repeat chooses anew in a continuation", () => {
    const call = mkCall(bag(repeated(choice(mod(kModA), mod(kModB)), { max: 3 }), optP()));
    const result = parse([call, modA, paramP, literal1, modB]);
    assert.deepEqual(result.diags.toArray(), []);
    assert.deepEqual(modifierIds(result), [modA.tileId, modB.tileId]);
  });

  test("a continuation of a repeated choice takes a different option at each repetition", () => {
    const call = mkCall(bag(repeated(choice(mod(kModA), mod(kModB)), { max: 3 }), optP()));
    const result = parse([call, modA, paramP, literal1, modB, modA]);
    assert.deepEqual(result.diags.toArray(), []);
    assert.deepEqual(modifierIds(result), [modA.tileId, modB.tileId, modA.tileId]);
  });

  test("a bare value continuing a repeated choice of anonymous options lands in the slot of its type", () => {
    const anonNumber = param("anon.number", { anonymous: true });
    const anonString = param("anon.string", { anonymous: true });
    const call = mkCall(bag(repeated(choice(anonNumber, anonString), { max: 3 }), optP()));
    const callDef = call.action.callDef;
    const slotOf = (spec: BrainActionCallSpec): number =>
      callDef.argSlots.toArray().findIndex((slot) => "argSpec" in slot && slot.argSpec === spec);
    const result = parse([call, literal1, paramP, literal1, literalS]);
    assert.deepEqual(result.diags.toArray(), []);
    const anons = callOf(result)
      .anons.toArray()
      .map((a) => [a.at, a.slotId]);
    assert.deepEqual(anons, [
      [1, slotOf(anonNumber)],
      [4, slotOf(anonString)],
    ]);
  });

  test("one repeat spec placed twice keeps a total per place", () => {
    const shared = repeated(mod(kModA), { max: 2 });
    const call = mkCall(bag(optional(seq(mod(kModX), shared)), optional(seq(mod(kModY), shared))));
    const clean = parse([call, modX, modA, modA, modY, modA, modA]);
    assert.deepEqual(clean.diags.toArray(), []);
    const past = parse([call, modX, modA, modA, modA]);
    assert.deepEqual(covered(past, [0, 1, 2, 3, 4]), [4]);
  });

  test("a bag nested in a bag item keeps its record across the outer bag's continuations", () => {
    const inner = bag(optional(choice(repeated(mod(kModA)), repeated(mod(kModB)))), optional(mod(kModX)));
    const call = mkCall(bag(optional(inner), optP()));
    const same = parse([call, modA, paramP, literal1, modA]);
    assert.deepEqual(same.diags.toArray(), []);
    assert.deepEqual(modifierIds(same), [modA.tileId, modA.tileId]);
    const other = parse([call, modA, paramP, literal1, modB]);
    assert.deepEqual(covered(other, [0, 1, 2, 3, 4]), [4]);
    assert.deepEqual(modifierIds(other), [modA.tileId]);
  });

  test("a repeat's min bounds its total over the first match and its continuations", () => {
    const call = mkCall(bag(repeated(mod(kModA), { min: 2, max: 3 }), optP()));
    const result = parse([call, modA, paramP, literal1, modA]);
    assert.deepEqual(result.diags.toArray(), []);
    const short = parse([call, modA, paramP, literal1]);
    assert.deepEqual(
      short.diags.toArray().map((d) => d.code),
      [ParseDiagCode.ActionCallParseFailure]
    );
  });

  test("a continuation fills an argument outside the repeat only once", () => {
    const call = mkCall(bag(seq(mod(kModX), repeated(mod(kModY))), optP()));
    const result = parse([call, modX, modY, paramP, literal1, modX, modY]);
    assert.deepEqual(covered(result, [0, 1, 2, 3, 4, 5]), [5]);
    assert.deepEqual(modifierIds(result), [modX.tileId, modY.tileId]);
  });

  test("a repeat the first match went through with no repetition continues later", () => {
    const call = mkCall(bag(seq(mod(kModX), repeated(mod(kModY))), optP()));
    const result = parse([call, modX, paramP, literal1, modY]);
    assert.deepEqual(result.diags.toArray(), []);
    assert.deepEqual(modifierIds(result), [modX.tileId, modY.tileId]);
  });

  test("an item does not continue right after its own match, so a seq of repeats keeps its order", () => {
    const call = mkCall(bag(seq(repeated(mod(kModA), { max: 2 }), repeated(mod(kModB), { max: 2 })), optP()));
    const reversed = parse([call, modB, modA]);
    assert.equal(callOf(reversed).span.to, 2, "the call ends before the A that follows B");
    assert.deepEqual(covered(reversed, [2]), [2]);
    const twice = parse([call, modA, modB, modA, modB]);
    assert.equal(callOf(twice).span.to, 3, "the call ends before the second A");
    assert.deepEqual(covered(twice, [3]), [3]);
    assert.deepEqual(modifierIds(twice), [modA.tileId, modB.tileId]);
  });

  test("an item continues after another item's tiles, through a repeat its first match took or passed", () => {
    const call = mkCall(bag(seq(repeated(mod(kModA), { max: 2 }), repeated(mod(kModB), { max: 2 })), optP()));
    const after = parse([call, modA, modB, paramP, literal1, modA]);
    assert.deepEqual(after.diags.toArray(), []);
    assert.deepEqual(modifierIds(after), [modA.tileId, modB.tileId, modA.tileId]);
    // The first match went through `repeated(B)` with no repetition, so B continues it.
    const passed = parse([call, modA, paramP, literal1, modB]);
    assert.deepEqual(passed.diags.toArray(), []);
    assert.deepEqual(modifierIds(passed), [modA.tileId, modB.tileId]);
  });

  test("a match that satisfies its min is preferred to one that leaves the min pending", () => {
    const inChoice = mkCall(bag(choice(repeated(mod(kModA), { min: 2, max: 3 }), seq(mod(kModA), mod(kModB))), optP()));
    const seqOption = parse([inChoice, modA, modB]);
    assert.deepEqual(seqOption.diags.toArray(), []);
    assert.deepEqual(modifierIds(seqOption), [modA.tileId, modB.tileId]);
    const besideSeq = mkCall(
      bag(optional(repeated(mod(kModA), { min: 2, max: 3 })), optional(seq(mod(kModA), mod(kModB))))
    );
    const seqItem = parse([besideSeq, modA, modB]);
    assert.deepEqual(seqItem.diags.toArray(), []);
    assert.deepEqual(modifierIds(seqItem), [modA.tileId, modB.tileId]);
  });

  test("a match that leaves its min pending is taken when nothing else matches, and a continuation meets the min", () => {
    const call = mkCall(bag(choice(repeated(mod(kModA), { min: 2, max: 3 }), seq(mod(kModA), mod(kModB))), optP()));
    const result = parse([call, modA, paramP, literal1, modA]);
    assert.deepEqual(result.diags.toArray(), []);
    assert.deepEqual(modifierIds(result), [modA.tileId, modA.tileId]);
  });

  test("one continuation of an item holding a nested bag continues the nested items one after another", () => {
    const call = mkCall(
      bag(
        optional(bag(optional(repeated(mod(kModA), { max: 3 })), optional(repeated(mod(kModB), { max: 3 })))),
        optional(mod(kModX))
      )
    );
    const both = parse([call, modA, modB, modX, modA, modB]);
    assert.deepEqual(both.diags.toArray(), []);
    assert.deepEqual(modifierIds(both), [modA.tileId, modB.tileId, modX.tileId, modA.tileId, modB.tileId]);
    assert.deepEqual(parse([call, modA, modX, modA, modA]).diags.toArray(), []);
    const reversed = parse([call, modA, modB, modX, modB, modA]);
    assert.deepEqual(reversed.diags.toArray(), []);
    assert.deepEqual(modifierIds(reversed), [modA.tileId, modB.tileId, modX.tileId, modB.tileId, modA.tileId]);
  });
});

describe("A conditional opens only on a named spec that consumed a tile", () => {
  const kModA = "named-cond.a";
  const kModB = "named-cond.b";
  const kModX = "named-cond.x";
  const kModY = "named-cond.y";
  const kParamP = "named-cond.p";
  let nextFnId = 4180;
  let modA: BrainTileModifierDef;
  let modB: BrainTileModifierDef;
  let modX: BrainTileModifierDef;
  let modY: BrainTileModifierDef;
  let paramP: BrainTileParameterDef;
  let literal1: BrainTileLiteralDef;

  before(() => {
    modA = new BrainTileModifierDef(kModA);
    modB = new BrainTileModifierDef(kModB);
    modX = new BrainTileModifierDef(kModX);
    modY = new BrainTileModifierDef(kModY);
    paramP = new BrainTileParameterDef(kParamP, CoreTypeIds.Number);
    literal1 = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
  });

  const mkCall = (spec: BrainActionCallSpec): BrainTileActuatorDef => {
    const fnId = nextFnId++;
    const name = `named-cond-call-${fnId}`;
    const fn = services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec));
    return new BrainTileActuatorDef(name, mkActionDescriptor("actuator", fn));
  };

  const parse = (tiles: IBrainTileDef[]): ParseResult =>
    parseBrainTiles(
      List.from<IBrainTileDef>(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

  /** The end of the call the side's first expression holds. */
  const callEnd = (result: ParseResult): number => {
    const expr = result.exprs.get(0);
    if (expr.kind !== "actuator") assert.fail(`expected an actuator, got ${expr.kind}`);
    return expr.span.to;
  };

  test("a named choice that matches with no tile does not open its conditional", () => {
    const speed = { ...choice(repeated(mod(kModA), { max: 3 }), repeated(mod(kModB), { max: 3 })), name: "speed" };
    const call = mkCall(bag(optional(speed), optional(conditional("speed", optional(param(kParamP))))));
    const alone = parse([call, paramP, literal1]);
    assert.equal(callEnd(alone), 1, "the parameter is turned away");
    assert.notDeepEqual(alone.diags.toArray(), []);
    assert.deepEqual(parse([call, modA, paramP, literal1]).diags.toArray(), []);
  });

  test("a named bare value that is not placed does not satisfy its conditional", () => {
    const value = { ...param("anon.number", { anonymous: true, required: false }), name: "value" };
    const call = mkCall(bag(seq(mod(kModX), value), optional(conditional("value", mod(kModB), mod(kModY)))));
    const without = parse([call, modX, modB]);
    assert.equal(callEnd(without), 2, "the then-branch word is turned away");
    assert.deepEqual(parse([call, modX, modY]).diags.toArray(), []);
    assert.deepEqual(parse([call, modX, literal1, modB]).diags.toArray(), []);
  });

  test("a name recorded by an attempt that does not count is taken back", () => {
    // The first item's seq takes A, records its name, then fails at the
    // missing B; the A goes to the second item, and the name goes with the
    // failed attempt.
    const call = mkCall(
      bag(
        optional(seq({ ...mod(kModA), name: "a" }, mod(kModB))),
        optional(mod(kModA)),
        optional(conditional("a", optional(param(kParamP))))
      )
    );
    const result = parse([call, modA, paramP, literal1]);
    assert.equal(callEnd(result), 2, "the parameter is turned away");
    assert.deepEqual(parse([call, modA, modB, paramP, literal1]).diags.toArray(), []);
  });

  test("a name recorded inside a repetition is seen by that repetition alone", () => {
    // The second repetition takes B, so the name its first repetition
    // recorded at A does not open the conditional there.
    const call = mkCall(
      repeated(seq(choice({ ...mod(kModA), name: "n" }, mod(kModB)), optional(conditional("n", mod(kModX)))), {
        max: 3,
      })
    );
    const second = parse([call, modA, modX, modB, modX]);
    assert.equal(callEnd(second), 4, "the second repetition's conditional word is turned away");
    assert.notDeepEqual(second.diags.toArray(), []);
    assert.deepEqual(parse([call, modA, modX, modA, modX]).diags.toArray(), []);
    const unnamed = parse([call, modB, modX]);
    assert.equal(callEnd(unnamed), 2, "the conditional word is turned away");
    assert.notDeepEqual(unnamed.diags.toArray(), []);
  });
});

describe("anonymous choice type discrimination", () => {
  let services: BrainServices;

  before(() => {
    services = __test__createBrainServices();
  });

  test("variable matches correct anonymous type in choice(anon.A, anon.B)", () => {
    const kActId = "type-disc-act";
    const kTypeAlpha = services.runtime.types.addStructType("Alpha", { atomId: mkTestAtomId(), fields: List.empty() });
    const kTypeBeta = services.runtime.types.addStructType("Beta", { atomId: mkTestAtomId(), fields: List.empty() });

    const callDef = mkCallDef(
      bag(optional(choice(param("anon.Alpha", { anonymous: true }), param("anon.Beta", { anonymous: true }))))
    );
    const fnEntry = services.runtime.functions.register(4010, kActId, false, { exec: () => VOID_VALUE }, callDef);
    const actuator = new BrainTileActuatorDef(kActId, mkActionDescriptor("actuator", fnEntry));

    services.edit.tiles.registerTileDef(new BrainTileParameterDef("anon.Alpha", kTypeAlpha, { hidden: true }));
    services.edit.tiles.registerTileDef(new BrainTileParameterDef("anon.Beta", kTypeBeta, { hidden: true }));

    const betaVar = new BrainTileVariableDef(mkVariableTileId("betaVar"), "betaVar", kTypeBeta, "unique-beta-1");

    const tiles = List.from<IBrainTileDef>([actuator, betaVar]);
    const emptyTiles = List.empty<IBrainTileDef>();
    const result = parseRule(
      emptyTiles,
      tiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

    assert.equal(result.parseResult.diags.size(), 0, "should have no diagnostics");

    const doExprs = result.doParseResult.exprs;
    assert.equal(doExprs.size(), 1, "should have one do expression");
    const doExpr = doExprs.get(0);
    assert.ok(doExpr, "should have a do expression");
    assert.equal(doExpr.kind, "actuator");
    if (doExpr.kind === "actuator") {
      assert.equal(doExpr.anons.size(), 1, "should have one anonymous arg");
      const slotId = doExpr.anons.get(0)!.slotId;
      assert.equal(slotId, 1, "variable with Beta type should match anon.Beta at slot 1, not anon.Alpha at slot 0");
    }
  });

  test("literal matches correct anonymous type in choice(anon.A, anon.B)", () => {
    const kActId = "type-disc-lit";
    const kTypeAlpha = services.runtime.types.addStructType("AlphaLit", {
      atomId: mkTestAtomId(),
      fields: List.empty(),
    });
    const kTypeBeta = services.runtime.types.addStructType("BetaLit", {
      atomId: mkTestAtomId(),
      fields: List.empty(),
    });

    const callDef = mkCallDef(
      bag(optional(choice(param("anon.AlphaLit", { anonymous: true }), param("anon.BetaLit", { anonymous: true }))))
    );
    const fnEntry = services.runtime.functions.register(4011, kActId, false, { exec: () => VOID_VALUE }, callDef);
    const actuator = new BrainTileActuatorDef(kActId, mkActionDescriptor("actuator", fnEntry));

    services.edit.tiles.registerTileDef(new BrainTileParameterDef("anon.AlphaLit", kTypeAlpha, { hidden: true }));
    services.edit.tiles.registerTileDef(new BrainTileParameterDef("anon.BetaLit", kTypeBeta, { hidden: true }));

    const betaLiteral = new BrainTileLiteralDef(kTypeBeta, {}, { valueLabel: "beta-val" }, services);

    const tiles = List.from<IBrainTileDef>([actuator, betaLiteral]);
    const emptyTiles = List.empty<IBrainTileDef>();
    const result = parseRule(
      emptyTiles,
      tiles,
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

    assert.equal(result.parseResult.diags.size(), 0, "should have no diagnostics");

    const doExprs = result.doParseResult.exprs;
    assert.equal(doExprs.size(), 1, "should have one do expression");
    const doExpr = doExprs.get(0);
    assert.ok(doExpr, "should have a do expression");
    assert.equal(doExpr.kind, "actuator");
    if (doExpr.kind === "actuator") {
      assert.equal(doExpr.anons.size(), 1, "should have one anonymous arg");
      const slotId = doExpr.anons.get(0)!.slotId;
      assert.equal(
        slotId,
        1,
        "literal with BetaLit type should match anon.BetaLit at slot 1, not anon.AlphaLit at slot 0"
      );
    }
  });
});

// ---- Field id resolution from the object's type ----
//
// An accessor must pair with a base of its own struct type; a mismatched
// pairing is rejected with AccessorBaseTypeMismatch. For a matching pairing,
// the field id and field type resolve during inference from the OBJECT's
// concrete struct type in the live registry -- never from the accessor's
// declared fieldTypeId, which can desync from the registered definition.

describe("Field id resolution from object type", () => {
  let av2Var: BrainTileVariableDef;
  let av3Var: BrainTileVariableDef;
  let numVar: BrainTileVariableDef;
  let entityVar: BrainTileVariableDef;
  let av2AccessorX: BrainTileAccessorDef;
  let av3AccessorX: BrainTileAccessorDef;
  let entityPosAccessorWrongType: BrainTileAccessorDef;

  before(() => {
    const types = services.runtime.types;
    // x is id 0 on Av2 but id 1 on Av3 -- the same field name, different ids.
    const av2 = types.addStructType("Av2Resolve", {
      atomId: mkTestAtomId(),
      fields: List.from([
        { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 },
        { name: "y", typeId: CoreTypeIds.Number, fieldIndex: 1 },
      ]),
    });
    const av3 = types.addStructType("Av3Resolve", {
      atomId: mkTestAtomId(),
      fields: List.from([
        { name: "y", typeId: CoreTypeIds.Number, fieldIndex: 0 },
        { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 1 },
        { name: "z", typeId: CoreTypeIds.Number, fieldIndex: 2 },
      ]),
    });
    const entity = types.addStructType("EntityResolve", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "pos", typeId: av2, fieldIndex: 0 }]),
    });
    av2Var = new BrainTileVariableDef(mkVariableTileId("av2-resolve"), "av2v", av2, "av2-resolve");
    av3Var = new BrainTileVariableDef(mkVariableTileId("av3-resolve"), "av3v", av3, "av3-resolve");
    numVar = new BrainTileVariableDef(mkVariableTileId("num-resolve"), "numv", CoreTypeIds.Number, "num-resolve");
    entityVar = new BrainTileVariableDef(mkVariableTileId("entity-resolve"), "entv", entity, "entity-resolve");
    av2AccessorX = new BrainTileAccessorDef(av2, "x", CoreTypeIds.Number);
    av3AccessorX = new BrainTileAccessorDef(av3, "x", CoreTypeIds.Number);
    // An Entity.pos accessor whose declared field type is wrong (Av3 rather than
    // the real Av2) -- simulates a stale binding on a nested chain.
    entityPosAccessorWrongType = new BrainTileAccessorDef(entity, "pos", av3);
  });

  function typeDiagCodes(result: ReturnType<typeof parseRule>): number[] {
    const codes: number[] = [];
    for (let i = 0; i < result.typeInfo.diags.size(); i++) {
      codes.push(result.typeInfo.diags.get(i).code as number);
    }
    return codes;
  }

  test("mismatched pairing: an accessor of a different struct type is rejected with no field id", () => {
    for (const [objectVar, accessor] of [
      [av2Var, av3AccessorX],
      [av3Var, av2AccessorX],
      [numVar, av2AccessorX],
    ] as const) {
      const result = parseRule(
        List.from<IBrainTileDef>([objectVar, accessor]),
        List.empty<IBrainTileDef>(),
        List.from([services.edit.tiles]),
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      );
      const expr = result.parseResult.exprs.get(0);
      assert.equal(expr.kind, "fieldAccess");
      assert.ok(typeDiagCodes(result).includes(TypeDiagCode.AccessorBaseTypeMismatch));
      assert.equal(result.typeInfo.typeEnv.get(expr.nodeId)?.fieldId, undefined);
    }
  });

  test("nested chain: fields resolve against each object's REAL type, not the accessor's declared field type", () => {
    // entity.pos.x : pos's accessor declares its field type as Av3, but pos's
    // real type is Av2, so the chain pairs and x resolves to Av2.x (0), not
    // Av3.x (1).
    const result = parseRule(
      List.from<IBrainTileDef>([entityVar, entityPosAccessorWrongType, av2AccessorX]),
      List.empty<IBrainTileDef>(),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    assert.deepEqual(typeDiagCodes(result), []);
    const outer = result.parseResult.exprs.get(0);
    assert.equal(outer.kind, "fieldAccess");
    assert.equal(result.typeInfo.typeEnv.get(outer.nodeId)?.fieldId, 0);
    if (outer.kind === "fieldAccess") {
      // the inner pos access resolved to id 0 as well
      assert.equal(result.typeInfo.typeEnv.get(outer.object.nodeId)?.fieldId, 0);
    }
  });

  test("unregistered struct type: field id is undefined", () => {
    const phantomTypeId = mkTypeId(NativeType.Struct, "PhantomResolve");
    const phantomVar = new BrainTileVariableDef(
      mkVariableTileId("phantom-resolve"),
      "phv",
      phantomTypeId,
      "phantom-resolve"
    );
    const phantomAccessorX = new BrainTileAccessorDef(phantomTypeId, "x", CoreTypeIds.Number);
    const result = parseRule(
      List.from<IBrainTileDef>([phantomVar, phantomAccessorX]),
      List.empty<IBrainTileDef>(),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    assert.deepEqual(typeDiagCodes(result), []);
    const expr = result.parseResult.exprs.get(0);
    assert.equal(expr.kind, "fieldAccess");
    assert.equal(result.typeInfo.typeEnv.get(expr.nodeId)?.fieldId, undefined);
  });
});

// ---- A head-only sensor's result, and its position ----

describe("A head-only sensor's result, and its position", () => {
  let plainStructSensor: BrainTileSensorDef;
  let inlineStructSensor: BrainTileSensorDef;
  let inlineNumberSensor: BrainTileSensorDef;
  let paramPace: BrainTileParameterDef;
  let opLess: BrainTileOperatorDef;
  let opAnd: BrainTileOperatorDef;
  let literalTrue: BrainTileLiteralDef;
  let accessorF: BrainTileAccessorDef;

  before(() => {
    const structTypeId = services.runtime.types.addStructType("SensorReadingCont", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "f", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    accessorF = new BrainTileAccessorDef(structTypeId, "f", CoreTypeIds.Number);
    paramPace = new BrainTileParameterDef("reading-cont.pace", CoreTypeIds.Number);
    opLess = new BrainTileOperatorDef("lt", {}, services);
    opAnd = new BrainTileOperatorDef("and", {}, services);
    literalTrue = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, services);

    const plainFnEntry = services.runtime.functions.register(
      4020,
      "reading-cont-plain",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    plainStructSensor = new BrainTileSensorDef(
      "reading-cont-plain",
      mkActionDescriptor("sensor", plainFnEntry, structTypeId),
      { headOnly: true }
    );

    const inlineFnEntry = services.runtime.functions.register(
      4021,
      "reading-cont-inline",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    inlineStructSensor = new BrainTileSensorDef(
      "reading-cont-inline",
      mkActionDescriptor("sensor", inlineFnEntry, structTypeId)
    );

    const inlineNumberFnEntry = services.runtime.functions.register(
      4022,
      "reading-cont-inline-number",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(
        bag(optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })), optional(param("reading-cont.pace")))
      )
    );
    inlineNumberSensor = new BrainTileSensorDef(
      "reading-cont-inline-number",
      mkActionDescriptor("sensor", inlineNumberFnEntry, CoreTypeIds.Number)
    );
  });

  /** The parse diagnostics of `when` standing as a WHEN side, and `doTiles` as a DO side, as `code@from-to`. */
  function ruleDiags(when: IBrainTileDef[], doTiles: IBrainTileDef[] = []): string[] {
    const result = parseRule(
      List.from(when),
      List.from(doTiles),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    return result.parseResult.diags.toArray().map((d) => `${d.code}@${d.span.from}-${d.span.to}`);
  }

  const offHead = (at: number) => `${ParseDiagCode.HeadOnlySensorOutOfPosition}@${at}-${at + 1}`;

  test("[head-only sensor] [f] - an accessor follows a head-only sensor at the head of a WHEN side", () => {
    runParseTest({ name: "plain.f", tiles: [plainStructSensor, accessorF], shouldPass: true });
  });

  test("[head-only sensor] [f] [+] [5] - an infix operator takes the head-only sensor's field", () => {
    runParseTest({ name: "plain.f+5", tiles: [plainStructSensor, accessorF, opAdd, literal5], shouldPass: true });
  });

  test("[inline sensor] [f] - accessor follows an inline sensor", () => {
    runParseTest({ name: "inline.f", tiles: [inlineStructSensor, accessorF], shouldPass: true });
  });

  test("[inline sensor] [f] [+] [5] - infix operator follows an inline sensor's field access", () => {
    runParseTest({ name: "inline.f+5", tiles: [inlineStructSensor, accessorF, opAdd, literal5], shouldPass: true });
  });

  test("the head is the first tile, or the first after prefix operators and opening parentheses alone", () => {
    const heads: [string, IBrainTileDef[]][] = [
      ["first", [plainStructSensor, accessorF, opLess, literal5]],
      ["under not", [opNot, plainStructSensor, accessorF, opLess, literal5]],
      ["in a group", [openParen, plainStructSensor, accessorF, opAdd, literal5, closeParen, opLess, literal5]],
      ["in a group under not", [opNot, openParen, plainStructSensor, accessorF, opLess, literal5, closeParen]],
      ["under not in a group", [openParen, opNot, plainStructSensor, accessorF, opLess, literal5, closeParen]],
      ["with an and after it", [plainStructSensor, accessorF, opLess, literal5, opAnd, literalTrue]],
    ];
    for (const [name, tiles] of heads) {
      assert.deepEqual(ruleDiags(tiles), [], `${name}: a head-only sensor at the head reports nothing`);
    }
  });

  test("off the head of a WHEN side a head-only sensor call is reported once, at its own tile", () => {
    const refused: [string, IBrainTileDef[], string[]][] = [
      ["the right operand of add", [literal5, opAdd, plainStructSensor, accessorF], [offHead(2)]],
      ["right of and", [literalTrue, opAnd, plainStructSensor, accessorF, opLess, literal5], [offHead(2)]],
      ["a bare value", [inlineNumberSensor, plainStructSensor, accessorF], [offHead(1)]],
      ["after a parameter word", [inlineNumberSensor, paramPace, plainStructSensor, accessorF], [offHead(2)]],
      ["a group not at the head", [literal5, opAdd, openParen, plainStructSensor, accessorF, closeParen], [offHead(3)]],
      ["under not, off the head", [literalTrue, opAnd, opNot, plainStructSensor, accessorF], [offHead(3)]],
      [
        "two in one rule",
        [plainStructSensor, accessorF, opLess, plainStructSensor, accessorF, opAdd, plainStructSensor, accessorF],
        [offHead(3), offHead(6)],
      ],
    ];
    for (const [name, tiles, expected] of refused) {
      assert.deepEqual(ruleDiags(tiles), expected, name);
    }
  });

  test("the position check reads the parse: a head-only sensor in the side's surplus has the surplus's report alone", () => {
    assert.deepEqual(ruleDiags([plainStructSensor, plainStructSensor]), [
      `${ParseDiagCode.UnexpectedExpressionAfterExpression}@1-2`,
    ]);
  });

  test("the position check is an error that names the sensor tile", () => {
    const result = parseRule(
      List.from<IBrainTileDef>([literal5, opAdd, plainStructSensor, accessorF]),
      List.empty<IBrainTileDef>(),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const diag = result.whenParseResult.diags
      .toArray()
      .find((d) => d.code === ParseDiagCode.HeadOnlySensorOutOfPosition);
    assert.ok(diag, "the off-head sensor is reported");
    assert.equal(diagnosticSeverity(diag.code), "error");
    assert.equal(diag.params?.tileId, plainStructSensor.tileId);
    assert.equal(typeof diag.params?.tileLabel, "string");
  });

  test("on a DO side a head-only sensor reports its placement alone", () => {
    assert.deepEqual(ruleDiags([], [literal5, opAdd, plainStructSensor, accessorF]), [
      `${ParseDiagCode.TilePlacementSideMismatch}@2-3`,
    ]);
  });
});

// ---- WHEN-result consumer eligibility ----

describe("WHEN-result consumer eligibility", () => {
  // Isolated services: the conversion registered below is visible only to these tests.
  let isolated: BrainServices;
  let stringConsumer: BrainTileSensorDef;

  before(() => {
    isolated = __test__createBrainServices();
    const fnEntry = isolated.runtime.functions.register(
      4030,
      "when-result-string-consumer",
      false,
      { exec: () => VOID_VALUE },
      mkCallDef(bag())
    );
    stringConsumer = new BrainTileSensorDef(
      "when-result-string-consumer",
      mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean),
      { consumesWhenResult: CoreTypeIds.String }
    );
    // Buffer reaches String only as Buffer -> Number -> String.
    isolated.shared.conversions.register({
      id: 4031,
      fromType: CoreTypeIds.Buffer,
      toType: CoreTypeIds.Number,
      cost: 1,
      fn: { exec: () => VOID_VALUE },
    });
  });

  test("a WHEN result one conversion from the required type is eligible", () => {
    assert.ok(whenResultConsumerEligible(stringConsumer, CoreTypeIds.Number, isolated.shared.conversions));
  });

  test("a WHEN result reaching the required type only through two conversions is not eligible", () => {
    assert.equal(isolated.shared.conversions.get(CoreTypeIds.Buffer, CoreTypeIds.String), undefined);
    assert.notEqual(
      isolated.shared.conversions.findBestPath(CoreTypeIds.Buffer, CoreTypeIds.String),
      undefined,
      "an unbounded search reaches String through Number"
    );

    assert.ok(!whenResultConsumerEligible(stringConsumer, CoreTypeIds.Buffer, isolated.shared.conversions));
  });
});

// ---- A parameter declaring optionalValue ----

describe("A parameter declaring optionalValue", () => {
  const kSpeedId = "ov-parse.speed";
  const kFastId = "ov-parse.fast";
  let plainActuator: BrainTileActuatorDef;
  let optionalValueActuator: BrainTileActuatorDef;
  let paramSpeed: BrainTileParameterDef;
  let modFast: BrainTileModifierDef;
  let literalHi: BrainTileLiteralDef;

  /** Registers an actuator taking a number or string bare value, `speed` (declaring `optionalValue` when asked), and `fast`. */
  function registerActuator(fnId: number, optionalValue: true | undefined): BrainTileActuatorDef {
    const name = `ov-parse.actuator.${fnId}`;
    const callDef = mkCallDef(
      bag(
        choice(
          param(CoreParameterId.AnonymousNumber, { anonymous: true }),
          param(CoreParameterId.AnonymousString, { anonymous: true })
        ),
        param(kSpeedId, { optionalValue }),
        mod(kFastId)
      )
    );
    const fnEntry = services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, callDef);
    return new BrainTileActuatorDef(name, mkActionDescriptor("actuator", fnEntry));
  }

  /** The slot ids the parsed call fills, its parse diagnostic codes, and its type diagnostic codes. */
  function parseCall(actuator: BrainTileActuatorDef, args: IBrainTileDef[]) {
    const result = parseRule(
      List.empty<IBrainTileDef>(),
      List.from<IBrainTileDef>([actuator, ...args]),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const expr = result.doParseResult.exprs.get(0);
    if (expr.kind !== "actuator") assert.fail(`expected an actuator call, got ${expr.kind}`);
    const slotIds = (slots: ReadonlyList<SlotExpr>) => slots.toArray().map((slot) => slot.slotId);
    return {
      anons: slotIds(expr.anons),
      parameters: slotIds(expr.parameters),
      modifiers: slotIds(expr.modifiers),
      parseDiags: result.parseResult.diags.toArray().map((diag) => diag.code),
      typeDiags: result.typeInfo.diags.toArray().map((diag) => diag.code),
    };
  }

  before(() => {
    paramSpeed = new BrainTileParameterDef(kSpeedId, CoreTypeIds.Number);
    modFast = new BrainTileModifierDef(kFastId);
    services.edit.tiles.registerTileDef(paramSpeed);
    services.edit.tiles.registerTileDef(modFast);
    literalHi = new BrainTileLiteralDef(CoreTypeIds.String, "hi", {}, services);
    plainActuator = registerActuator(4040, undefined);
    optionalValueActuator = registerActuator(4041, true);
  });

  test("parses and type-checks a call exactly as the same call without it", () => {
    const placements: IBrainTileDef[][] = [
      [paramSpeed, literal5, modFast, literalHi],
      [literal5, modFast, paramSpeed, literal3],
      [literalHi, paramSpeed, literal2, opAdd, literal3],
      [modFast],
    ];
    for (const args of placements) {
      assert.deepEqual(parseCall(optionalValueActuator, args), parseCall(plainActuator, args));
    }
    assert.deepEqual(parseCall(plainActuator, [paramSpeed, literal5, modFast, literalHi]), {
      anons: [1],
      parameters: [2],
      modifiers: [3],
      parseDiags: [],
      typeDiags: [],
    });
  });
});

// ---- A lone parameter word ----

describe("A lone parameter word", () => {
  const kSpeedId = "lone.speed";
  const kAmountId = "lone.amount";
  const kRangeId = "lone.range";
  const kFastId = "lone.fast";
  const kTurboId = "lone.turbo";
  /** `speed` declares `optionalValue`. */
  let paramSpeed: BrainTileParameterDef;
  /** `amount` does not declare `optionalValue`. */
  let paramAmount: BrainTileParameterDef;
  let paramRange: BrainTileParameterDef;
  let modFast: BrainTileModifierDef;
  let modTurbo: BrainTileModifierDef;
  /** Actuator taking `speed`, `amount`, `range`, and `fast`. */
  let actuator: BrainTileActuatorDef;
  /** Actuator taking no arguments. */
  let bareActuator: BrainTileActuatorDef;
  /** Head-only sensor with a struct result, taking the same arguments as `actuator`. */
  let sensor: BrainTileSensorDef;
  let accessorF: BrainTileAccessorDef;
  let opNegate: BrainTileOperatorDef;

  /** Registers a host action named `name` under `fnId` with `callSpec`. */
  function register(fnId: number, name: string, callSpec: BrainActionCallSpec) {
    return services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(callSpec));
  }

  function parse(tiles: IBrainTileDef[]) {
    return parseBrainTiles(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
  }

  /** The action call `expr` is; fails the test for any other node. */
  function asCall(expr: Expr): ActuatorExpr | SensorExpr {
    if (expr.kind !== "actuator" && expr.kind !== "sensor") assert.fail(`expected an action call, got ${expr.kind}`);
    return expr;
  }

  /** Asserts `entry` is a lone word of `word` at tile index `at`: a parameter node with no value, spanning the word. */
  function assertLone(entry: SlotExpr, word: BrainTileParameterDef, at: number): void {
    assert.equal(entry.at, at);
    const node = entry.expr;
    if (node.kind !== "parameter") assert.fail(`expected a parameter node, got ${node.kind}`);
    assert.equal(node.tileDef, word);
    assert.equal(node.value, undefined, "a lone word has no value");
    assert.deepEqual(node.span, { from: at, to: at + 1 });
  }

  before(() => {
    paramSpeed = new BrainTileParameterDef(kSpeedId, CoreTypeIds.Number);
    paramAmount = new BrainTileParameterDef(kAmountId, CoreTypeIds.Number);
    paramRange = new BrainTileParameterDef(kRangeId, CoreTypeIds.Number);
    modFast = new BrainTileModifierDef(kFastId);
    modTurbo = new BrainTileModifierDef(kTurboId);
    for (const tile of [paramSpeed, paramAmount, paramRange, modFast, modTurbo]) {
      services.edit.tiles.registerTileDef(tile);
    }
    const callSpec = bag(
      optional(param(kSpeedId, { optionalValue: true })),
      optional(param(kAmountId)),
      optional(param(kRangeId)),
      optional(mod(kFastId))
    );
    actuator = new BrainTileActuatorDef(
      "lone.act",
      mkActionDescriptor("actuator", register(4050, "lone.act", callSpec))
    );
    bareActuator = new BrainTileActuatorDef(
      "lone.bare",
      mkActionDescriptor("actuator", register(4051, "lone.bare", bag()))
    );
    const structTypeId = services.runtime.types.addStructType("LoneWordReading", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "f", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    accessorF = new BrainTileAccessorDef(structTypeId, "f", CoreTypeIds.Number);
    sensor = new BrainTileSensorDef(
      "lone.sense",
      mkActionDescriptor("sensor", register(4052, "lone.sense", callSpec), structTypeId),
      { headOnly: true }
    );
    opNegate = new BrainTileOperatorDef("neg", {}, services);
  });

  /**
   * One kind of tile that does not begin an operand, placed after a word. `tiles`
   * builds the side around the word, `wordAt` is the word's tile index, `codes`
   * names the diagnostic codes the side reports besides the word's own, and
   * `then` asserts what became of the tile after the word.
   */
  interface LoneCase {
    name: string;
    tiles: (word: BrainTileParameterDef) => IBrainTileDef[];
    wordAt: number;
    codes: () => number[];
    then: (result: ParseResult) => void;
  }

  const loneCases: LoneCase[] = [
    {
      name: "a modifier, which the call claims",
      tiles: (word) => [actuator, word, modFast],
      wordAt: 1,
      codes: () => [],
      then: (result) => {
        const call = asCall(result.exprs.get(0));
        assert.equal(call.modifiers.size(), 1);
        assert.equal(call.modifiers.get(0).at, 2);
      },
    },
    {
      name: "another parameter word, which the call claims with its own value",
      tiles: (word) => [actuator, word, paramRange, literal5],
      wordAt: 1,
      codes: () => [],
      then: (result) => {
        const call = asCall(result.exprs.get(0));
        assert.equal(call.parameters.size(), 2);
        const range = call.parameters.get(1);
        assert.equal(range.at, 2);
        assert.equal(range.expr.kind === "parameter" ? range.expr.value?.kind : undefined, "literal");
      },
    },
    {
      name: "an actuator tile, which starts the side's surplus after the side's expression",
      tiles: (word) => [actuator, word, bareActuator],
      wordAt: 1,
      codes: () => [ParseDiagCode.UnexpectedActionCallAfterExpression],
      then: (result) => {
        assert.equal(result.exprs.size(), 2);
        const surplus = result.exprs.get(1);
        assert.equal(surplus.kind, "errorExpr");
        assert.equal(surplus.kind === "errorExpr" ? surplus.expr : "none", undefined, "the surplus is not parsed");
      },
    },
    {
      name: "an infix operator, stranded after the side's expression as at any actuator call",
      tiles: (word) => [actuator, word, opAdd],
      wordAt: 1,
      codes: () => [ParseDiagCode.UnexpectedOperatorInExpression],
      then: (result) => {
        assert.equal(result.exprs.size(), 2);
        assert.equal(result.exprs.get(1).kind, "errorExpr");
      },
    },
    {
      name: "an accessor, stranded after the side's expression as at any actuator call",
      tiles: (word) => [actuator, word, accessorF],
      wordAt: 1,
      codes: () => [ParseDiagCode.UnexpectedTokenKindInExpression],
      then: (result) => {
        assert.equal(result.exprs.size(), 2);
        assert.equal(result.exprs.get(1).kind, "errorExpr");
      },
    },
    {
      name: "a closing parenthesis, which closes the group holding the call",
      tiles: (word) => [openParen, sensor, word, closeParen],
      wordAt: 2,
      codes: () => [],
      then: (result) => {
        assert.equal(result.exprs.size(), 1);
        assert.equal(result.exprs.get(0).parenGroup, "closed");
      },
    },
    {
      name: "an assignment operator, stranded after the side's expression",
      tiles: (word) => [actuator, word, opAssign],
      wordAt: 1,
      codes: () => [ParseDiagCode.UnexpectedOperatorInExpression],
      then: (result) => {
        assert.equal(result.exprs.size(), 2);
        assert.equal(result.exprs.get(1).kind, "errorExpr");
      },
    },
    {
      name: "a group control-flow tile, stranded after the side's expression",
      tiles: (word) => [actuator, word, new BrainTileControlFlowDef(CoreControlFlowId.Group)],
      wordAt: 1,
      codes: () => [ParseDiagCode.UnexpectedControlFlowInExpression],
      then: (result) => {
        assert.equal(result.exprs.size(), 2);
        assert.equal(result.exprs.get(1).kind, "errorExpr");
      },
    },
    {
      name: "an await control-flow tile, stranded after the side's expression",
      tiles: (word) => [actuator, word, new BrainTileControlFlowDef(CoreControlFlowId.Await)],
      wordAt: 1,
      codes: () => [ParseDiagCode.UnexpectedControlFlowInExpression],
      then: (result) => {
        assert.equal(result.exprs.size(), 2);
        assert.equal(result.exprs.get(1).kind, "errorExpr");
      },
    },
    {
      name: "a missing tile, stranded after the side's expression",
      tiles: (word) => [actuator, word, new BrainTileMissingDef("tile.page->lone-gone", "page", "gone")],
      wordAt: 1,
      codes: () => [ParseDiagCode.UnexpectedTokenKindInExpression],
      then: (result) => {
        assert.equal(result.exprs.size(), 2);
        assert.equal(result.exprs.get(1).kind, "errorExpr");
      },
    },
    {
      name: "the end of the side",
      tiles: (word) => [actuator, word],
      wordAt: 1,
      codes: () => [],
      then: (result) => {
        assert.equal(result.exprs.size(), 1);
      },
    },
  ];

  for (const tc of loneCases) {
    test(`before ${tc.name}: a word declaring optionalValue is lone and reports nothing`, () => {
      const result = parse(tc.tiles(paramSpeed));
      const call = asCall(result.exprs.get(0));
      assertLone(call.parameters.get(0), paramSpeed, tc.wordAt);
      assert.deepEqual(
        result.diags.toArray().map((diag) => diag.code),
        tc.codes()
      );
      tc.then(result);
    });

    test(`before ${tc.name}: a word not declaring optionalValue is lone and reports its missing value once, at the word`, () => {
      const result = parse(tc.tiles(paramAmount));
      const call = asCall(result.exprs.get(0));
      assertLone(call.parameters.get(0), paramAmount, tc.wordAt);
      assert.deepEqual(
        result.diags.toArray().map((diag) => diag.code),
        [ParseDiagCode.ExpectedExpressionInSubExpr, ...tc.codes()]
      );
      assert.deepEqual(result.diags.get(0).span, { from: tc.wordAt, to: tc.wordAt + 1 });
      assert.deepEqual(result.diags.get(0).params, { tileId: paramAmount.tileId }, "the diagnostic names the word");
      tc.then(result);
    });
  }

  test("type checking maps a lone word, expects its parameter's type, and has no value to validate", () => {
    for (const word of [paramSpeed, paramAmount]) {
      const result = parseRule(
        List.empty<IBrainTileDef>(),
        List.from<IBrainTileDef>([actuator, word, modFast]),
        List.from([services.edit.tiles]),
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      );
      const node = asCall(result.doParseResult.exprs.get(0)).parameters.get(0).expr;
      assert.equal(result.parseResult.nodes.get(node.nodeId), node, "the node map holds the lone word");
      const typeInfo = result.typeInfo.typeEnv.get(node.nodeId);
      assert.equal(typeInfo?.expected, CoreTypeIds.Number, "the lone word expects its parameter's type");
      assert.equal(typeInfo?.conversion, undefined);
      assert.deepEqual(result.typeInfo.diags.toArray(), [], "a lone word reports no type diagnostic");
    }
  });

  test("a word takes as its value each kind of tile that begins an operand", () => {
    const modeTypeId = services.runtime.types.addEnumType("LoneWordMode", {
      atomId: mkTestAtomId(),
      symbols: List.from([{ key: "idle", label: "idle", value: "idle" }]),
      defaultKey: "idle",
    });
    const inlineSensor = new BrainTileSensorDef(
      "lone.inline",
      mkActionDescriptor("sensor", register(4053, "lone.inline", bag()), CoreTypeIds.Number)
    );
    const operands: { name: string; tiles: IBrainTileDef[]; kind: Expr["kind"] }[] = [
      { name: "number literal", tiles: [literal5], kind: "literal" },
      {
        name: "nil literal",
        tiles: [new BrainTileLiteralDef(CoreTypeIds.Nil, undefined, {}, services)],
        kind: "literal",
      },
      {
        name: "boolean literal",
        tiles: [new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, services)],
        kind: "literal",
      },
      {
        name: "enum literal",
        tiles: [new BrainTileLiteralDef(modeTypeId, "idle", { valueLabel: "idle" }, services)],
        kind: "literal",
      },
      { name: "page tile", tiles: [new BrainTilePageDef("lone-page")], kind: "literal" },
      {
        name: "variable",
        tiles: [new BrainTileVariableDef(mkVariableTileId("lone-var"), "lone_var", CoreTypeIds.Number, "lone-var")],
        kind: "variable",
      },
      { name: "output", tiles: [new BrainTileOutputDef(CoreTypeIds.Number, "lone-out")], kind: "output" },
      { name: "inline sensor", tiles: [inlineSensor], kind: "sensor" },
      { name: "head-only sensor", tiles: [sensor], kind: "sensor" },
      { name: "opening parenthesis", tiles: [openParen, literal5, closeParen], kind: "literal" },
      { name: "prefix operator", tiles: [opNegate, literal5], kind: "unaryOp" },
    ];
    for (const operand of operands) {
      const result = parse([actuator, paramAmount, ...operand.tiles]);
      assert.deepEqual(result.diags.toArray(), [], operand.name);
      const entry = asCall(result.exprs.get(0)).parameters.get(0);
      assert.equal(entry.at, 1, operand.name);
      const node = entry.expr;
      if (node.kind !== "parameter") assert.fail(`expected a parameter node, got ${node.kind}`);
      assert.equal(node.value?.kind, operand.kind, operand.name);
      assert.deepEqual(node.span, { from: 1, to: 2 + operand.tiles.length }, operand.name);
    }
  });

  test("every argument records the tile index it starts at", () => {
    const callSpec = bag(
      optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
      optional(param(kSpeedId, { optionalValue: true })),
      optional(param(kRangeId)),
      optional(mod(kFastId))
    );
    const mixed = new BrainTileActuatorDef(
      "lone.mixed",
      mkActionDescriptor("actuator", register(4054, "lone.mixed", callSpec))
    );
    const result = parse([mixed, literal5, paramSpeed, modFast, paramRange, literal2, opAdd, literal3]);
    assert.deepEqual(result.diags.toArray(), []);
    const call = asCall(result.exprs.get(0));
    const starts = (slots: ReadonlyList<SlotExpr>) => slots.toArray().map((slot) => slot.at);
    assert.deepEqual(starts(call.anons), [1]);
    assert.deepEqual(starts(call.parameters), [2, 4]);
    assert.deepEqual(starts(call.modifiers), [3]);
    assertLone(call.parameters.get(0), paramSpeed, 2);
  });

  test("a bare value whose first tile is not its first operand records the index of its first tile", () => {
    const callSpec = bag(optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })));
    const bareOnly = new BrainTileActuatorDef(
      "lone.bare-at",
      mkActionDescriptor("actuator", register(4058, "lone.bare-at", callSpec))
    );
    const grouped = asCall(parse([bareOnly, openParen, literal5, closeParen]).exprs.get(0)).anons.get(0);
    assert.equal(grouped.at, 1, "a parenthesized bare value starts at its opening parenthesis");
    assert.notEqual(grouped.expr.kind === "literal" ? grouped.expr.span.from : undefined, 1);
    const negated = asCall(parse([bareOnly, opNegate, literal5]).exprs.get(0)).anons.get(0);
    assert.equal(negated.at, 1, "a bare value under a prefix operator starts at the operator");
  });

  test("an operator or accessor after a sensor's lone word takes the call's result", () => {
    const opGreater = new BrainTileOperatorDef("gt", {}, services);
    const opNot = new BrainTileOperatorDef("not", {}, services);
    for (const word of [paramSpeed, paramAmount]) {
      const expectedCodes = word === paramAmount ? [ParseDiagCode.ExpectedExpressionInSubExpr] : [];

      // [sensor] [word] [>] [5]: at the head of the side > takes the call; the word is lone.
      const headed = parse([sensor, word, opGreater, literal5]);
      assert.deepEqual(
        headed.diags.toArray().map((diag) => diag.code),
        expectedCodes
      );
      const atHead = headed.exprs.get(0);
      if (atHead.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${atHead.kind}`);
      assert.equal(atHead.operator, opGreater);
      assertLone(asCall(atHead.left).parameters.get(0), word, 1);

      // [sensor] [word] [f]: the accessor reads the call's result; the word is lone.
      const read = parse([sensor, word, accessorF]);
      assert.deepEqual(
        read.diags.toArray().map((diag) => diag.code),
        expectedCodes
      );
      const field = read.exprs.get(0);
      if (field.kind !== "fieldAccess") assert.fail(`expected a field access, got ${field.kind}`);
      assertLone(asCall(field.object).parameters.get(0), word, 1);

      // [not] [sensor] [word] [>] [5]: > takes `not` of the call; the word is lone.
      const negated = parse([opNot, sensor, word, opGreater, literal5]);
      assert.deepEqual(
        negated.diags.toArray().map((diag) => diag.code),
        expectedCodes
      );
      const comparison = negated.exprs.get(0);
      if (comparison.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${comparison.kind}`);
      assert.equal(comparison.operator, opGreater);
      if (comparison.left.kind !== "unaryOp") assert.fail(`expected a unary operation, got ${comparison.left.kind}`);
      assertLone(asCall(comparison.left.operand).parameters.get(0), word, 2);

      // [5] [>] [sensor] [word] [*] [2]: * takes the call itself; the word is lone.
      const scaled = parse([literal5, opGreater, sensor, word, opMultiply, literal2]);
      assert.deepEqual(
        scaled.diags.toArray().map((diag) => diag.code),
        expectedCodes
      );
      const outer = scaled.exprs.get(0);
      if (outer.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${outer.kind}`);
      const product = outer.right;
      if (product.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${product.kind}`);
      assert.equal(product.operator, opMultiply);
      assertLone(asCall(product.left).parameters.get(0), word, 3);
    }
  });

  describe("after a lone word no tile starts a bare value", () => {
    let anonActuator: BrainTileActuatorDef;

    before(() => {
      const callSpec = bag(
        optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
        optional(param(kSpeedId, { optionalValue: true })),
        optional(param(kAmountId))
      );
      anonActuator = new BrainTileActuatorDef(
        "lone.anon",
        mkActionDescriptor("actuator", register(4059, "lone.anon", callSpec))
      );
    });

    /** A next tile after the lone word, and the codes its stranding reports besides the word's own. */
    const nextTiles: { name: string; tile: () => IBrainTileDef; codes: () => number[] }[] = [
      {
        name: "an actuator tile",
        tile: () => bareActuator,
        codes: () => [ParseDiagCode.UnexpectedActionCallAfterExpression],
      },
      {
        name: "an infix operator",
        tile: () => opAdd,
        codes: () => [ParseDiagCode.UnexpectedOperatorInExpression],
      },
      {
        name: "a closing parenthesis",
        tile: () => closeParen,
        codes: () => [ParseDiagCode.UnexpectedControlFlowInExpression],
      },
    ];

    for (const next of nextTiles) {
      for (const optionalValue of [true, false]) {
        test(`${next.name} is left to the side, for a word ${optionalValue ? "declaring" : "not declaring"} optionalValue`, () => {
          const word = optionalValue ? paramSpeed : paramAmount;
          const result = parse([anonActuator, word, next.tile()]);
          const call = asCall(result.exprs.get(0));
          assertLone(call.parameters.get(0), word, 1);
          assert.equal(call.anons.size(), 0, "the open bare value slot stays empty");
          assert.deepEqual(call.span, { from: 0, to: 2 }, "the call ends at the lone word");
          assert.equal(result.exprs.size(), 2, "the tile stands after the side's expression");
          assert.deepEqual(
            result.diags.toArray().map((diag) => diag.code),
            [...(optionalValue ? [] : [ParseDiagCode.ExpectedExpressionInSubExpr]), ...next.codes()]
          );
        });
      }
    }
  });

  describe("under a conditional", () => {
    let conditionalActuator: BrainTileActuatorDef;

    before(() => {
      const callSpec = bag(
        optional(param(kSpeedId, { optionalValue: true, name: "speed" })),
        optional(param(kAmountId, { name: "amount" })),
        conditional("speed", optional(mod(kTurboId))),
        conditional("amount", optional(mod(kFastId)))
      );
      conditionalActuator = new BrainTileActuatorDef(
        "lone.cond",
        mkActionDescriptor("actuator", register(4055, "lone.cond", callSpec))
      );
    });

    test("a lone word declaring optionalValue matches its parameter for a conditional naming it", () => {
      const result = parse([conditionalActuator, paramSpeed, modTurbo]);
      assert.deepEqual(result.diags.toArray(), []);
      const call = asCall(result.exprs.get(0));
      assertLone(call.parameters.get(0), paramSpeed, 1);
      assert.equal(call.modifiers.size(), 1, "the conditional's modifier is claimed");
    });

    test("a lone word not declaring optionalValue matches its parameter for a conditional naming it", () => {
      const result = parse([conditionalActuator, paramAmount, modFast]);
      assert.deepEqual(
        result.diags.toArray().map((diag) => diag.code),
        [ParseDiagCode.ExpectedExpressionInSubExpr]
      );
      const call = asCall(result.exprs.get(0));
      assertLone(call.parameters.get(0), paramAmount, 1);
      assert.equal(call.modifiers.size(), 1, "the conditional's modifier is claimed");
    });

    test("without the word the conditional's modifier is not claimed", () => {
      const result = parse([conditionalActuator, modTurbo]);
      assert.equal(asCall(result.exprs.get(0)).modifiers.size(), 0);
      assert.ok(result.diags.size() > 0);
    });
  });

  describe("after a backtracked attempt", () => {
    test("an option abandoned after its lone word reports the word's missing value only from the option that matched", () => {
      const callSpec = bag(choice(seq(param(kAmountId), mod(kFastId)), seq(param(kAmountId), mod(kTurboId))));
      const choiceActuator = new BrainTileActuatorDef(
        "lone.choice",
        mkActionDescriptor("actuator", register(4056, "lone.choice", callSpec))
      );
      const result = parse([choiceActuator, paramAmount, modTurbo]);
      assert.deepEqual(
        result.diags.toArray().map((diag) => diag.code),
        [ParseDiagCode.ExpectedExpressionInSubExpr]
      );
      const call = asCall(result.exprs.get(0));
      assertLone(call.parameters.get(0), paramAmount, 1);
      assert.equal(call.modifiers.size(), 1);
    });

    test("an abandoned attempt that matched nothing leaves none of its own diagnostics behind", () => {
      const callSpec = bag(optional(seq(param(kAmountId), mod(kFastId))));
      const seqActuator = new BrainTileActuatorDef(
        "lone.seq",
        mkActionDescriptor("actuator", register(4057, "lone.seq", callSpec))
      );
      const result = parse([seqActuator, paramAmount]);
      assert.equal(asCall(result.exprs.get(0)).parameters.size(), 0, "the abandoned word is not the call's");
      assert.deepEqual(
        result.diags.toArray().map((diag) => diag.code),
        [ParseDiagCode.UnexpectedTokenKindInExpression]
      );
    });
  });
});

// ---- Bare values and argument values ----

describe("Bare values and argument values", () => {
  const kPaceId = "argval.pace";
  const kReachId = "argval.reach";
  const kSoftId = "argval.soft";
  /** `pace` declares `optionalValue`. */
  let paramPace: BrainTileParameterDef;
  /** `reach` does not declare `optionalValue`. */
  let paramReach: BrainTileParameterDef;
  let modSoft: BrainTileModifierDef;
  /** Head-only sensor with a struct result, taking an optional bare Number, `pace`, `reach`, and `soft`. */
  let sensor: BrainTileSensorDef;
  /** Actuator taking the same arguments as `sensor`. */
  let actuator: BrainTileActuatorDef;
  /** Actuator taking no arguments. */
  let plainActuator: BrainTileActuatorDef;
  let accessorF: BrainTileAccessorDef;
  let opNot: BrainTileOperatorDef;
  let opNegate: BrainTileOperatorDef;
  let opGreater: BrainTileOperatorDef;
  let opEqual: BrainTileOperatorDef;
  let opAnd: BrainTileOperatorDef;
  let opOr: BrainTileOperatorDef;
  let opDivide: BrainTileOperatorDef;
  let opModulo: BrainTileOperatorDef;

  function register(fnId: number, name: string, callSpec: BrainActionCallSpec) {
    return services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(callSpec));
  }

  function parse(tiles: IBrainTileDef[]) {
    return parseBrainTiles(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
  }

  /** The action call `expr` is; fails the test for any other node. */
  function asCall(expr: Expr): ActuatorExpr | SensorExpr {
    if (expr.kind !== "actuator" && expr.kind !== "sensor") assert.fail(`expected an action call, got ${expr.kind}`);
    return expr;
  }

  /** The value of the parameter `entry` records; fails the test for a lone word. */
  function valueOf(entry: SlotExpr): Expr {
    const node = entry.expr;
    if (node.kind !== "parameter" || node.value === undefined) assert.fail("expected a parameter with a value");
    return node.value;
  }

  /** The codes of the diagnostics `result` reports. */
  function codes(result: ParseResult): number[] {
    return result.diags.toArray().map((diag) => diag.code);
  }

  /** The tiles a call may end with while its bare value slot is open: its own tile alone, a modifier, a lone word. */
  const lastTiles: { name: string; tiles: () => IBrainTileDef[] }[] = [
    { name: "the call's tile", tiles: () => [] },
    { name: "a modifier", tiles: () => [modSoft] },
    { name: "a lone parameter word", tiles: () => [paramPace] },
  ];

  before(() => {
    paramPace = new BrainTileParameterDef(kPaceId, CoreTypeIds.Number);
    paramReach = new BrainTileParameterDef(kReachId, CoreTypeIds.Number);
    modSoft = new BrainTileModifierDef(kSoftId);
    for (const tile of [paramPace, paramReach, modSoft]) services.edit.tiles.registerTileDef(tile);
    const callSpec = () =>
      bag(
        optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
        optional(param(kPaceId, { optionalValue: true })),
        optional(param(kReachId)),
        optional(mod(kSoftId))
      );
    const structTypeId = services.runtime.types.addStructType("ArgValReading", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "f", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    });
    accessorF = new BrainTileAccessorDef(structTypeId, "f", CoreTypeIds.Number);
    sensor = new BrainTileSensorDef(
      "argval.sense",
      mkActionDescriptor("sensor", register(4070, "argval.sense", callSpec()), structTypeId),
      { headOnly: true }
    );
    actuator = new BrainTileActuatorDef(
      "argval.act",
      mkActionDescriptor("actuator", register(4071, "argval.act", callSpec()))
    );
    plainActuator = new BrainTileActuatorDef(
      "argval.plain",
      mkActionDescriptor("actuator", register(4072, "argval.plain", bag()))
    );
    opNot = new BrainTileOperatorDef("not", {}, services);
    opNegate = new BrainTileOperatorDef("neg", {}, services);
    opGreater = new BrainTileOperatorDef("gt", {}, services);
    opEqual = new BrainTileOperatorDef("eq", {}, services);
    opAnd = new BrainTileOperatorDef("and", {}, services);
    opOr = new BrainTileOperatorDef("or", {}, services);
    opDivide = new BrainTileOperatorDef("div", {}, services);
    opModulo = new BrainTileOperatorDef("mod", {}, services);
  });

  describe("a bare value starts only at a tile that begins an operand", () => {
    for (const last of lastTiles) {
      test(`after ${last.name}, a tile that begins no operand is left to the side`, () => {
        // An actuator has no result, so an infix operator or accessor after it
        // is left to the side as well; after a sensor it takes the result.
        const nexts: [string, IBrainTileDef, readonly IBrainTileDef[]][] = [
          ["an infix operator", opAdd, [actuator]],
          ["an accessor", accessorF, [actuator]],
          ["a closing parenthesis", closeParen, [actuator, sensor]],
          ["an actuator tile", plainActuator, [actuator, sensor]],
        ];
        for (const [name, next, calls] of nexts) {
          for (const call of calls) {
            const result = parse([call, ...last.tiles(), next]);
            const parsed = asCall(result.exprs.get(0));
            assert.equal(parsed.anons.size(), 0, `${name} starts no bare value of the ${call.kind}`);
            assert.equal(parsed.span.to, 1 + last.tiles().length, `the ${call.kind} ends before ${name}`);
            assert.equal(result.exprs.size(), 2, `${name} stands after the side's expression`);
          }
        }
      });

      test(`after ${last.name} of a sensor at the head of the side, an infix operator takes the call's result`, () => {
        const result = parse([sensor, ...last.tiles(), opGreater, literal5]);
        assert.deepEqual(codes(result), []);
        const comparison = result.exprs.get(0);
        if (comparison.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${comparison.kind}`);
        assert.equal(comparison.operator, opGreater);
        assert.equal(asCall(comparison.left).anons.size(), 0, "the bare value slot stays empty");
      });

      test(`after ${last.name} of a sensor at the head of the side, an accessor takes the call's result`, () => {
        const result = parse([sensor, ...last.tiles(), accessorF]);
        assert.deepEqual(codes(result), []);
        const access = result.exprs.get(0);
        if (access.kind !== "fieldAccess") assert.fail(`expected a field access, got ${access.kind}`);
        assert.equal(access.accessor, accessorF);
        assert.equal(asCall(access.object).anons.size(), 0, "the bare value slot stays empty");
      });

      test(`after ${last.name} of a sensor under a prefix operator, an infix operator takes the call's result`, () => {
        const result = parse([opNot, sensor, ...last.tiles(), opGreater, literal5]);
        assert.deepEqual(codes(result), []);
        const comparison = result.exprs.get(0);
        if (comparison.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${comparison.kind}`);
        assert.equal(comparison.operator, opGreater);
        if (comparison.left.kind !== "unaryOp") assert.fail(`expected a unary operation, got ${comparison.left.kind}`);
        assert.equal(asCall(comparison.left.operand).anons.size(), 0, "the bare value slot stays empty");
      });

      test(`after ${last.name} of a sensor under a prefix operator, an accessor takes the call's result`, () => {
        const result = parse([opNegate, sensor, ...last.tiles(), accessorF]);
        assert.deepEqual(codes(result), []);
        const negation = result.exprs.get(0);
        if (negation.kind !== "unaryOp") assert.fail(`expected a unary operation, got ${negation.kind}`);
        const access = negation.operand;
        if (access.kind !== "fieldAccess") assert.fail(`expected a field access, got ${access.kind}`);
        assert.equal(access.accessor, accessorF);
        assert.equal(asCall(access.object).anons.size(), 0, "the bare value slot stays empty");
      });
    }

    test("a prefix operator starts a bare value after the call's tile and after a modifier", () => {
      for (const call of [actuator, sensor]) {
        for (const lead of [[], [modSoft]]) {
          const result = parse([call, ...lead, opNegate, literal5]);
          assert.deepEqual(codes(result), []);
          const bare = asCall(result.exprs.get(0)).anons.get(0);
          assert.equal(bare.at, 1 + lead.length);
          assert.equal(bare.expr.kind, "unaryOp");
        }
      }
    });

    test("a prefix operator after a parameter word starts the word's value, never a bare value", () => {
      for (const call of [actuator, sensor]) {
        const parsed = asCall(parse([call, paramPace, opNegate, literal5]).exprs.get(0));
        assert.equal(parsed.anons.size(), 0, "no bare value follows the word");
        assert.equal(valueOf(parsed.parameters.get(0)).kind, "unaryOp");
      }
    });

    test("a head-only sensor tile begins an operand: it starts a bare value, and directly after a parameter word it is the word's value", () => {
      for (const call of [actuator, sensor]) {
        for (const lead of [[], [modSoft]]) {
          const result = parse([call, ...lead, sensor]);
          assert.deepEqual(codes(result), []);
          const bare = asCall(result.exprs.get(0)).anons.get(0);
          assert.equal(bare.at, 1 + lead.length);
          assert.equal(bare.expr.kind, "sensor", "the sensor tile is the bare value");
        }

        const afterWord = parse([call, paramPace, sensor]);
        assert.deepEqual(codes(afterWord), []);
        assert.equal(afterWord.exprs.size(), 1, "the side has no surplus");
        const parsed = asCall(afterWord.exprs.get(0));
        assert.equal(parsed.anons.size(), 0, "no bare value starts after the word");
        assert.equal(valueOf(parsed.parameters.get(0)).kind, "sensor", "the sensor call is the word's value");
      }
    });

    test("a head-only sensor standing as a bare value takes its own bare value and arithmetic tail", () => {
      const result = parse([sensor, sensor, literal5, opAdd, literal2]);
      assert.deepEqual(codes(result), []);
      const outer = asCall(result.exprs.get(0));
      assert.equal(outer.anons.size(), 1);
      const inner = asCall(outer.anons.get(0).expr);
      assert.deepEqual(inner.span, { from: 1, to: 5 });
      const tail = inner.anons.get(0).expr;
      if (tail.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${tail.kind}`);
      assert.equal(tail.operator, opAdd);
    });

    test("a head-only sensor standing as a bare value claims the argument words its spec accepts", () => {
      const result = parse([actuator, sensor, modSoft, paramReach, literal5]);
      assert.deepEqual(codes(result), []);
      const outer = asCall(result.exprs.get(0));
      const inner = asCall(outer.anons.get(0).expr);
      assert.deepEqual(inner.span, { from: 1, to: 5 });
      assert.equal(inner.modifiers.get(0).at, 2, "the nested sensor takes the modifier");
      assert.equal(inner.parameters.get(0).at, 3, "the nested sensor takes the parameter");
      assert.equal(valueOf(inner.parameters.get(0)).kind, "literal");
      assert.equal(outer.modifiers.size() + outer.parameters.size(), 0, "the enclosing call takes no word");
    });
  });

  describe("an argument value of a sensor call is arithmetic", () => {
    test("add, subtract, multiply, divide and modulo extend a bare value and a parameter's value", () => {
      for (const op of [opAdd, opSubtract, opMultiply, opDivide, opModulo]) {
        const bare = parse([sensor, literal5, op, literal2]);
        assert.deepEqual(codes(bare), [], op.op.id);
        const bareValue = asCall(bare.exprs.get(0)).anons.get(0).expr;
        if (bareValue.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${bareValue.kind}`);
        assert.equal(bareValue.operator, op);

        const named = parse([sensor, paramReach, literal5, op, literal2]);
        assert.deepEqual(codes(named), [], op.op.id);
        const namedValue = valueOf(asCall(named.exprs.get(0)).parameters.get(0));
        if (namedValue.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${namedValue.kind}`);
        assert.equal(namedValue.operator, op);
      }
    });

    test("under a prefix operator a comparison or logical operator after the value takes the result instead", () => {
      for (const op of [opGreater, opEqual, opAnd, opOr]) {
        for (const argument of [[literal5], [paramReach, literal5]]) {
          const result = parse([opNot, sensor, ...argument, op, literal2]);
          assert.deepEqual(codes(result), [], op.op.id);
          const root = result.exprs.get(0);
          if (root.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${root.kind}`);
          assert.equal(root.operator, op);
          if (root.left.kind !== "unaryOp") assert.fail(`expected a unary operation, got ${root.left.kind}`);
          const call = asCall(root.left.operand);
          assert.equal(call.span.to, 2 + argument.length, "the call ends at its one-tile value");
          const value = argument.length === 1 ? call.anons.get(0).expr : valueOf(call.parameters.get(0));
          assert.equal(value.kind, "literal");
        }
      }
    });

    test("as a right operand a comparison after the value compares the call's result, and arithmetic stays in the value", () => {
      const compared = parse([literal5, opAnd, sensor, paramReach, literal2, opEqual, literal3]);
      assert.deepEqual(codes(compared), []);
      const conjunction = compared.exprs.get(0);
      if (conjunction.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${conjunction.kind}`);
      const equality = conjunction.right;
      if (equality.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${equality.kind}`);
      assert.equal(equality.operator, opEqual);
      assert.equal(valueOf(asCall(equality.left).parameters.get(0)).kind, "literal");

      const scaled = parse([literal5, opAnd, sensor, paramReach, literal2, opMultiply, literal3]);
      assert.deepEqual(codes(scaled), []);
      const scaledRoot = scaled.exprs.get(0);
      if (scaledRoot.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${scaledRoot.kind}`);
      assert.equal(valueOf(asCall(scaledRoot.right).parameters.get(0)).kind, "binaryOp");
    });

    test("an assignment operator after the value ends the value", () => {
      const result = parse([opNot, sensor, literal5, opAssign, literal2]);
      const root = result.exprs.get(0);
      const negation = root.kind === "errorExpr" ? root.expr : root;
      if (negation?.kind !== "unaryOp") assert.fail(`expected a unary operation, got ${negation?.kind}`);
      assert.equal(asCall(negation.operand).anons.get(0).expr.kind, "literal");
    });

    test("the operands inside the value keep its mode: under a prefix operator and in a right operand", () => {
      const negated = parse([opNot, sensor, opNegate, literal5, opGreater, literal2]);
      assert.deepEqual(codes(negated), []);
      const negatedRoot = negated.exprs.get(0);
      if (negatedRoot.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${negatedRoot.kind}`);
      assert.equal(negatedRoot.operator, opGreater, "the comparison does not join the negated value");

      const summed = parse([opNot, sensor, literal5, opAdd, literal2, opGreater, literal3]);
      assert.deepEqual(codes(summed), []);
      const summedRoot = summed.exprs.get(0);
      if (summedRoot.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${summedRoot.kind}`);
      assert.equal(summedRoot.operator, opGreater, "the comparison does not join the sum's right operand");
    });

    test("a parenthesized group is one operand and holds an ordinary expression", () => {
      const result = parse([sensor, openParen, literal5, opGreater, literal2, closeParen, opAdd, literal3]);
      assert.deepEqual(codes(result), []);
      const value = asCall(result.exprs.get(0)).anons.get(0).expr;
      if (value.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${value.kind}`);
      assert.equal(value.operator, opAdd);
      if (value.left.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${value.left.kind}`);
      assert.equal(value.left.operator, opGreater);
      assert.equal(value.left.parenGroup, "closed");
    });

    test("a further operand after the value ends it", () => {
      const result = parse([sensor, paramReach, literal5, opNegate, literal2]);
      assert.deepEqual(codes(result), []);
      const call = asCall(result.exprs.get(0));
      assert.equal(valueOf(call.parameters.get(0)).kind, "literal");
      assert.equal(call.anons.get(0).at, 3, "the prefix operator starts the bare value");
    });

    test("at the head of a side a comparison after the value takes the call's result, as under a prefix operator", () => {
      for (const argument of [[literal5], [paramReach, literal5]]) {
        const result = parse([sensor, ...argument, opGreater, literal2]);
        assert.deepEqual(codes(result), []);
        const root = result.exprs.get(0);
        if (root.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${root.kind}`);
        assert.equal(root.operator, opGreater);
        const call = asCall(root.left);
        assert.equal(call.span.to, 1 + argument.length, "the call ends at its one-tile value");
        const value = argument.length === 1 ? call.anons.get(0).expr : valueOf(call.parameters.get(0));
        assert.equal(value.kind, "literal");
      }
    });

    test("under a prefix operator a comparison ends the bare value of a call whose spec is a seq or a choice", () => {
      const seqSensor = new BrainTileSensorDef(
        "argval.seq-sense",
        mkActionDescriptor(
          "sensor",
          register(
            4073,
            "argval.seq-sense",
            bag(optional(seq(param(kReachId), param(CoreParameterId.AnonymousNumber, { anonymous: true }))))
          ),
          CoreTypeIds.Number
        )
      );
      const seqResult = parse([opNot, seqSensor, paramReach, literal5, literal3, opGreater, literal2]);
      assert.deepEqual(codes(seqResult), []);
      const seqRoot = seqResult.exprs.get(0);
      if (seqRoot.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${seqRoot.kind}`);
      assert.equal(seqRoot.operator, opGreater);
      if (seqRoot.left.kind !== "unaryOp") assert.fail(`expected a unary operation, got ${seqRoot.left.kind}`);
      const seqCall = asCall(seqRoot.left.operand);
      assert.equal(seqCall.span.to, 5, "the call ends at its one-tile bare value");
      assert.equal(valueOf(seqCall.parameters.get(0)).kind, "literal");
      assert.equal(seqCall.anons.get(0).expr.kind, "literal");

      // The String option comes first, so a Number value is parsed again for the Number option.
      const choiceSensor = new BrainTileSensorDef(
        "argval.choice-sense",
        mkActionDescriptor(
          "sensor",
          register(
            4074,
            "argval.choice-sense",
            bag(
              optional(
                choice(
                  param(CoreParameterId.AnonymousString, { anonymous: true }),
                  param(CoreParameterId.AnonymousNumber, { anonymous: true })
                )
              )
            )
          ),
          CoreTypeIds.Number
        )
      );
      const literalHi = new BrainTileLiteralDef(CoreTypeIds.String, "hi", {}, services);
      for (const value of [literal5, literalHi]) {
        const result = parse([opNot, choiceSensor, value, opGreater, literal2]);
        assert.deepEqual(codes(result), [], value.tileId);
        const root = result.exprs.get(0);
        if (root.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${root.kind}`);
        assert.equal(root.operator, opGreater, value.tileId);
        if (root.left.kind !== "unaryOp") assert.fail(`expected a unary operation, got ${root.left.kind}`);
        const call = asCall(root.left.operand);
        assert.equal(call.span.to, 3, "the call ends at its one-tile bare value");
        assert.equal(call.anons.get(0).expr.kind, "literal", value.tileId);
      }
    });
  });

  describe("an argument value of an actuator call is an ordinary expression", () => {
    test("a comparison and a logical operator join a bare value and a parameter's value", () => {
      for (const op of [opGreater, opEqual, opAnd, opOr]) {
        const bare = parse([actuator, literal5, op, literal2]);
        assert.deepEqual(codes(bare), [], op.op.id);
        const bareValue = asCall(bare.exprs.get(0)).anons.get(0).expr;
        if (bareValue.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${bareValue.kind}`);
        assert.equal(bareValue.operator, op);

        const named = parse([actuator, paramReach, literal5, op, literal2]);
        assert.deepEqual(codes(named), [], op.op.id);
        const namedValue = valueOf(asCall(named.exprs.get(0)).parameters.get(0));
        if (namedValue.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${namedValue.kind}`);
        assert.equal(namedValue.operator, op);
      }
    });

    test("a comparison after the value of a sensor inside an actuator's value joins the actuator's value", () => {
      const result = parse([actuator, sensor, literal5, opEqual, literal2]);
      assert.deepEqual(codes(result), []);
      const value = asCall(result.exprs.get(0)).anons.get(0).expr;
      if (value.kind !== "binaryOp") assert.fail(`expected a binary operation, got ${value.kind}`);
      assert.equal(value.operator, opEqual);
      assert.equal(
        asCall(value.left).anons.get(0).expr.kind,
        "literal",
        "the sensor's own value ends at the comparison"
      );
    });
  });
});

describe("A conditional needs what the branch its condition picks needs", () => {
  const kModLeft = "cond-needs.left";
  const kModEcho = "cond-needs.echo";
  const kModPlain = "cond-needs.plain";
  const kModTargeted = "cond-needs.targeted";
  const kParamPeriod = "cond-needs.period";
  const kParamVolume = "cond-needs.volume";
  let nextFnId = 4600;
  let modLeft: BrainTileModifierDef;
  let modEcho: BrainTileModifierDef;
  let modPlain: BrainTileModifierDef;
  let modTargeted: BrainTileModifierDef;
  let paramPeriod: BrainTileParameterDef;
  let paramVolume: BrainTileParameterDef;
  /** `bag(optional(left named "l"), conditional("l", period))`: the then branch requires `period`. */
  let thenCall: BrainTileActuatorDef;
  /** `bag(conditional("v", echo, plain), optional(volume named "v"))`: each branch requires its word. */
  let eachCall: BrainTileActuatorDef;

  const mkCall = (spec: BrainActionCallSpec): BrainTileActuatorDef => {
    const fnId = nextFnId++;
    const name = `cond-needs-call-${fnId}`;
    const fn = services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec));
    return new BrainTileActuatorDef(name, mkActionDescriptor("actuator", fn));
  };

  const parse = (tiles: IBrainTileDef[]): ParseResult =>
    parseBrainTiles(
      List.from<IBrainTileDef>(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

  /** The codes of the diagnostics `result` reports. */
  const codes = (result: ParseResult): number[] => result.diags.toArray().map((diag) => diag.code);

  /** The end of the call the side's first expression holds. */
  const callEnd = (result: ParseResult): number => {
    const expr = result.exprs.get(0);
    if (expr.kind !== "actuator") assert.fail(`expected an actuator, got ${expr.kind}`);
    return expr.span.to;
  };

  before(() => {
    modLeft = new BrainTileModifierDef(kModLeft);
    modEcho = new BrainTileModifierDef(kModEcho);
    modPlain = new BrainTileModifierDef(kModPlain);
    modTargeted = new BrainTileModifierDef(kModTargeted);
    paramPeriod = new BrainTileParameterDef(kParamPeriod, CoreTypeIds.Number);
    paramVolume = new BrainTileParameterDef(kParamVolume, CoreTypeIds.Number);
    thenCall = mkCall(
      bag(optional({ ...mod(kModLeft), name: "l" }), conditional("l", param(kParamPeriod, { required: true })))
    );
    eachCall = mkCall(
      bag(conditional("v", mod(kModEcho), mod(kModPlain)), optional({ ...param(kParamVolume), name: "v" }))
    );
  });

  test("the named word alone leaves the then branch's word missing", () => {
    const result = parse([thenCall, modLeft]);
    assert.deepEqual(codes(result), [ParseDiagCode.ActionCallParseFailure]);
    assert.equal(callEnd(result), 2, "the call consumes the named word");
  });

  test("the then branch's word after the named word completes the call", () => {
    assert.deepEqual(codes(parse([thenCall, modLeft, paramPeriod, literal3])), []);
  });

  test("with no named word and no else branch the conditional matches with no tile", () => {
    assert.deepEqual(codes(parse([thenCall])), []);
    const early = parse([thenCall, paramPeriod, literal3]);
    assert.equal(callEnd(early), 1, "the then branch's word is turned away");
    assert.notDeepEqual(codes(early), []);
  });

  test("with no named word the else branch's word is required", () => {
    assert.deepEqual(codes(parse([eachCall])), [ParseDiagCode.ActionCallParseFailure]);
    assert.deepEqual(codes(parse([eachCall, modPlain])), []);
  });

  test("a conditional that matched its else branch keeps it when the named word follows", () => {
    assert.deepEqual(codes(parse([eachCall, modPlain, paramVolume, literal5])), []);
  });

  test("the named word alone leaves the then branch's word missing, and that word completes the call", () => {
    const named = parse([eachCall, paramVolume, literal5]);
    assert.deepEqual(codes(named), [ParseDiagCode.ActionCallParseFailure]);
    assert.equal(callEnd(named), 3, "the call consumes the named word and its value");
    assert.deepEqual(codes(parse([eachCall, paramVolume, literal5, modEcho])), []);
  });

  test("after the named word the else branch's word is turned away", () => {
    const result = parse([eachCall, paramVolume, literal5, modPlain]);
    assert.equal(callEnd(result), 3, "the else branch's word is not consumed");
    assert.notDeepEqual(codes(result), []);
  });

  test("a conditional inside an optional stays optional, the ecosim move shape", () => {
    // `optional(conditional(...))` matches with no tile whatever its branch
    // requires, so the named choice alone completes the call.
    const call = mkCall(
      bag(
        optional(choice(mod(kModLeft), { ...mod(kModTargeted), name: "targeted" })),
        optional(conditional("targeted", param(kParamPeriod, { required: true })))
      )
    );
    assert.deepEqual(codes(parse([call, modTargeted])), []);
    assert.deepEqual(codes(parse([call, modTargeted, paramPeriod, literal3])), []);
    assert.equal(callEnd(parse([call, modLeft, paramPeriod, literal3])), 2, "the word is turned away off the branch");
  });

  test("a name matched inside an optional in a top-level seq opens a later conditional", () => {
    const call = mkCall(seq(optional({ ...mod(kModLeft), name: "l" }), conditional("l", mod(kModEcho))));
    assert.deepEqual(codes(parse([call, modLeft, modEcho])), []);
    assert.deepEqual(codes(parse([call, modLeft])), [ParseDiagCode.ActionCallParseFailure]);
  });

  test("a bag item that is a seq or a repeat with min 0 is satisfied with no tile", () => {
    const seqItem = mkCall(bag(seq(optional(mod(kModEcho)), optional(mod(kModPlain))), mod(kModLeft)));
    assert.deepEqual(codes(parse([seqItem, modLeft])), []);
    const repeatItem = mkCall(bag(repeated(mod(kModEcho), { max: 2 }), mod(kModLeft)));
    assert.deepEqual(codes(parse([repeatItem, modLeft])), []);
  });
});

describe("An argument declared required: false matches with no tile wherever it stands", () => {
  const kModA = "not-required.a";
  const kModB = "not-required.b";
  const kModC = "not-required.c";
  const kParamP = "not-required.p";
  let nextFnId = 4650;
  let modA: BrainTileModifierDef;
  let modB: BrainTileModifierDef;
  let modC: BrainTileModifierDef;
  let paramP: BrainTileParameterDef;

  const mkCall = (spec: BrainActionCallSpec): BrainTileActuatorDef => {
    const fnId = nextFnId++;
    const name = `not-required-call-${fnId}`;
    const fn = services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec));
    return new BrainTileActuatorDef(name, mkActionDescriptor("actuator", fn));
  };

  const parse = (tiles: IBrainTileDef[]): ParseResult =>
    parseBrainTiles(
      List.from<IBrainTileDef>(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

  /** The codes of the diagnostics `result` reports. */
  const codes = (result: ParseResult): number[] => result.diags.toArray().map((diag) => diag.code);

  /** The tile index each argument of the side's call starts at, in tile order. */
  const argumentStarts = (result: ParseResult): number[] => {
    const expr = result.exprs.get(0);
    if (expr.kind !== "actuator") assert.fail(`expected an actuator, got ${expr.kind}`);
    return [...expr.anons.toArray(), ...expr.parameters.toArray(), ...expr.modifiers.toArray()]
      .map((arg) => arg.at)
      .sort((a, b) => a - b);
  };

  /** The three kinds of argument, each declared `required: false`. */
  const notRequired = (): { name: string; spec: () => BrainActionCallSpec; tiles: () => IBrainTileDef[] }[] => [
    { name: "a modifier", spec: () => ({ ...mod(kModA), required: false }), tiles: () => [modA] },
    { name: "a parameter", spec: () => param(kParamP, { required: false }), tiles: () => [paramP, literal5] },
    {
      name: "an anonymous value",
      spec: () => param("anon.number", { anonymous: true, required: false }),
      tiles: () => [literal5],
    },
  ];

  before(() => {
    modA = new BrainTileModifierDef(kModA);
    modB = new BrainTileModifierDef(kModB);
    modC = new BrainTileModifierDef(kModC);
    paramP = new BrainTileParameterDef(kParamP, CoreTypeIds.Number);
  });

  test("in a seq, before a required word", () => {
    for (const arg of notRequired()) {
      const call = mkCall(seq(arg.spec(), mod(kModB)));
      const without = parse([call, modB]);
      assert.deepEqual(codes(without), [], arg.name);
      assert.deepEqual(argumentStarts(without), [1], arg.name);
      const placed = [call, ...arg.tiles(), modB];
      assert.deepEqual(codes(parse(placed)), [], arg.name);
      assert.deepEqual(argumentStarts(parse(placed)), [1, placed.length - 1], arg.name);
    }
  });

  test("in a bag, beside a required word", () => {
    for (const arg of notRequired()) {
      const call = mkCall(bag(arg.spec(), mod(kModB)));
      assert.deepEqual(codes(parse([call, modB])), [], arg.name);
      assert.deepEqual(codes(parse([call, modB, ...arg.tiles()])), [], arg.name);
      assert.deepEqual(codes(parse([call, ...arg.tiles()])), [ParseDiagCode.ActionCallParseFailure], arg.name);
    }
  });

  test("as a choice option, before a required word", () => {
    for (const arg of notRequired()) {
      const call = mkCall(seq(choice(arg.spec(), mod(kModC)), mod(kModB)));
      assert.deepEqual(codes(parse([call, modB])), [], arg.name);
      assert.deepEqual(codes(parse([call, ...arg.tiles(), modB])), [], arg.name);
      assert.deepEqual(codes(parse([call, modC, modB])), [], arg.name);
    }
  });

  test("in a repeat's item, before a required word", () => {
    for (const arg of notRequired()) {
      const call = mkCall(repeated(seq(arg.spec(), mod(kModB)), { max: 2 }));
      assert.deepEqual(codes(parse([call, modB, modB])), [], arg.name);
      assert.deepEqual(codes(parse([call, modB, ...arg.tiles(), modB])), [], arg.name);
      assert.deepEqual(argumentStarts(parse([call, modB, modB])), [1, 2], arg.name);
    }
  });

  test("as the whole call spec", () => {
    for (const arg of notRequired()) {
      const call = mkCall(arg.spec());
      assert.deepEqual(codes(parse([call])), [], arg.name);
      assert.deepEqual(codes(parse([call, ...arg.tiles()])), [], arg.name);
    }
  });
});

describe("An assignment is not an argument value", () => {
  const kParamReach = "assign-arg.reach";
  const kParamPeriod = "assign-arg.period";
  let paramReach: BrainTileParameterDef;
  let paramPeriod: BrainTileParameterDef;
  /** Actuator taking an optional bare Number and an optional `reach`. */
  let actuator: BrainTileActuatorDef;
  /** Head-only sensor taking an optional bare Number. */
  let sensor: BrainTileSensorDef;
  /** Inline Number sensor taking an optional `period`. */
  let wave: BrainTileSensorDef;
  let numVar: BrainTileVariableDef;

  function register(fnId: number, name: string, callSpec: BrainActionCallSpec) {
    return services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(callSpec));
  }

  /** The rule with `whenTiles` and `doTiles` parsed and type-checked against the catalog. */
  function check(whenTiles: IBrainTileDef[], doTiles: IBrainTileDef[]) {
    return parseRule(
      List.from(whenTiles),
      List.from(doTiles),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
  }

  /** The parse diagnostics of one side as `code@from-to`, and the codes of the rule's type diagnostics. */
  function report(result: ReturnType<typeof check>, side: "when" | "do") {
    const parsed = side === "when" ? result.whenParseResult : result.doParseResult;
    return {
      parse: parsed.diags.toArray().map((d) => `${d.code}@${d.span.from}-${d.span.to}`),
      type: result.typeInfo.diags.toArray().map((d) => d.code),
    };
  }

  const only = (at: number) => ({ parse: [`${ParseDiagCode.AssignmentInArgumentValue}@${at}-${at + 1}`], type: [] });
  const clean = { parse: [], type: [] };

  before(() => {
    paramReach = new BrainTileParameterDef(kParamReach, CoreTypeIds.Number);
    paramPeriod = new BrainTileParameterDef(kParamPeriod, CoreTypeIds.Number);
    services.edit.tiles.registerTileDef(paramReach);
    services.edit.tiles.registerTileDef(paramPeriod);
    const bareNumber = () => optional(param("anon.number", { anonymous: true }));
    actuator = new BrainTileActuatorDef(
      "assign-arg-act",
      mkActionDescriptor("actuator", register(4700, "assign-arg-act", bag(bareNumber(), optional(param(kParamReach)))))
    );
    sensor = new BrainTileSensorDef(
      "assign-arg-sensor",
      mkActionDescriptor("sensor", register(4701, "assign-arg-sensor", bag(bareNumber())), CoreTypeIds.Boolean),
      { headOnly: true }
    );
    wave = new BrainTileSensorDef(
      "assign-arg-wave",
      mkActionDescriptor(
        "sensor",
        register(4702, "assign-arg-wave", bag(optional(param(kParamPeriod)))),
        CoreTypeIds.Number
      )
    );
    numVar = new BrainTileVariableDef(
      mkVariableTileId("assign-arg-num"),
      "assign_num",
      CoreTypeIds.Number,
      "assign-arg-num"
    );
  });

  test("in an actuator's bare value the operator tile carries the one diagnostic", () => {
    const result = check([], [actuator, numVar, opAssign, literal5]);
    assert.deepEqual(report(result, "do"), only(2));
    const expr = result.doParseResult.exprs.get(0);
    if (expr.kind !== "actuator") assert.fail(`expected an actuator, got ${expr.kind}`);
    assert.equal(expr.anons.get(0).expr.kind, "assignment", "the assignment stays the bare value");
  });

  test("in a parameter's value the operator tile carries the one diagnostic", () => {
    assert.deepEqual(report(check([], [actuator, paramReach, numVar, opAssign, literal5]), "do"), only(3));
  });

  test("inside a group in a value the operator tile carries the one diagnostic", () => {
    assert.deepEqual(report(check([], [actuator, openParen, numVar, opAssign, literal5, closeParen]), "do"), only(3));
    assert.deepEqual(
      report(check([], [actuator, literal2, opAdd, openParen, numVar, opAssign, literal5, closeParen]), "do"),
      only(5)
    );
  });

  test("inside a group in a nested call's value the operator tile carries the one diagnostic", () => {
    assert.deepEqual(
      report(check([], [actuator, wave, paramPeriod, openParen, numVar, opAssign, literal5, closeParen]), "do"),
      only(5)
    );
  });

  test("inside a group in a sensor's argument the operator tile carries the one diagnostic", () => {
    assert.deepEqual(report(check([sensor, openParen, numVar, opAssign, literal5, closeParen], []), "when"), only(3));
  });

  test("an invalid target inside an argument value: one error node of the operator's code over the assignment, holding target and value", () => {
    // The nested call ends at the assignment operator, which its arithmetic
    // value does not take; the assignment then extends the actuator's bare
    // value with the call as its target, which takes no assignment. The one
    // problem is that an assignment stands in an argument value, whatever its
    // target; the target's own problem is not reported beside it. The node
    // spans the assignment, as an error node spans the tiles it holds.
    const parsed = check([], [actuator, wave, paramPeriod, numVar, opAssign, literal5]).doParseResult;
    assert.deepEqual(
      parsed.diags.toArray().map((d) => `${d.code}@${d.span.from}-${d.span.to}`),
      [`${ParseDiagCode.AssignmentInArgumentValue}@1-6`]
    );
    const call = parsed.exprs.get(0);
    if (call.kind !== "actuator") assert.fail(`expected an actuator, got ${call.kind}`);
    const value = call.anons.get(0).expr;
    if (value.kind !== "errorExpr") assert.fail(`expected an error node, got ${value.kind}`);
    assert.equal(value.code, ParseDiagCode.AssignmentInArgumentValue);
    assert.equal(value.expr?.kind, "sensor", "the node holds the target");
    assert.equal(value.trailing?.kind, "literal", "and the value");
  });

  test("outside every argument value an assignment parses as it does anywhere", () => {
    assert.deepEqual(report(check([], [numVar, opAssign, literal5]), "do"), clean);
    assert.deepEqual(report(check([], [openParen, numVar, opAssign, literal5, closeParen]), "do"), clean);
    assert.deepEqual(report(check([], [numVar, opAssign, wave, paramPeriod, literal5]), "do"), clean);
    // A sensor's arithmetic value ends at the operator, which then stands
    // after the call and is no part of its argument value.
    const after = report(check([sensor, numVar, opAssign, literal5], []), "when");
    assert.ok(!after.parse.some((entry) => entry.startsWith(`${ParseDiagCode.AssignmentInArgumentValue}@`)));
  });

  test("the diagnostic is a warning, as the other assignment diagnostics are, so the rule builds", () => {
    assert.equal(diagnosticSeverity(ParseDiagCode.AssignmentInArgumentValue), "warning");
  });
});

describe("A bare value in a choice goes to an anonymous argument of its type", () => {
  const kModX = "typed-choice.x";
  let nextFnId = 4750;
  let modX: BrainTileModifierDef;
  let literalString: BrainTileLiteralDef;
  let literalTrue: BrainTileLiteralDef;

  const anonNumber = () => param(CoreParameterId.AnonymousNumber, { anonymous: true });
  const anonString = () => param(CoreParameterId.AnonymousString, { anonymous: true });

  const mkCall = (spec: BrainActionCallSpec): BrainTileActuatorDef => {
    const fnId = nextFnId++;
    const name = `typed-choice-call-${fnId}`;
    const fn = services.runtime.functions.register(fnId, name, false, { exec: () => VOID_VALUE }, mkCallDef(spec));
    return new BrainTileActuatorDef(name, mkActionDescriptor("actuator", fn));
  };

  const parse = (tiles: IBrainTileDef[]): ParseResult =>
    parseBrainTiles(
      List.from<IBrainTileDef>(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

  /** The codes of the diagnostics `result` reports. */
  const codes = (result: ParseResult): number[] => result.diags.toArray().map((diag) => diag.code);

  /** The slot of `call` that `arg`, by identity, occupies. */
  const slotOf = (call: BrainTileActuatorDef, arg: BrainActionCallSpec): number => {
    const slot = call.action.callDef.argSlots.toArray().find((s) => "argSpec" in s && s.argSpec === arg);
    if (slot === undefined) assert.fail("the argument has no slot");
    return slot.slotId;
  };

  /** The slot each bare value of the side's call fills, in tile order. */
  const anonSlots = (result: ParseResult): number[] => {
    const expr = result.exprs.get(0);
    if (expr.kind !== "actuator") assert.fail(`expected an actuator, got ${expr.kind}`);
    return [...expr.anons.toArray()].sort((a, b) => a.at - b.at).map((anon) => anon.slotId);
  };

  before(() => {
    modX = new BrainTileModifierDef(kModX);
    literalString = new BrainTileLiteralDef(CoreTypeIds.String, "s", {}, services);
    literalTrue = new BrainTileLiteralDef(CoreTypeIds.Boolean, true, {}, services);
  });

  test("a number does not fill a string argument when an option's number argument takes it", () => {
    // The second option's arguments take a number. The one not required takes
    // the value and the required one is left without, so the option does not
    // match; the value never goes to the first option's string argument.
    const string = anonString();
    const call = mkCall(
      choice(string, seq(param(CoreParameterId.AnonymousNumber, { anonymous: true, required: false }), anonNumber()))
    );
    const result = parse([call, literal5]);
    assert.ok(codes(result).includes(ParseDiagCode.ActionCallParseFailure));
    assert.ok(!anonSlots(result).includes(slotOf(call, string)));
    const placed = parse([call, literalString]);
    assert.deepEqual(codes(placed), []);
    assert.deepEqual(anonSlots(placed), [slotOf(call, string)]);
  });

  test("a value goes to the option of its type, and to the first option when none takes its type", () => {
    const number = anonNumber();
    const string = anonString();
    const call = mkCall(choice(number, string));
    for (const [value, slot] of [
      [literal5, slotOf(call, number)],
      [literalString, slotOf(call, string)],
      [literalTrue, slotOf(call, number)],
    ] as const) {
      const result = parse([call, value]);
      assert.deepEqual(codes(result), [], value.tileId);
      assert.deepEqual(anonSlots(result), [slot], value.tileId);
    }
  });

  test("a typed choice in a bag picks by type beside the bag's other items", () => {
    const number = anonNumber();
    const string = anonString();
    const call = mkCall(bag(optional(choice(number, string)), optional(mod(kModX))));
    assert.deepEqual(anonSlots(parse([call, modX, literalString])), [slotOf(call, string)]);
    assert.deepEqual(anonSlots(parse([call, literalString, modX])), [slotOf(call, string)]);
    assert.deepEqual(anonSlots(parse([call, literalTrue, modX])), [slotOf(call, number)]);
    assert.deepEqual(codes(parse([call, literalString, modX])), []);
  });

  test("a typed choice in a repeat picks by type at every repetition", () => {
    const number = anonNumber();
    const string = anonString();
    const call = mkCall(repeated(choice(number, string), { max: 3 }));
    const result = parse([call, literal5, literalString, literalTrue]);
    assert.deepEqual(codes(result), []);
    assert.deepEqual(anonSlots(result), [slotOf(call, number), slotOf(call, string), slotOf(call, number)]);
  });

  describe("an anonymous argument of the `any` type accepts every type", () => {
    // `anon.any` names the core `any` type, so among a choice's options it
    // accepts a value of every type, as an argument whose tile id names no
    // type does: a value goes to the first anonymous argument, in declaration
    // order, that accepts its type ("Typed Bare Values").
    const anonAny = () => param("anon.any", { anonymous: true });
    let spot: BrainTileVariableDef;

    before(() => {
      const spotTypeId = mkTypeId(NativeType.Struct, "TypedChoiceSpot");
      spot = new BrainTileVariableDef(mkVariableTileId("typed-choice.spot"), "spot", spotTypeId, "typed-choice-spot");
    });

    /** The slot the one bare value of each of a number, a string and a struct fills on `call`. */
    const slotsByValue = (call: BrainTileActuatorDef): number[] =>
      [literal5, literalString, spot].map((value) => {
        const result = parse([call, value]);
        assert.deepEqual(codes(result), [], value.tileId);
        return anonSlots(result)[0];
      });

    test("after a number option, it takes every value but a number", () => {
      const number = anonNumber();
      const any = anonAny();
      const call = mkCall(choice(number, any));
      assert.deepEqual(slotsByValue(call), [slotOf(call, number), slotOf(call, any), slotOf(call, any)]);
    });

    test("before a number option, it takes every value, a number included", () => {
      const any = anonAny();
      const number = anonNumber();
      const call = mkCall(choice(any, number));
      assert.deepEqual(slotsByValue(call), [slotOf(call, any), slotOf(call, any), slotOf(call, any)]);
    });

    test("beside a number argument in the bag of a one-option choice, the earlier of the two takes what it accepts", () => {
      const any = anonAny();
      const number = anonNumber();
      const anyFirst = mkCall(bag(optional(choice(bag(optional(any), optional(number))))));
      assert.deepEqual(slotsByValue(anyFirst), [slotOf(anyFirst, any), slotOf(anyFirst, any), slotOf(anyFirst, any)]);
      const numberAfter = anonNumber();
      const anyAfter = anonAny();
      const numberFirst = mkCall(bag(optional(choice(bag(optional(numberAfter), optional(anyAfter))))));
      assert.deepEqual(slotsByValue(numberFirst), [
        slotOf(numberFirst, numberAfter),
        slotOf(numberFirst, anyAfter),
        slotOf(numberFirst, anyAfter),
      ]);
    });

    test("outside every choice, a repeat of it takes values of every type in turn", () => {
      const any = anonAny();
      const call = mkCall(repeated(any, { min: 0 }));
      const result = parse([call, literal5, literalString, spot]);
      assert.deepEqual(codes(result), []);
      assert.deepEqual(anonSlots(result), [slotOf(call, any), slotOf(call, any), slotOf(call, any)]);
    });
  });
});
