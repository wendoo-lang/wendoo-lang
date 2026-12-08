/**
 * One problem, one diagnostic: the parser and type checking agree by
 * construction on who reports a problem.
 *
 * - An error node is its parse diagnostic. `parseBrainTiles` derives the
 *   diagnostic of each error node from the final tree, so each error node in
 *   the tree has exactly one diagnostic, and a diagnostic of an error node's
 *   code has its node, but for the `ExpectedExpressionInSubExpr` of a lone
 *   parameter word, which has none. The tree holds every expression the
 *   parser parsed: an assignment whose target takes no assignment is an
 *   error node holding the target and, as its trailing expression, the value.
 * - The failed type (`kFailedType` in `value-type.ts`): an error node has it,
 *   and so do an operator whose operand types no overload takes and an
 *   assignment whose value neither is nor converts to its target's type, each
 *   from the check that reports so. An operator with an operand of the failed
 *   type has it and reports nothing; so do a parameter word and an assignment
 *   whose value has it; a slot does not judge a value of it. The unknown type
 *   is not the failed type and is judged by operators and slots.
 *
 * "A side with one problem" holds one side for each shape an expression takes
 * over a problem below it -- an operator over a missing or failed operand,
 * a slot, an assignment and an accessor over a value of the failed type --
 * and asserts every diagnostic of the side, parse and type together.
 * "Type checking reports a problem of its own" holds the guards: a second,
 * independent problem is reported, and so is a value of the unknown type
 * where no overload or slot takes it. "The parse diagnostics are in tile
 * order" pins the order `ParseResult.diags` states for `parseBrainTiles`: by
 * span start, then span end, then code, whatever order the parser reported
 * them in. "A diagnostic with no error node" pins that an attempt the parser
 * undoes and replays carries such a diagnostic once.
 *
 * Side notation, as in `value-type.spec.ts`: `1` is the usage corpus's
 * number literal, `$T` its variable of type `T`, `@stick` its inline sensor
 * reading a `Spot`, `!nudge` its actuator taking an optional bare number,
 * `!aim` its actuator taking a bare `Spot`, `!place` its actuator taking
 * optional bare values of a one-option choice, `!collect` its actuator taking
 * any number of untyped bare values, `!plot` its actuator whose word `across`
 * takes a number, `!chant` its actuator needing one or more of the modifier
 * `loudly`, whose word `times` takes a number, and `.T.field` the accessor of
 * `field` on struct `T`; `@vague` is this file's
 * inline sensor whose output type is the unknown type; `+`, `*`, `not`,
 * `neg`, `=`, `(` and `)` are core's operators and parentheses. Every side is
 * the DO side of a rule with an empty WHEN side, and a diagnostic is written
 * `<code name>@<from>-<to>`, a type diagnostic with the span of its node.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainTileDef,
  type ITileCatalog,
  mkAccessorTileId,
  mkControlFlowTileId,
  mkOperatorTileId,
  TilePlacement,
} from "@wendoo/core/brain";
import type { Expr, ParseResult } from "@wendoo/core/brain/compiler";
import { ParseDiagCode, parseRule, TypeDiagCode } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus, __test__grammar as grammar } from "@wendoo/core/brain/compiler/__test__";
import { BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreTypeNames,
  mkActionDescriptor,
  mkCallDef,
  mkParameterTileId,
  VOID_VALUE,
} from "@wendoo/core/runtime";

let services: BrainServices;
let catalog: ITileCatalog;
let vague: BrainTileSensorDef;

before(() => {
  services = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
  catalog = services.edit.tiles;
  const fn = services.runtime.functions.register(
    4900,
    "one-problem.vague",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(bag())
  );
  vague = new BrainTileSensorDef("one-problem.vague", mkActionDescriptor("sensor", fn, CoreTypeNames.Unknown), {
    placement: TilePlacement.EitherSide | TilePlacement.Inline,
  });
  services.edit.tiles.registerTileDef(vague);
});

/** The tile of one side token (see the file header). */
function tileOf(token: string): IBrainTileDef {
  const found = ((): IBrainTileDef | undefined => {
    if (token === "1") return corpus.valueTile(catalog, "number", "literal");
    if (token === "@vague") return vague;
    if (token === "across" || token === "times") return catalog.get(mkParameterTileId(`${corpus.prefix}${token}`));
    if (token.startsWith("$")) return corpus.valueTile(catalog, token.slice(1), "variable");
    if (token.startsWith("@")) return catalog.get(`tile.sensor->${corpus.prefix}${token.slice(1)}`);
    if (token.startsWith("!")) return catalog.get(`tile.actuator->${corpus.prefix}${token.slice(1)}`);
    if (token.startsWith(".")) {
      const [, type, field] = token.split(".");
      return catalog.get(mkAccessorTileId(corpus.typeIdOf(type), field));
    }
    const operators: Record<string, string> = {
      "+": CoreOpId.Add,
      "*": CoreOpId.Multiply,
      not: CoreOpId.Not,
      neg: CoreOpId.Negate,
      "=": CoreOpId.Assign,
    };
    if (operators[token]) return catalog.get(mkOperatorTileId(operators[token]));
    if (token === "(") return catalog.get(mkControlFlowTileId(CoreControlFlowId.OpenParen));
    if (token === ")") return catalog.get(mkControlFlowTileId(CoreControlFlowId.CloseParen));
    return undefined;
  })();
  if (!found) throw new Error(`no tile for the side token ${token}`);
  return found;
}

