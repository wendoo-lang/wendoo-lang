/**
 * The typing rule of a value expression (`valueTypeOf`,
 * `@wendoo/core/brain/compiler`) and the parser's use of it.
 *
 * "The type of each value form" parses a value standing alone on a side and
 * checks the type the rule gives it, and that type inference records the same
 * type for the same node: the parser and type checking read one rule. The
 * forms are those of "Typed Bare Values" in `docs/devs/call-spec-matching.md`:
 * a literal, a variable, an output tile, a sensor call, an operator
 * expression (an overload of the operand types as they are; else, for `and`
 * and `or`, the boolean overload with each operand that is not a boolean
 * converted to a boolean on its own, and for every other operator one reached
 * through a conversion of the right operand, else of the left), a prefix
 * operator, a field access, an assignment and a group; a value the parser
 * reports as no expression has no type, and so have an operator expression no
 * overload takes and an assignment whose value neither is nor converts to its
 * target's type: each has the failed type, which inference marks with
 * `TypeInfo.failed` and this suite reads as the unknown type. An `and` or `or`
 * has its overload's boolean: the lowering converts each operand as type
 * inference says and evaluates to the converted operand that decides it. An
 * assignment to a field has the type it stores, the value it evaluates to
 * where that value is read.
 *
 * "The parser places a value by its type" checks that a computed value is
 * matched by its type among the options of a choice: in the usage corpus's
 * one-option choice around a bag of a number and a `Seat`, a value of either
 * type takes the argument of its type in either order, and a second value of
 * a type an argument already holds is turned away.
 *
 * "Whether some right operand makes an infix operator resolve over a left
 * operand" checks `resolvesOverLeftOperand` against `resolveBinaryOperator`'s
 * ways of resolving: an overload of the left type, a conversion of the left
 * operand, `and` and `or` converting to a boolean, and an overload taking nil
 * on the right.
 *
 * "The checked type of an operand or argument value (`checkedTypeOf`)" checks
 * the type `valueTypeOf` gives, and for a primary that declares the unknown
 * type, in either spelling, that type as type inference records it; an
 * expression of the failed type has none.
 *
 * Side notation, as in `call-spec-usage-corpus.spec.ts`: `1`, `"s"` and
 * `yes` are the corpus literals of number, string and boolean; `nil` is core's
 * nil literal; `#T` is the corpus literal of type `T` and `$T` its variable;
 * `@key` is the corpus sensor `corpus.<key>` and `!key` the corpus actuator;
 * `^gap` is the output tile `gap` of `scan`; `.T.field` is the accessor of
 * `field` on struct `T`; `+`, `<`, `not`, `neg` (negation), `=` (assignment),
 * `and`, `or`, `(` and `)` are core's operators and parentheses.

 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainActionTileDef,
  type IBrainTileDef,
  type ITileCatalog,
  mkAccessorTileId,
  mkControlFlowTileId,
  mkOperatorTileId,
  TilePlacement,
} from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  checkedTypeOf,
  ParseDiagCode,
  parseRule,
  resolvesOverLeftOperand,
  valueTypeOf,
} from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus, __test__grammar as grammar } from "@wendoo/core/brain/compiler/__test__";
import {
  BrainTileLiteralDef,
  type BrainTileOperatorDef,
  BrainTileOutputDef,
  BrainTileSensorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreTypeIds,
  CoreTypeNames,
  isDeclaredArgSlot,
  mkActionDescriptor,
  mkCallDef,
  mkOutputTileId,
  NIL_VALUE,
  TRUE_VALUE,
  type TypeId,
} from "@wendoo/core/runtime";

describe("the typing rule of a value expression", () => {
  let services: BrainServices;
  let catalog: ITileCatalog;

  before(() => {
    services = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
    catalog = services.edit.tiles;
  });

  /** The tile of one side token (see the file header). */
  function tileOf(token: string): IBrainTileDef {
    const found = ((): IBrainTileDef | undefined => {
      if (token === "1") return corpus.valueTile(catalog, "number", "literal");
      if (token === '"s"') return corpus.valueTile(catalog, "string", "literal");
      if (token === "yes") return corpus.valueTile(catalog, "boolean", "literal");
      if (token === "nil") {
        return catalog
          .getAll()
          .toArray()
          .find((t) => t.kind === "literal" && (t as BrainTileLiteralDef).valueType === CoreTypeIds.Nil);
      }
      if (token.startsWith("#")) return corpus.valueTile(catalog, token.slice(1), "literal");
      if (token.startsWith("$")) return corpus.valueTile(catalog, token.slice(1), "variable");
      if (token.startsWith("@")) return catalog.get(`tile.sensor->${corpus.prefix}${token.slice(1)}`);
      if (token.startsWith("!")) return catalog.get(`tile.actuator->${corpus.prefix}${token.slice(1)}`);
      if (token === "^gap") return catalog.get(mkOutputTileId(corpus.typeIdOf("Offset"), "gap"));
      if (token.startsWith(".")) {
        const [, type, field] = token.split(".");
        return catalog.get(mkAccessorTileId(corpus.typeIdOf(type), field));
      }
      const operators: Record<string, string> = {
        "+": CoreOpId.Add,
        "<": CoreOpId.LessThan,
        not: CoreOpId.Not,
        neg: CoreOpId.Negate,
        "=": CoreOpId.Assign,
        and: CoreOpId.And,
        or: CoreOpId.Or,
      };
      if (operators[token]) return catalog.get(mkOperatorTileId(operators[token]));
      if (token === "(") return catalog.get(mkControlFlowTileId(CoreControlFlowId.OpenParen));
      if (token === ")") return catalog.get(mkControlFlowTileId(CoreControlFlowId.CloseParen));
      return undefined;
    })();
    if (!found) throw new Error(`no tile for the side token ${token}`);
    return found;
  }

  /**
   * Compiles `side` (tokens separated by spaces) as the WHEN side of a rule
   * with an empty DO side, and returns the side's first expression with the
   * type inference records for it: the unknown type when inference gives it
   * the failed type.
   */
  function compile(side: string) {
    const result = parseRule(
      List.from(side.split(" ").map(tileOf)),
      List.empty<IBrainTileDef>(),
      List.from([catalog]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const expr = result.whenParseResult.exprs.get(0);
    const typeInfo = result.typeInfo.typeEnv.get(expr.nodeId);
    return { expr, inferred: typeInfo?.failed ? CoreTypeNames.Unknown : typeInfo?.inferred };
  }

  describe("the type of each value form", () => {
    /** One value standing alone on a side, and the type the rule gives it (undefined for no type). */
    const FORMS: readonly { side: string; type: string | undefined; why: string }[] = [
      { side: "1", type: "number", why: "a literal has its own type" },
      { side: "$Spot", type: "Spot", why: "a variable has its own type" },
      { side: "^gap", type: "Offset", why: "an output tile has its own type" },
      { side: "@self", type: "Piece", why: "a sensor call has its output type" },
      {
        side: "1 + 1",
        type: "number",
        why: "an operator expression has the result type of the overload of its operands",
      },
      {
        side: '1 + "s"',
        type: "number",
        why: "with no overload of a number and a string, the right operand converts to the left's type",
      },
      {
        side: '"s" + 1',
        type: "string",
        why: "the right operand converts to the left's type in this order too",
      },
      {
        side: "yes + 1",
        type: "number",
        why: "with no overload of two booleans, the left operand converts to the right's type",
      },
      {
        side: "$Spot + 1",
        type: undefined,
        why: "no overload takes the operands and no conversion reaches one that does",
      },
      { side: "yes and yes", type: "boolean", why: "an `and` has the result type of its overload" },
      { side: "1 or yes", type: "boolean", why: "`or` converts the number to its boolean for its overload" },
      { side: '"s" and yes', type: "boolean", why: "`and` converts the string to its boolean for its overload" },
      { side: "yes and ( 1 or yes )", type: "boolean", why: "an operand that is itself an `or` is a boolean" },
      { side: "1 and 1", type: "boolean", why: "`and` converts each number to its boolean for its overload" },
      { side: '"s" or 1', type: "boolean", why: "`or` converts each operand that is not a boolean on its own" },
      {
        side: "$Spot and yes",
        type: undefined,
        why: "a struct with no conversion to a boolean leaves `and` unresolved",
      },
      { side: "neg 1", type: "number", why: "a prefix operator has the result type of its overload" },
      {
        side: "not 1",
        type: "boolean",
        why: "with no overload of a number, the operand converts to the first of number, boolean and string the operator takes",
      },
      {
        side: "#Spot .Spot.x",
        type: "number",
        why: "an accessor reads the field's type from the object's struct type",
      },
      { side: "@self .Piece.at .Offset.dx", type: "number", why: "a chain of accessors reads field after field" },
      {
        side: "#Spot .Seat.tag",
        type: "string",
        why: "an accessor on an object of another type has its own field type",
      },
      { side: "$Spot = #Spot", type: "Spot", why: "an assignment has the type it stores" },
      {
        side: "$number = yes",
        type: "number",
        why: "a value a conversion turns into the target's type stores that type",
      },
      {
        side: "$Spot = 1",
        type: undefined,
        why: "a value that neither is nor converts to the target's type gives the assignment the failed type",
      },
      { side: "$Spot = nil", type: "Spot", why: "the nil literal stores the target's type" },
      { side: "$Spot .Spot.x = 1", type: "number", why: "an assignment to a field has the type it stores" },
      {
        side: '$Spot .Spot.x = "s"',
        type: "number",
        why: "a value a conversion turns into the field's type stores that type",
      },
      { side: "( 1 + 1 )", type: "number", why: "a group has its expression's type" },
      { side: "( ( #Spot .Spot.x ) )", type: "number", why: "a nested group has its expression's type" },
      { side: "( )", type: undefined, why: "a group that holds no expression has no type" },
    ];

    for (const form of FORMS) {
      test(`${form.side}: ${form.why}`, () => {
        const { expr, inferred } = compile(form.side);
        const atParse = valueTypeOf(expr, services.shared.conversions, services.runtime.types);
        const expected = form.type === undefined ? undefined : corpus.typeIdOf(form.type);
        assert.equal(atParse, expected, "the type the rule gives the value");
        assert.equal(atParse ?? CoreTypeNames.Unknown, inferred, "type inference records the same type");
      });
    }
  });

  describe("the parser places a value by its type", () => {
    /** The argument each bare value of `!score` fills, by its first tile, and the side's parse diagnostics. */
    function scoreFills(side: string): { fills: string[]; diags: string[] } {
      const harness = grammar.createHarness(services);
      const score = tileOf("!score") as IBrainActionTileDef;
      const outcome = harness.parseSide([score, ...side.split(" ").map(tileOf)], 1);
      const name = (slotId: number): string => {
        const slot = score.action.callDef.argSlots.get(slotId);
        return isDeclaredArgSlot(slot) ? slot.argSpec.tileId.slice(slot.argSpec.tileId.indexOf("->") + 2) : "";
      };
      const call = outcome.calls.get(-1);
      assert.ok(call, "the call is in the parse result");
      return {
        fills: [...call.fills].sort((a, b) => a[0] - b[0]).map(([at, slot]) => `${at}:${name(slot)}`),
        diags: outcome.diags.map((d) => `${ParseDiagCode[d.code]}@${d.from}`),
      };
    }

    test("a computed value takes the argument of its type inside a one-option choice around a bag, in either order", () => {
      assert.deepEqual(scoreFills("1 + 1 $Seat"), { fills: ["0:anon.number", "3:anon.Seat"], diags: [] });
      assert.deepEqual(scoreFills("$Seat 1 + 1"), { fills: ["0:anon.Seat", "1:anon.number"], diags: [] });
      assert.deepEqual(scoreFills("@self .Piece.owner ( 1 + 1 )"), {
        fills: ["0:anon.Seat", "2:anon.number"],
        diags: [],
      });
    });

    test("a second value of a type an argument already holds is turned away", () => {
      // The number argument holds the first value; the Seat argument does not
      // take a number, since an argument of the choice takes its type.
      assert.deepEqual(scoreFills("1 + 1 1 + 1"), {
        fills: ["0:anon.number"],
        diags: ["UnexpectedExpressionAfterExpression@3"],
      });
      assert.deepEqual(scoreFills("@self .Piece.owner $Seat"), {
        fills: ["0:anon.Seat"],
        diags: ["UnexpectedExpressionAfterExpression@2"],
      });
    });
  });
});

