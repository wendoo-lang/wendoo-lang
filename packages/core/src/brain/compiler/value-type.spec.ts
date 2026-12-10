/**
 * The typing rule of a value expression (`valueTypeOf`,
 * `@wendoo/core/brain/compiler`) and the parser's use of it.
 *
 * "The type of each value form" parses a value standing alone on a side and
 * checks the type the rule gives it, and that type inference records the same
 * type for the same node: the parser and type checking read one rule. The
 * forms are those of "Typed Bare Values" in `docs/devs/call-spec-matching.md`:
 * a literal, a variable, an output tile, a sensor call, an operator
 * expression (an overload of the operand types as they are, else one reached
 * through a conversion of the right operand, else of the left), a prefix
 * operator, a field access, an assignment and a group; a value the parser
 * reports as no expression has no type, and so have an operator expression no
 * overload takes and an assignment whose value neither is nor converts to its
 * target's type: each has the failed type, which inference marks with
 * `TypeInfo.failed` and this suite reads as the unknown type.
 *
 * "The parser places a value by its type" checks that a computed value is
 * matched by its type among the options of a choice: in the usage corpus's
 * one-option choice around a bag of a number and a `Seat`, a value of either
 * type takes the argument of its type in either order, and a second value of
 * a type an argument already holds is turned away.
 *
 * Side notation, as in `call-spec-usage-corpus.spec.ts`: `1`, `"s"` and
 * `yes` are the corpus literals of number, string and boolean; `nil` is core's
 * nil literal; `#T` is the corpus literal of type `T` and `$T` its variable;
 * `@key` is the corpus sensor `corpus.<key>` and `!key` the corpus actuator;
 * `^gap` is the output tile `gap` of `scan`; `.T.field` is the accessor of
 * `field` on struct `T`; `+`, `<`, `not`, `neg` (negation), `=` (assignment),
 * `and`, `or`, `(` and `)` are core's operators and parentheses.
 *
 * "The type of the value each form evaluates to" checks `evaluatedTypeOf`
 * against the lowering: an `and` or `or` evaluates to the operand that decides
 * it, unconverted, and an assignment to a field to the object written.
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
} from "@wendoo/core/brain";
import { evaluatedTypeOf, ParseDiagCode, parseRule, valueTypeOf } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus, __test__grammar as grammar } from "@wendoo/core/brain/compiler/__test__";
import type { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreOpId, CoreTypeIds, CoreTypeNames, isDeclaredArgSlot, mkOutputTileId } from "@wendoo/core/runtime";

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

  describe("the type of the value each form evaluates to", () => {
    /** One value standing alone on a side, and the type of the value it evaluates to (undefined for none). */
    const FORMS: readonly { side: string; type: string | undefined; why: string }[] = [
      { side: "yes and yes", type: "boolean", why: "both operands of `and` evaluate to its boolean, unconverted" },
      { side: "1 or yes", type: undefined, why: "`or` may evaluate to the number, which no conversion touches" },
      { side: '"s" and yes', type: undefined, why: "`and` may evaluate to the string, which no conversion touches" },
      { side: "( 1 or yes )", type: undefined, why: "a group evaluates to its expression" },
      { side: "yes and ( 1 or yes )", type: undefined, why: "an operand that evaluates to no type gives none" },
      { side: "not ( 1 or yes )", type: "boolean", why: "a prefix operator returns its overload's result" },
      { side: '1 + "s"', type: "number", why: "an operator other than `and` and `or` returns its overload's result" },
      { side: "$Spot = #Spot", type: "Spot", why: "an assignment to a variable evaluates to its value" },
      { side: "$number = yes", type: "number", why: "a value a conversion turns into the target's type is converted" },
      { side: "$Spot .Spot.x = 1", type: undefined, why: "an assignment to a field evaluates to the object written" },
    ];

    for (const form of FORMS) {
      test(`${form.side}: ${form.why}`, () => {
        const { expr } = compile(form.side);
        const expected = form.type === undefined ? undefined : corpus.typeIdOf(form.type);
        assert.equal(evaluatedTypeOf(expr, services.shared.conversions, services.runtime.types), expected);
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