/** The tiles of `side`, tokens separated by spaces. */
function tilesOf(side: string): IBrainTileDef[] {
  return side.split(" ").map(tileOf);
}

/** Parses and type-checks `side` as the DO side of a rule with an empty WHEN side. */
function check(side: string) {
  return parseRule(
    List.empty<IBrainTileDef>(),
    List.from(tilesOf(side)),
    List.from([catalog]),
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
}

/** Every diagnostic of `side`, the parse diagnostics in their order and then the type diagnostics. */
function diagnose(side: string): string[] {
  const result = check(side);
  const parse = result.doParseResult.diags.toArray().map((d) => `${ParseDiagCode[d.code]}@${d.span.from}-${d.span.to}`);
  const type = result.typeInfo.diags.toArray().map((d) => {
    const node = result.parseResult.nodes.get(d.nodeId);
    const span = node === undefined || node.kind === "empty" ? "?" : `${node.span.from}-${node.span.to}`;
    return `${TypeDiagCode[d.code]}@${span}`;
  });
  return [...parse, ...type];
}

describe("a side with one problem reports it once", () => {
  test("an operator with an error operand: the missing operand is the one report", () => {
    assert.deepEqual(diagnose("1 +"), ["ExpectedExpressionInSubExpr@2-2"]);
    assert.deepEqual(diagnose("not"), ["ExpectedExpressionInSubExpr@1-1"]);
  });

  test("an argument slot with an error value: the slot does not judge it", () => {
    // The group holds an operator that begins no operand; the group's value
    // is that error node, and the slot takes numbers.
    assert.deepEqual(diagnose("!nudge ( * )"), ["UnexpectedOperatorInExpression@2-3"]);
    assert.deepEqual(diagnose("!plot across ( * )"), ["UnexpectedOperatorInExpression@3-4"]);
  });

  test("a failed operator under an operator, an error node below: the outer operator absorbs it", () => {
    assert.deepEqual(diagnose("not not"), ["ExpectedExpressionInSubExpr@2-2"]);
    assert.deepEqual(diagnose("1 + 1 +"), ["ExpectedExpressionInSubExpr@4-4"]);
  });

  test("a failed operator under an operator, its own type failure below: ( 1 + $Spot ) * 1 reports once", () => {
    assert.deepEqual(diagnose("( 1 + $Spot ) * 1"), ["NoOverloadForBinaryOp@1-4"]);
    assert.deepEqual(diagnose("1 + $Spot + 1"), ["NoOverloadForBinaryOp@0-3"]);
  });

  test("a failed operator in a slot, an error node below: the slot does not judge it", () => {
    assert.deepEqual(diagnose("!nudge neg"), ["ExpectedExpressionInSubExpr@2-2"]);
  });

  test("a failed operator in a slot, its own type failure below: the slot does not judge it", () => {
    assert.deepEqual(diagnose("!nudge 1 + $Spot"), ["NoOverloadForBinaryOp@1-4"]);
  });

  test("a slot whose value is an assignment of an error value: type checking adds nothing", () => {
    // Two parse problems: an assignment is no argument value, and its value
    // is missing. The assignment has its value's failed type, which the slot
    // does not judge.
    assert.deepEqual(diagnose("!nudge $number ="), [
      "AssignmentInArgumentValue@2-3",
      "ExpectedExpressionInSubExpr@3-3",
    ]);
  });

  test("an assignment whose value has the failed type: the assignment does not judge it", () => {
    assert.deepEqual(diagnose("$number = not"), ["ExpectedExpressionInSubExpr@3-3"]);
    assert.deepEqual(diagnose("$number = 1 + $Spot"), ["NoOverloadForBinaryOp@2-5"]);
  });

  test("an accessor on an object of the failed type reads its field's type, unjudged", () => {
    // The field's number type lets the operator after it resolve.
    assert.deepEqual(diagnose("( 1 + $Spot ) .Spot.x + 1"), ["NoOverloadForBinaryOp@1-4"]);
  });

  test("an operator over an assignment whose check fails: the assignment's mismatch is the one report", () => {
    // A Spot neither is nor converts to a number. The check that reports so
    // gives the assignment the failed type, which the operator absorbs.
    assert.deepEqual(diagnose("1 + ( $number = $Spot )"), ["DataTypeMismatch@3-6"]);
  });

  test("an assignment over an assignment whose check fails: the inner mismatch is the one report", () => {
    assert.deepEqual(diagnose("$number = $number = $Spot"), ["DataTypeMismatch@2-5"]);
  });

  test("a slot whose value is an assignment whose check fails: the slot does not judge it", () => {
    // Two problems: an assignment is no argument value, and its value does
    // not fit its target. The assignment's failed type is not judged by the
    // number slot.
    assert.deepEqual(diagnose("!nudge $number = $Spot"), ["AssignmentInArgumentValue@2-3", "DataTypeMismatch@1-4"]);
  });

  test("an accessor on an assignment whose check fails does not judge its object", () => {
    // A Seat field read from the Spot the assignment stores would be a base
    // mismatch; the assignment has the failed type, so the accessor does not
    // judge it.
    assert.deepEqual(diagnose("( $number = $Spot ) .Seat.tag"), ["DataTypeMismatch@1-4"]);
  });
});

describe("type checking reports a problem of its own", () => {
  test("a type error beside a parse error is reported: two problems, two diagnostics", () => {
    assert.deepEqual(diagnose("( 1 + $Spot ) *"), ["ExpectedExpressionInSubExpr@6-6", "NoOverloadForBinaryOp@1-4"]);
  });

  test("a sensor of the unknown type under an operator reports that no overload takes it", () => {
    // The unknown type is not the failed type: no diagnostic reported it.
    assert.deepEqual(diagnose("1 + @vague"), ["NoOverloadForBinaryOp@0-3"]);
  });

  test("a sensor of the unknown type in a number slot is a mismatch", () => {
    assert.deepEqual(diagnose("!nudge @vague"), ["DataTypeMismatch@1-2"]);
  });

  test("a value an accessor reads from an object of the failed type is judged by its slot", () => {
    // The accessor reads its declared field type, a number, from the failed
    // sum: the field's type does not depend on the failed value, so the Spot
    // slot's mismatch is a problem of its own beside the operator's.
    assert.deepEqual(diagnose("!aim ( 1 + $Spot ) .Spot.x"), ["NoOverloadForBinaryOp@2-5", "DataTypeMismatch@1-7"]);
  });

  test("the expression an error node wraps reports its own type error", () => {
    // A second expression on the side is an error node wrapping it.
    assert.deepEqual(diagnose("1 1 + $Spot"), ["UnexpectedExpressionAfterExpression@1-2", "NoOverloadForBinaryOp@1-4"]);
  });

  test("the value of an assignment whose target takes no assignment is in the tree and reports its own type error", () => {
    const result = check("1 = 1 + $Spot");
    const root = result.doParseResult.exprs.get(0);
    if (root.kind !== "errorExpr") assert.fail(`expected an error node, got ${root.kind}`);
    assert.equal(root.expr?.kind, "literal", "the error node holds the target");
    assert.equal(root.trailing?.kind, "binaryOp", "and the value, as its trailing expression");
    assert.deepEqual(diagnose("1 = 1 + $Spot"), ["InvalidAssignmentTarget@0-5", "NoOverloadForBinaryOp@2-5"]);
  });

  test("a problem inside the value of an assignment whose target takes no assignment is reported once", () => {
    assert.deepEqual(diagnose("1 ="), ["InvalidAssignmentTarget@0-2", "ExpectedExpressionInSubExpr@2-2"]);
    assert.deepEqual(diagnose("1 = 1 ="), [
      "InvalidAssignmentTarget@0-4",
      "InvalidAssignmentTarget@2-4",
      "ExpectedExpressionInSubExpr@4-4",
    ]);
  });
});

describe("the failed type on a node's type information", () => {
  /** The type information of the DO side's first expression in `side`. */
  function rootInfo(side: string) {
    const result = check(side);
    const root = result.doParseResult.exprs.get(0);
    return { root, info: result.typeInfo.typeEnv.get(root.nodeId) };
  }

  test("an operator with an error operand has the failed type, its inferred type unknown, and no overload", () => {
    const { info } = rootInfo("1 +");
    assert.equal(info?.failed, true);
    assert.equal(info?.inferred, CoreTypeNames.Unknown);
    assert.equal(info?.overload, undefined);
  });

  test("an operator whose check fails has the failed type", () => {
    assert.equal(rootInfo("1 + $Spot").info?.failed, true);
  });

  test("an error node has the failed type", () => {
    assert.equal(rootInfo("1 =").info?.failed, true);
  });

  test("a parameter word and an assignment carry their value's failed type", () => {
    assert.equal(rootInfo("$number = not").info?.failed, true);
    const result = check("!plot across not");
    const call = result.doParseResult.exprs.get(0);
    if (call.kind !== "actuator") assert.fail(`expected an actuator, got ${call.kind}`);
    const word = call.parameters.get(0).expr;
    assert.equal(word.kind, "parameter");
    assert.equal(result.typeInfo.typeEnv.get(word.nodeId)?.failed, true);
  });

  test("an assignment whose check fails has the failed type and keeps the type it stores", () => {
    const { info } = rootInfo("$number = $Spot");
    assert.equal(info?.failed, true);
    assert.equal(info?.inferred, corpus.typeIdOf("Spot"), "the value's own type");
  });

  test("a sensor of the unknown type and an operator that resolves do not have it", () => {
    assert.equal(rootInfo("@vague").info?.failed, undefined);
    assert.equal(rootInfo("1 + 1").info?.failed, undefined);
    assert.equal(rootInfo("( 1 + $Spot ) .Spot.x").info?.failed, undefined, "an accessor reads its field type");
  });
});

describe("the parse diagnostics are in tile order", () => {
  // Two problems: a second call on the side, and that call's missing
  // `loudly`. The parser reports the call's failure while parsing it; the
  // diagnostic of the error node that wraps the call is derived from the tree
  // after the parse. Tile order puts the error node's first.

  test("two diagnostics with one start are ordered by span end", () => {
    assert.deepEqual(diagnose("!nudge !chant times 1"), [
      "UnexpectedActionCallAfterExpression@1-2",
      "ActionCallParseFailure@1-4",
    ]);
  });

  test("two diagnostics with one span are ordered by code", () => {
    assert.deepEqual(diagnose("!nudge !chant"), [
      "UnexpectedActionCallAfterExpression@1-2",
      "ActionCallParseFailure@1-2",
    ]);
  });
});

describe("a diagnostic with no error node", () => {
  test("an unclosed group in a value the parser parses more than once reports it once", () => {
    // More than one argument of the call tries the group: an attempt that
    // fails drops the diagnostics it reported, and a later attempt replays the
    // remembered parse of the value, which reports its diagnostic again.
    assert.deepEqual(diagnose("!place ( 1"), ["ExpectedClosingParen@1-3"]);
  });

  test("three unclosed groups report three diagnostics", () => {
    // Each group is a value of the repeated argument and does not close: three
    // problems of one code, each with its own span.
    assert.deepEqual(diagnose("!collect ( 1 ( 1 ( 1"), [
      "ExpectedClosingParen@1-3",
      "ExpectedClosingParen@3-5",
      "ExpectedClosingParen@5-7",
    ]);
  });
});

describe("an error node is its diagnostic", () => {
  test("every error node of these sides has its one diagnostic, and every diagnostic of an error node's code but a lone parameter word's has its node", () => {
    const harness = grammar.createHarness(services);
    const sides = [
      "1 =",
      "1 = 1 = 1",
      "1 = not",
      "1 = ( 1",
      "@stick .Spot.x = 1 +",
      "( ) 1",
      "1 1 !nudge",
      "!nudge ( * ) 1 =",
      "!nudge $number = ( 1 = )",
    ];
    for (const side of sides) {
      assert.deepEqual(harness.errorNodeMismatches(tilesOf(side)), [], side);
    }
  });

  test("the check reports a node no diagnostic stands for and a diagnostic no node stands for", () => {
    const result = check("1 +").doParseResult;
    const node = result.exprs.get(0);
    if (node.kind !== "binaryOp" || node.right.kind !== "errorExpr") assert.fail("expected a missing right operand");
    const missing = node.right;
    const withoutDiag: ParseResult = { ...result, diags: List.empty() };
    assert.deepEqual(grammar.errorNodeMismatches(withoutDiag), [`node ${missing.code}@2-2`]);
    const leaf: Expr = { nodeId: missing.nodeId, kind: "empty" };
    const withoutNode: ParseResult = { ...result, exprs: List.from<Expr>([{ ...node, right: leaf }]) };
    assert.deepEqual(grammar.errorNodeMismatches(withoutNode), [`diagnostic ${missing.code}@2-2`]);
  });
});