describe("whether some right operand makes an infix operator resolve over a left operand", () => {
  // `resolvesOverLeftOperand` asks whether `resolveBinaryOperator` resolves the operator over the left operand's
  // type with some right operand. `Spot` is a struct with no conversion and no overload, `Meter` a struct
  // converting to a number, and `Pair` a struct whose only equal-to overload takes nil on the right.
  let services: BrainServices;
  const types = {} as Record<"spot" | "meter" | "pair", TypeId>;

  before(() => {
    services = createWendooEnvironment({ modules: [coreModule()] }).brainServices;
    const registry = services.runtime.types;
    types.spot = registry.addStructType("ResolvesSpot", { atomId: 1201, fields: List.empty() });
    types.meter = registry.addStructType("ResolvesMeter", { atomId: 1202, fields: List.empty() });
    types.pair = registry.addStructType("ResolvesPair", { atomId: 1203, fields: List.empty() });
    services.shared.conversions.register({
      id: 4976,
      fromType: types.meter,
      toType: CoreTypeIds.Number,
      cost: 1,
      fn: { exec: () => NIL_VALUE },
    });
    services.edit.operatorOverloads.binary(
      CoreOpId.EqualTo,
      types.pair,
      CoreTypeIds.Nil,
      CoreTypeIds.Boolean,
      4977,
      { exec: () => TRUE_VALUE },
      false
    );
  });

  const ROWS: readonly { op: string; left: () => TypeId; resolves: boolean; why: string }[] = [
    { op: CoreOpId.Add, left: () => CoreTypeIds.Number, resolves: true, why: "an overload takes a number on the left" },
    {
      op: CoreOpId.Add,
      left: () => CoreTypeIds.Boolean,
      resolves: true,
      why: "a boolean converts to a type an overload takes on both sides",
    },
    { op: CoreOpId.Add, left: () => types.meter, resolves: true, why: "the meter converts to a number" },
    {
      op: CoreOpId.Add,
      left: () => types.spot,
      resolves: false,
      why: "no overload takes a spot, and a spot has no conversion",
    },
    { op: CoreOpId.And, left: () => CoreTypeIds.Number, resolves: true, why: "`and` converts a number to a boolean" },
    { op: CoreOpId.Or, left: () => CoreTypeIds.String, resolves: true, why: "`or` converts a string to a boolean" },
    { op: CoreOpId.And, left: () => types.spot, resolves: false, why: "a spot has no conversion to a boolean" },
    { op: CoreOpId.Or, left: () => types.spot, resolves: false, why: "a spot has no conversion to a boolean" },
    { op: CoreOpId.EqualTo, left: () => types.pair, resolves: true, why: "an overload takes nil on the right" },
    { op: CoreOpId.EqualTo, left: () => types.spot, resolves: false, why: "no overload takes a spot" },
  ];

  for (const row of ROWS) {
    test(`${row.op}: ${row.why}`, () => {
      const op = (services.edit.tiles.get(mkOperatorTileId(row.op)) as BrainTileOperatorDef).op;
      assert.equal(resolvesOverLeftOperand(op, row.left(), services.shared.conversions), row.resolves);
    });
  }
});

describe("the checked type of an operand or argument value (`checkedTypeOf`)", () => {
  // `$unkId` and `$unkName` are variables declaring the unknown type by its type id and its type name, `unk
  // reading` an inline sensor whose output type is the unknown type, and `^unk` an output tile of the unknown
  // type. Type inference gives each its declared type, which operators and slots judge like any other;
  // `valueTypeOf` gives none of them a type.
  let services: BrainServices;
  const t = {} as Record<"seven" | "num" | "unkId" | "unkName" | "unkReading" | "unkOutput", IBrainTileDef>;

  before(() => {
    services = __test__createBrainServices();
    const inline = (fnId: number, name: string, outType: TypeId) =>
      new BrainTileSensorDef(
        name,
        mkActionDescriptor(
          "sensor",
          services.runtime.functions.register(fnId, name, false, { exec: () => NIL_VALUE }, mkCallDef(bag())),
          outType
        ),
        { placement: TilePlacement.EitherSide | TilePlacement.Inline }
      );
    t.seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, services);
    t.num = new BrainTileVariableDef("checked.num", "num", CoreTypeIds.Number, "checked-num");
    t.unkId = new BrainTileVariableDef("checked.unkId", "unk id", CoreTypeIds.Unknown, "checked-unk-id");
    t.unkName = new BrainTileVariableDef("checked.unkName", "unk name", CoreTypeNames.Unknown, "checked-unk-name");
    t.unkReading = inline(4978, "checked-unk-reading", CoreTypeIds.Unknown);
    t.unkOutput = new BrainTileOutputDef(CoreTypeIds.Unknown, "unk");
    for (const tile of Object.values(t)) services.edit.tiles.registerTileDef(tile);
  });

  /** The first expression of `tiles` as the WHEN side of a rule with an empty DO side, and its type inference record. */
  function compile(tiles: IBrainTileDef[]) {
    const result = parseRule(
      List.from(tiles),
      List.empty<IBrainTileDef>(),
      List.from<ITileCatalog>([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const expr = result.whenParseResult.exprs.get(0);
    return { expr, typeInfo: result.typeInfo.typeEnv.get(expr.nodeId) };
  }

  test("a value with a type is judged by the type `valueTypeOf` gives it", () => {
    const plus = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
    for (const [where, tiles] of [
      ["7", [t.seven]],
      ["$num", [t.num]],
      ["7 plus $num", [t.seven, plus, t.num]],
    ] as const) {
      const { expr } = compile([...tiles]);
      const checked = checkedTypeOf(expr, services.shared.conversions, services.runtime.types);
      assert.equal(checked, CoreTypeIds.Number, where);
      assert.equal(checked, valueTypeOf(expr, services.shared.conversions, services.runtime.types), where);
    }
  });

  test("a primary that declares the unknown type is judged by it, in the spelling type inference records", () => {
    for (const [where, tile, declared] of [
      ["$unkId", t.unkId, CoreTypeIds.Unknown],
      ["$unkName", t.unkName, CoreTypeNames.Unknown],
      ["unk reading", t.unkReading, CoreTypeIds.Unknown],
      ["^unk", t.unkOutput, CoreTypeIds.Unknown],
    ] as const) {
      const { expr, typeInfo } = compile([tile]);
      assert.equal(checkedTypeOf(expr, services.shared.conversions, services.runtime.types), declared, where);
      assert.equal(typeInfo?.inferred, declared, `${where}: type inference records it`);
      assert.equal(valueTypeOf(expr, services.shared.conversions, services.runtime.types), undefined, where);
    }
  });

  test("an expression of the failed type has no type to judge", () => {
    const plus = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
    const open = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
    const close = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
    for (const [where, tiles] of [
      ["$unkId plus 7, an operator no overload takes", [t.unkId, plus, t.seven]],
      ["( ), a group that holds no expression", [open, close]],
    ] as const) {
      const { expr, typeInfo } = compile([...tiles]);
      assert.equal(checkedTypeOf(expr, services.shared.conversions, services.runtime.types), undefined, where);
      assert.equal(typeInfo?.failed, true, `${where}: type inference gives it the failed type`);
    }
  });
});
