/**
 * One problem, one diagnostic: the parser and type checking agree by
 * construction on who reports a problem.
 *
 * - An error node is its parse diagnostic. `parseBrainTiles` derives the
 *   diagnostic of each error node from the final tree, so each error node in
 *   the tree has exactly one diagnostic, and a diagnostic of an error node's
 *   code has its node, but for the `ExpectedExpressionInSubExpr` of a lone
 *   parameter word and the `AssignmentInArgumentValue` of an assignment that
 *   stays in the tree, which have none. The tree holds every expression the
 *   parser parsed: an assignment whose target takes no assignment is an error
 *   node holding the target and, as its trailing expression, the value.
 * - One stray tile, one parse diagnostic. A tile that ends an expression is
 *   never its operand: a missing operand at a group's closing parenthesis is a
 *   zero-width error node and the group closes there, and an argument word in
 *   an argument value that a call tile before it in the same group names is
 *   left to the calls. A stray tile where an operand would stand holds the
 *   operand after it. After the side's expression, the tiles to the end of the
 *   side are one problem, reported by the first of them and not parsed; in a
 *   group that closes, the tiles between its expression and its closing
 *   parenthesis are one problem the same way. An assignment over an
 *   error-node target is not judged. Inside an argument value an assignment to a target that takes
 *   none is one error node.
 * - The failed type (`kFailedType` in `value-type.ts`): an error node has it,
 *   and so do an operator whose operand types no overload takes and an
 *   assignment whose value neither is nor converts to its target's type, each
 *   from the check that reports so. An operator with an operand of the failed
 *   type has it and reports nothing; so do a parameter word and an assignment
 *   whose value has it; a slot does not judge a value of it. The unknown type
 *   is not the failed type and is judged by operators and slots.
 *
 * "A side with one problem" holds one side for each shape an expression takes
 * over a problem below it -- an operator over a missing or failed operand, a
 * slot, an assignment and an accessor over a value of the failed type -- and
 * asserts every diagnostic of the side, parse and type together. "Type checking
 * reports a problem of its own" holds the guards: a second, independent problem
 * is reported, and so is a value of the unknown type where no overload or slot
 * takes it. "One stray tile, one parse diagnostic" holds sides of the
 * missing-operand, stray-tile and side surplus rules of the second rule
 * above with their tree facts, and the sides that keep two reports for two
 * problems. "The parse diagnostics are in tile order" pins the order
 * `ParseResult.diags` states for `parseBrainTiles` by span start, then span
 * end, whatever order the parser reported them in. "A diagnostic
 * with no error node" pins that an attempt the parser undoes and replays
 * carries such a diagnostic once. The five describes after "An error node is
 * its diagnostic" pin the sides of the argument word, stray tile, group,
 * assignment and side surplus rules above with their tree facts, and "One stray
 * tile inserted into a clean expression reports once" holds the property,
 * beside the call and group sides outside its domain.
 *
 * Side notation, as in `value-type.spec.ts`: `1` is the usage corpus's number
 * literal, `$T` its variable of type `T`, `@stick` its inline sensor reading a
 * `Spot`, `!nudge` its actuator taking an optional bare number, `!aim` its
 * actuator taking a bare `Spot`, `!place` its actuator taking optional bare
 * values of a one-option choice, `!collect` its actuator taking any number of
 * untyped bare values, `!plot` its actuator whose word `across` takes a number,
 * `loudly` a modifier of an actuator no side here places, `!beep` its actuator
 * taking an optional bare number, the words `duration` (a number, no
 * `optionalValue`) and `volume` and the modifier `immediately` once, and
 * `.T.field` the accessor of `field` on struct `T`. This file's inline sensors:
 * `@vague`, whose output type is the unknown type; `@gauge`, of a number,
 * taking an optional bare number; `@first`, of a number, taking an optional
 * bare number followed by its modifier `then`, and its modifier `also`. `+`,
 * `*`, `==`, `not`, `neg`, `=`, `(` and `)` are core's operators and
 * parentheses. Every side is the DO side of a rule with an empty WHEN side, but
 * a side a test names WHEN, which is the WHEN side of a rule with an empty DO
 * side; a diagnostic is written `<code name>@<from>-<to>`, a type diagnostic
 * with the span of its node.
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
import { BrainTileModifierDef, BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreTypeIds,
  CoreTypeNames,
  mkActionDescriptor,
  mkCallDef,
  mkModifierTileId,
  mkParameterTileId,
  mod,
  optional,
  param,
  repeated,
  seq,
  VOID_VALUE,
} from "@wendoo/core/runtime";

let services: BrainServices;
let catalog: ITileCatalog;
let vague: BrainTileSensorDef;
let gauge: BrainTileSensorDef;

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
  const gaugeFn = services.runtime.functions.register(
    4901,
    "one-problem.gauge",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(bag(optional(param("anon.number", { anonymous: true }))))
  );
  gauge = new BrainTileSensorDef("one-problem.gauge", mkActionDescriptor("sensor", gaugeFn, CoreTypeIds.Number), {
    placement: TilePlacement.EitherSide | TilePlacement.Inline,
  });
  services.edit.tiles.registerTileDef(gauge);
  for (const word of ["then", "also"])
    services.edit.tiles.registerTileDef(new BrainTileModifierDef(`one-problem.${word}`));
  const firstFn = services.runtime.functions.register(
    4903,
    "one-problem.first",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(
      bag(
        optional(seq(param("anon.number", { anonymous: true }), mod("one-problem.then"))),
        optional(mod("one-problem.also"))
      )
    )
  );
  const first = new BrainTileSensorDef("one-problem.first", mkActionDescriptor("sensor", firstFn, CoreTypeIds.Number), {
    placement: TilePlacement.EitherSide | TilePlacement.Inline,
  });
  services.edit.tiles.registerTileDef(first);
});

/** The tile of one side token (see the file header). */
function tileOf(token: string): IBrainTileDef {
  const found = ((): IBrainTileDef | undefined => {
    if (token === "1") return corpus.valueTile(catalog, "number", "literal");
    if (token === "@vague") return vague;
    if (token === "@gauge") return gauge;
    if (token === "@first") return catalog.get("tile.sensor->one-problem.first");
    if (token === "then" || token === "also") return catalog.get(mkModifierTileId(`one-problem.${token}`));
    if (["across", "duration", "volume"].includes(token))
      return catalog.get(mkParameterTileId(`${corpus.prefix}${token}`));
    if (token === "immediately" || token === "loudly") return catalog.get(mkModifierTileId(`${corpus.prefix}${token}`));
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
      "==": CoreOpId.EqualTo,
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

/** The side of a rule a test side stands on. */
type On = "do" | "when";

/**
 * Parses and type-checks `side` as the DO side of a rule with an empty WHEN
 * side, or, with `on` set to `when`, as the WHEN side of a rule with an empty
 * DO side.
 */
function check(side: string, on: On = "do") {
  const tiles = List.from(tilesOf(side));
  const empty = List.empty<IBrainTileDef>();
  return parseRule(
    on === "when" ? tiles : empty,
    on === "when" ? empty : tiles,
    List.from([catalog]),
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
}

/** Every diagnostic of `side` on `on`, the parse diagnostics in their order and then the type diagnostics. */
function diagnose(side: string, on: On = "do"): string[] {
  const result = check(side, on);
  const sideResult = on === "when" ? result.whenParseResult : result.doParseResult;
  const parse = sideResult.diags.toArray().map((d) => `${ParseDiagCode[d.code]}@${d.span.from}-${d.span.to}`);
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

  test("the expression an error node holds reports its own type error", () => {
    // A group's surplus is an error node holding the group's expression.
    assert.deepEqual(diagnose("( 1 + $Spot 1 )"), [
      "UnexpectedExpressionAfterExpression@4-5",
      "NoOverloadForBinaryOp@1-4",
    ]);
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

/** The expressions of the parse of `side` on `on`, the side's first one first. */
function exprsOf(side: string, on: On = "do"): Expr[] {
  const result = check(side, on);
  return (on === "when" ? result.whenParseResult : result.doParseResult).exprs.toArray();
}

describe("one stray tile, one parse diagnostic", () => {
  test("( ): an empty group reports its missing expression once and is closed", () => {
    // The closing parenthesis ends the group's expression, so it is no
    // operand: the missing one is a zero-width error node at that tile, and
    // the group consumes the parenthesis.
    assert.deepEqual(diagnose("( )"), ["ExpectedExpressionInSubExpr@1-1"]);
    const [root] = exprsOf("( )");
    if (root.kind !== "errorExpr") assert.fail(`expected an error node, got ${root.kind}`);
    assert.equal(root.parenGroup, "closed");
    assert.deepEqual(root.span, { from: 1, to: 1 });
  });

  test("a group with a dangling operator reports the missing operand once and is closed", () => {
    assert.deepEqual(diagnose("( 1 + )"), ["ExpectedExpressionInSubExpr@3-3"]);
    assert.deepEqual(diagnose("( not )"), ["ExpectedExpressionInSubExpr@2-2"]);
    const [root] = exprsOf("( 1 + )");
    if (root.kind !== "binaryOp") assert.fail(`expected an operation, got ${root.kind}`);
    assert.equal(root.parenGroup, "closed");
    assert.equal(root.right.kind, "errorExpr");
  });

  test("WHEN ( 1 + ) == 1: the comparison after the closed group parses, one report", () => {
    assert.deepEqual(diagnose("( 1 + ) == 1", "when"), ["ExpectedExpressionInSubExpr@3-3"]);
    const exprs = exprsOf("( 1 + ) == 1", "when");
    assert.equal(exprs.length, 1, "one expression on the side");
    const [root] = exprs;
    if (root.kind !== "binaryOp") assert.fail(`expected an operation, got ${root.kind}`);
    assert.equal(root.operator.op.id, CoreOpId.EqualTo);
    assert.equal(root.left.parenGroup, "closed");
    assert.deepEqual(root.span, { from: 0, to: 6 });
  });

  test("an empty group in an operand position reports once, the group closed", () => {
    assert.deepEqual(diagnose("1 + ( )"), ["ExpectedExpressionInSubExpr@3-3"]);
    assert.deepEqual(diagnose("!nudge ( )"), ["ExpectedExpressionInSubExpr@2-2"]);
    assert.deepEqual(diagnose("!plot across ( )"), ["ExpectedExpressionInSubExpr@3-3"]);
    const [call] = exprsOf("!nudge ( )");
    if (call.kind !== "actuator") assert.fail(`expected an actuator, got ${call.kind}`);
    assert.equal(call.anons.get(0).expr.parenGroup, "closed");
  });

  test("1 ): a stray closing parenthesis after the side's expression is the side's surplus, reported once", () => {
    assert.deepEqual(diagnose("1 )"), ["UnexpectedControlFlowInExpression@1-2"]);
    const exprs = exprsOf("1 )");
    assert.equal(exprs.length, 2, "the side's expression and its surplus");
    const surplus = exprs[1];
    if (surplus.kind !== "errorExpr") assert.fail(`expected an error node, got ${surplus.kind}`);
    assert.equal(surplus.code, ParseDiagCode.UnexpectedControlFlowInExpression);
    assert.deepEqual(surplus.span, { from: 1, to: 2 });
  });

  test("two independent problems report twice", () => {
    assert.deepEqual(diagnose("( ) )"), ["ExpectedExpressionInSubExpr@1-1", "UnexpectedControlFlowInExpression@2-3"]);
    assert.deepEqual(diagnose("!nudge 1 + ( ) )"), [
      "ExpectedExpressionInSubExpr@4-4",
      "UnexpectedControlFlowInExpression@5-6",
    ]);
  });

  test("an assignment to a target that takes none in an argument value is one error node over the whole assignment", () => {
    // Its code is the problem that holds whatever the target is; its span runs
    // from the target to the end of the value, and it holds both.
    assert.deepEqual(diagnose("!nudge 1 = 1"), ["AssignmentInArgumentValue@1-4"]);
    const [call] = exprsOf("!nudge 1 = 1");
    if (call.kind !== "actuator") assert.fail(`expected an actuator, got ${call.kind}`);
    const value = call.anons.get(0).expr;
    if (value.kind !== "errorExpr") assert.fail(`expected an error node, got ${value.kind}`);
    assert.equal(value.code, ParseDiagCode.AssignmentInArgumentValue);
    assert.deepEqual(value.span, { from: 1, to: 4 });
    assert.equal(value.expr?.kind, "literal", "the target");
    assert.equal(value.trailing?.kind, "literal", "the value");
  });

  test("an assignment to a variable in an argument value keeps its node and the report on its operator", () => {
    assert.deepEqual(diagnose("!nudge $number = 1"), ["AssignmentInArgumentValue@2-3"]);
    const [call] = exprsOf("!nudge $number = 1");
    if (call.kind !== "actuator") assert.fail(`expected an actuator, got ${call.kind}`);
    assert.equal(call.anons.get(0).expr.kind, "assignment");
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
  // The parser reports a lone word's missing value while parsing; the
  // diagnostic of an error node is derived from the tree after the parse.
  // Tile order sorts the two together.

  test("two diagnostics with one start are ordered by span end", () => {
    // The missing operand covers no tile at the word; the lone word's missing
    // value covers the word.
    assert.deepEqual(diagnose("!beep 1 + duration"), [
      "ExpectedExpressionInSubExpr@3-3",
      "ExpectedExpressionInSubExpr@3-4",
    ]);
  });

  test("a diagnostic derived from the tree that starts first comes first", () => {
    // The group's surplus is an error node; the lone word after the group is
    // reported while parsing, before the tree is read.
    assert.deepEqual(diagnose("!beep ( 1 1 ) duration"), [
      "UnexpectedExpressionAfterExpression@3-4",
      "ExpectedExpressionInSubExpr@5-6",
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
  test("every error node of these sides has its one diagnostic, and every diagnostic of an error node's code but a lone parameter word's and a kept assignment's has its node", () => {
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
      "( )",
      "( 1 + ) == 1",
      "1 )",
      "1 ( )",
      "1 1 = 1",
      "!nudge 1 = 1",
      "1 ) + 1",
      "1 ) = 1",
      "1 ( ) + 1",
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

/** The call at the root of the DO side `side`, asserted to be an actuator. */
function callOf(side: string) {
  const [root] = exprsOf(side);
  if (root.kind !== "actuator") assert.fail(`expected an actuator, got ${root.kind}`);
  return root;
}

/** The tile indexes the modifiers and parameter words of `call` start at. */
function wordsAt(call: ReturnType<typeof callOf>): number[] {
  return [...call.modifiers.toArray(), ...call.parameters.toArray()].map((slot) => slot.at).sort();
}

/**
 * In an argument value, outside every group that closes inside it, a
 * parameter word or a modifier where an operand would stand is not consumed
 * when a call tile before it in the same group names it: the operand is the
 * zero-width missing one at the word, and the word is left to the calls,
 * which take it as they take any word. Any other word there is a stray tile.
 * The test reads the side's tiles and their pairing, not what the calls have
 * taken.
 */
describe("an argument word after a dangling operator stays the call's", () => {
  test("!beep 1 + immediately: the missing operand reports at the word, which is beep's modifier", () => {
    assert.deepEqual(diagnose("!beep 1 + immediately"), ["ExpectedExpressionInSubExpr@3-3"]);
    const call = callOf("!beep 1 + immediately");
    assert.deepEqual(wordsAt(call), [3]);
    const value = call.anons.get(0).expr;
    if (value.kind !== "binaryOp") assert.fail(`expected an operation, got ${value.kind}`);
    assert.equal(value.right.kind, "errorExpr");
    assert.deepEqual(value.span, { from: 1, to: 3 });
  });

  test("!beep 1 + duration 1: the word takes its value", () => {
    assert.deepEqual(diagnose("!beep 1 + duration 1"), ["ExpectedExpressionInSubExpr@3-3"]);
    const word = callOf("!beep 1 + duration 1").parameters.get(0).expr;
    if (word.kind !== "parameter") assert.fail(`expected a parameter word, got ${word.kind}`);
    assert.equal(word.value?.kind, "literal");
  });

  test("!beep 1 + duration: the missing operand and the lone word's missing value are two problems", () => {
    // Each is mended by a tile of its own: an operand before the word, a
    // value after it.
    assert.deepEqual(diagnose("!beep 1 + duration"), [
      "ExpectedExpressionInSubExpr@3-3",
      "ExpectedExpressionInSubExpr@3-4",
    ]);
    assert.deepEqual(wordsAt(callOf("!beep 1 + duration")), [3]);
  });

  test("!beep not immediately: the operand of a prefix operator is missing at the word", () => {
    assert.deepEqual(diagnose("!beep not immediately"), ["ExpectedExpressionInSubExpr@2-2"]);
    assert.deepEqual(wordsAt(callOf("!beep not immediately")), [2]);
  });

  test("!beep @gauge 1 + immediately: the nested call does not name the word, the call around it does", () => {
    assert.deepEqual(diagnose("!beep @gauge 1 + immediately"), ["ExpectedExpressionInSubExpr@4-4"]);
    const call = callOf("!beep @gauge 1 + immediately");
    assert.deepEqual(wordsAt(call), [4]);
    const sensor = call.anons.get(0).expr;
    if (sensor.kind !== "sensor") assert.fail(`expected a sensor, got ${sensor.kind}`);
    assert.deepEqual(sensor.span, { from: 1, to: 4 });
  });

  test("a word no call tile before it names is a stray tile, as outside a call", () => {
    assert.deepEqual(diagnose("!beep 1 + loudly"), ["UnexpectedTokenKindInExpression@3-4"]);
    assert.deepEqual(diagnose("!beep 1 + loudly 1"), ["UnexpectedTokenKindInExpression@3-4"]);
    const value = callOf("!beep 1 + loudly 1").anons.get(0).expr;
    if (value.kind !== "binaryOp" || value.right.kind !== "errorExpr") assert.fail("expected 1 + <error node>");
    assert.equal(value.right.expr?.kind, "literal", "the stray word holds the 1");
  });

  test("a group that closes bounds the calls that leave a word: a word only a call outside it names is a stray tile inside it", () => {
    assert.deepEqual(diagnose("( @gauge 1 + immediately )"), ["UnexpectedTokenKindInExpression@4-5"]);
    assert.deepEqual(diagnose("!beep ( @gauge 1 + immediately )"), ["UnexpectedTokenKindInExpression@5-6"]);
    assert.deepEqual(wordsAt(callOf("!beep ( @gauge 1 + immediately )")), []);
    assert.deepEqual(diagnose("!beep ( 1 + immediately )"), ["UnexpectedTokenKindInExpression@4-5"]);
  });

  test("!beep ( @gauge 1 + immediately: a group with no closing parenthesis passes the word through to the call", () => {
    // The group encloses nothing, so beep's tile lies in the word's group:
    // the word ends gauge's value and the group, and beep takes it.
    assert.deepEqual(diagnose("!beep ( @gauge 1 + immediately"), [
      "ExpectedClosingParen@1-5",
      "ExpectedExpressionInSubExpr@5-5",
    ]);
    assert.deepEqual(wordsAt(callOf("!beep ( @gauge 1 + immediately")), [5]);
  });

  test("!beep immediately 1 + immediately: a word the spec names but the call does not take there is left, then a stray tile", () => {
    // beep takes `immediately` once; the second one ends the value and
    // falls to the side, where no call takes it.
    assert.deepEqual(diagnose("!beep immediately 1 + immediately"), [
      "ExpectedExpressionInSubExpr@4-4",
      "UnexpectedTokenKindInExpression@4-5",
    ]);
  });

  test("WHEN @first also + also: at the side's own operand position no word is left", () => {
    // The operand lies in no argument value: the second word is a stray tile.
    assert.deepEqual(diagnose("@first also + also", "when"), ["UnexpectedTokenKindInExpression@3-4"]);
  });

  test("!collect ( @first ) 1 + also: a word named only by a call inside a closed group is a stray tile", () => {
    assert.deepEqual(diagnose("!collect ( @first ) 1 + also"), ["UnexpectedTokenKindInExpression@6-7"]);
  });

  test("!collect @first 1 + also: a call earlier in the same group counts though it is closed; the word falls to the side", () => {
    // `@first` names `also` and gives its value back; `collect` takes the
    // value, which leaves `also`, and no open call takes it there.
    assert.deepEqual(diagnose("!collect @first 1 + also"), [
      "ExpectedExpressionInSubExpr@4-4",
      "UnexpectedTokenKindInExpression@4-5",
    ]);
  });
});

/**
 * A tile that begins no operand where an operand would stand, and that
 * nothing leaves to an owner, is a stray tile. When the tile after it begins
 * an operand, the stray tile's error node holds that operand and the
 * expression goes on over the node; otherwise the node holds nothing.
 */
describe("a stray tile at an operand position is skipped when an operand follows", () => {
  test("1 + ) 1: the stray tile holds the operand after it, one report", () => {
    assert.deepEqual(diagnose("1 + ) 1"), ["UnexpectedControlFlowInExpression@2-3"]);
    const exprs = exprsOf("1 + ) 1");
    assert.equal(exprs.length, 1, "one expression on the side");
    const [root] = exprs;
    if (root.kind !== "binaryOp" || root.right.kind !== "errorExpr") assert.fail("expected 1 + <error node>");
    assert.equal(root.right.expr?.kind, "literal");
  });

  test("a stray tile at the start of the side or after an operator holds the operand after it", () => {
    assert.deepEqual(diagnose("* 1"), ["UnexpectedOperatorInExpression@0-1"]);
    assert.deepEqual(diagnose(") 1"), ["UnexpectedControlFlowInExpression@0-1"]);
    assert.deepEqual(diagnose("= 1"), ["UnexpectedOperatorInExpression@0-1"]);
    assert.deepEqual(diagnose("1 + * 1"), ["UnexpectedOperatorInExpression@2-3"]);
  });

  test("a stray tile with no operand after it holds nothing and stands as the operand", () => {
    assert.deepEqual(diagnose("1 + )"), ["UnexpectedControlFlowInExpression@2-3"]);
    assert.deepEqual(diagnose(") + 1"), ["UnexpectedControlFlowInExpression@0-1"]);
  });
});

/**
 * A group whose opening parenthesis has a matching closing parenthesis (the
 * side's parentheses paired as brackets pair) closes there. The tiles between
 * its expression and that parenthesis are its surplus: one error node, of the
 * code the side gives the first surplus tile, over the surplus, holding the
 * group's expression; the surplus is not parsed. A group with none ends at
 * the first tile its expression does not take, reports
 * `ExpectedClosingParen`, and leaves that tile to the calls outside it.
 */
describe("a group that closes holds its surplus as one problem", () => {
  test("( 1 1 ): one surplus tile, the group closed", () => {
    assert.deepEqual(diagnose("( 1 1 )"), ["UnexpectedExpressionAfterExpression@2-3"]);
    const exprs = exprsOf("( 1 1 )");
    assert.equal(exprs.length, 1);
    const [root] = exprs;
    if (root.kind !== "errorExpr") assert.fail(`expected an error node, got ${root.kind}`);
    assert.equal(root.parenGroup, "closed");
    assert.equal(root.expr?.kind, "literal", "the group's expression");
  });

  test("!collect ( 1 $number = 1 ): the surplus is not parsed, so its assignment reports nothing", () => {
    // Parsed, the assignment would report `AssignmentInArgumentValue` on `=`.
    assert.deepEqual(diagnose("!collect ( 1 $number = 1 )"), ["UnexpectedExpressionAfterExpression@3-6"]);
  });

  test("a surplus starting at a statement-level call has the code of an unexpected call", () => {
    assert.deepEqual(diagnose("( 1 !beep 1 )"), ["UnexpectedActionCallAfterExpression@2-4"]);
    // The word directly after the opening parenthesis is a stray tile holding
    // nothing (a call tile begins no operand); the surplus starts at the call.
    assert.deepEqual(diagnose("( loudly !beep 1 )"), [
      "UnexpectedTokenKindInExpression@1-2",
      "UnexpectedActionCallAfterExpression@2-4",
    ]);
  });

  test("( 1 1 1 ): a surplus of two tiles is one problem over both", () => {
    assert.deepEqual(diagnose("( 1 1 1 )"), ["UnexpectedExpressionAfterExpression@2-4"]);
  });

  test("( 1 1 ) + 1: the group's node has the failed type, and type checking adds nothing", () => {
    assert.deepEqual(diagnose("( 1 1 ) + 1"), ["UnexpectedExpressionAfterExpression@2-3"]);
  });

  test("!beep ( 1 immediately ): a surplus starting at a word has the stray word's code", () => {
    assert.deepEqual(diagnose("!beep ( 1 immediately )"), ["UnexpectedTokenKindInExpression@3-4"]);
    const call = callOf("!beep ( 1 immediately )");
    assert.deepEqual(wordsAt(call), []);
    assert.equal(call.anons.get(0).expr.parenGroup, "closed");
  });

  test("!beep ( 1 duration 1 volume 1 ): one misplaced parenthesis is one problem, on the first word", () => {
    assert.deepEqual(diagnose("!beep ( 1 duration 1 volume 1 )"), ["UnexpectedTokenKindInExpression@3-7"]);
    assert.deepEqual(wordsAt(callOf("!beep ( 1 duration 1 volume 1 )")), []);
  });

  test("( ( 1 1 ) ): the inner group's surplus", () => {
    assert.deepEqual(diagnose("( ( 1 1 ) )"), ["UnexpectedExpressionAfterExpression@3-4"]);
  });

  test("( 1 ( 1 1 ) ): a group in the surplus reports nothing and leaves no node", () => {
    // The surplus starts at the inner opening parenthesis and runs to the
    // outer group's match; the inner group's own surplus is never parsed.
    assert.deepEqual(diagnose("( 1 ( 1 1 ) )"), ["UnexpectedExpressionAfterExpression@2-6"]);
    const exprs = exprsOf("( 1 ( 1 1 ) )");
    assert.equal(exprs.length, 1);
    const [root] = exprs;
    if (root.kind !== "errorExpr") assert.fail(`expected an error node, got ${root.kind}`);
    assert.deepEqual(root.span, { from: 2, to: 6 });
    assert.equal(root.expr?.kind, "literal");
    assert.equal(root.trailing, undefined);
  });

  test("( 1 1: a group with no closing parenthesis ends at the tile it does not take", () => {
    assert.deepEqual(diagnose("( 1 1"), ["ExpectedClosingParen@0-2", "UnexpectedExpressionAfterExpression@2-3"]);
  });

  test("!collect ( 1 1: the tile after a group with no closing parenthesis is the call's", () => {
    assert.deepEqual(diagnose("!collect ( 1 1"), ["ExpectedClosingParen@1-3"]);
    const call = callOf("!collect ( 1 1");
    assert.equal(call.anons.size(), 2, "the group and the second value");
    assert.equal(call.anons.get(0).expr.parenGroup, "unclosed");
  });

  test("!beep ( @gauge ( 1 duration ): the closing parenthesis pairs with the inner group", () => {
    // The inner group closes with the word as its surplus; the outer group has
    // no match and reports at the end of the side.
    assert.deepEqual(diagnose("!beep ( @gauge ( 1 duration )"), [
      "ExpectedClosingParen@1-7",
      "UnexpectedTokenKindInExpression@5-6",
    ]);
  });
});

/**
 * An assignment whose target is an error node is an assignment node over
 * that target: the target's problem is its one report, type checking gives
 * the assignment the failed type and reports nothing, and code generation
 * drops it with the error node.
 */
describe("an assignment over an error-node target is not judged", () => {
  test("( ) = 1: the missing expression is the one report", () => {
    assert.deepEqual(diagnose("( ) = 1"), ["ExpectedExpressionInSubExpr@1-1"]);
    const [root] = exprsOf("( ) = 1");
    if (root.kind !== "assignment") assert.fail(`expected an assignment, got ${root.kind}`);
    assert.equal(root.target.kind, "errorExpr");
    const result = check("( ) = 1");
    assert.equal(result.typeInfo.typeEnv.get(root.nodeId)?.failed, true);
  });

  test(") = 1: the stray tile is the one report", () => {
    assert.deepEqual(diagnose(") = 1"), ["UnexpectedControlFlowInExpression@0-1"]);
    const [root] = exprsOf(") = 1");
    if (root.kind !== "assignment") assert.fail(`expected an assignment, got ${root.kind}`);
    assert.equal(root.target.kind, "errorExpr");
  });

  test("1 = 1: a target that is no error node and takes no assignment is judged", () => {
    assert.deepEqual(diagnose("1 = 1"), ["InvalidAssignmentTarget@0-3"]);
  });

  test("inside an argument value, an assignment over an error node reports on its operator", () => {
    assert.deepEqual(diagnose("!nudge ( ) = 1"), ["ExpectedExpressionInSubExpr@2-2", "AssignmentInArgumentValue@3-4"]);
  });
});

/**
 * After the side's expression, every tile to the end of the side is the
 * side's surplus: one error node holding nothing, the second entry of the
 * parse, of the code its first tile has after an expression (a stray tile's,
 * `UnexpectedActionCallAfterExpression` for a statement-level call, else
 * `UnexpectedExpressionAfterExpression`), over the surplus. The surplus is not
 * parsed, so nothing inside it reports.
 */
describe("the side's surplus is one problem", () => {
  /** The side's surplus node of `side`, asserted to hold nothing. */
  function surplusOf(side: string) {
    const exprs = exprsOf(side);
    assert.equal(exprs.length, 2, "the side's expression and its surplus");
    const surplus = exprs[1];
    if (surplus.kind !== "errorExpr") assert.fail(`expected an error node, got ${surplus.kind}`);
    assert.equal(surplus.expr, undefined, "the surplus holds nothing");
    assert.equal(surplus.trailing, undefined, "the surplus holds nothing");
    return surplus;
  }

  test("1 1 1: the tiles after the side's expression are one problem over them", () => {
    assert.deepEqual(diagnose("1 1 1"), ["UnexpectedExpressionAfterExpression@1-3"]);
    assert.deepEqual(surplusOf("1 1 1").span, { from: 1, to: 3 });
  });

  test("a surplus starting at a stray tile has its code, to the end of the side", () => {
    assert.deepEqual(diagnose("1 ) 1"), ["UnexpectedControlFlowInExpression@1-3"]);
    assert.deepEqual(diagnose("1 ) + 1"), ["UnexpectedControlFlowInExpression@1-4"]);
    assert.deepEqual(diagnose("1 )"), ["UnexpectedControlFlowInExpression@1-2"]);
    assert.deepEqual(diagnose("!collect ) 1 1"), ["UnexpectedControlFlowInExpression@1-4"]);
    assert.deepEqual(diagnose("!beep ( 1 ) + 1 ) immediately"), ["UnexpectedControlFlowInExpression@6-8"]);
  });

  test("1 !beep 1: a surplus starting at a statement-level call has the code of an unexpected call", () => {
    assert.deepEqual(diagnose("1 !beep 1"), ["UnexpectedActionCallAfterExpression@1-3"]);
    // Parsed, the call's lone word would report its missing value while
    // parsing, beside the tree.
    assert.deepEqual(diagnose("1 !beep duration"), ["UnexpectedActionCallAfterExpression@1-3"]);
  });

  test("nothing inside the surplus reports: a group, an assignment, a missing operand, a type problem", () => {
    // Parsed, `1 ( )` would add the group's missing expression, `1 1 = 1` the
    // target that takes no assignment, `1 1 +` the missing operand and
    // `1 1 + $Spot` the operator no overload takes.
    assert.deepEqual(diagnose("1 ( )"), ["UnexpectedExpressionAfterExpression@1-3"]);
    // Parsed, the group would report that it does not close.
    assert.deepEqual(diagnose("1 ( 1"), ["UnexpectedExpressionAfterExpression@1-3"]);
    assert.deepEqual(diagnose("1 1 = 1"), ["UnexpectedExpressionAfterExpression@1-4"]);
    assert.deepEqual(diagnose("1 1 +"), ["UnexpectedExpressionAfterExpression@1-3"]);
    assert.deepEqual(diagnose("1 1 + $Spot"), ["UnexpectedExpressionAfterExpression@1-4"]);
    surplusOf("1 ( )");
    surplusOf("1 1 = 1");
  });

  test("a problem inside the side's expression reports beside the surplus", () => {
    assert.deepEqual(diagnose("( ) 1 )"), [
      "ExpectedExpressionInSubExpr@1-1",
      "UnexpectedExpressionAfterExpression@2-4",
    ]);
    assert.deepEqual(diagnose("!beep immediately 1 + immediately 1"), [
      "ExpectedExpressionInSubExpr@4-4",
      "UnexpectedTokenKindInExpression@4-6",
    ]);
  });

  test("a stray tile at the start of the side is at an operand position and holds the operand after it", () => {
    assert.deepEqual(diagnose(") 1"), ["UnexpectedControlFlowInExpression@0-1"]);
    assert.deepEqual(diagnose("* 1"), ["UnexpectedOperatorInExpression@0-1"]);
    assert.equal(exprsOf(") 1").length, 1);
  });
});

/**
 * The property of this file's rules, over clean expression sides with no call
 * and no group: one stray tile inserted at any position -- a closing
 * parenthesis, an infix operator or a word no call on the side takes --
 * reports exactly one parse diagnostic. Calls and groups lie outside it: a
 * stray tile can close a call or pair with a group, and what follows then
 * reports on its own; those sides are pinned with their counts below.
 */
describe("one stray tile inserted into a clean expression reports once", () => {
  const clean = [
    "1",
    "1 + 1",
    "not 1",
    "1 + 1 * 1",
    "$number = 1",
    "$Spot .Spot.x + 1",
    "neg 1 + 1",
    "1 == 1",
    "$number = 1 + 1",
    "not 1 == 1",
  ];

  test("in a clean expression with no call and no group, at every position, each of a closing parenthesis, an infix operator and an alien word", () => {
    const counterexamples: string[] = [];
    for (const side of clean) {
      const tokens = side.split(" ");
      for (const stray of [")", "*", "loudly"]) {
        for (let at = 0; at <= tokens.length; at++) {
          const mutated = [...tokens.slice(0, at), stray, ...tokens.slice(at)].join(" ");
          // A comparison stands on a WHEN side.
          const on: On = side.includes("==") ? "when" : "do";
          const result = check(mutated, on);
          const parsed = on === "when" ? result.whenParseResult : result.doParseResult;
          if (parsed.diags.size() !== 1) counterexamples.push(`${mutated}: ${diagnose(mutated, on).join(", ")}`);
        }
      }
    }
    assert.deepEqual(counterexamples, []);
  });

  test("outside the domain: a stray tile in a call or a group, pinned with its count", () => {
    // `!collect ) 1 1`: the stray tile ends the call and starts the side's
    // surplus, one problem.
    assert.deepEqual(diagnose("!collect ) 1 1"), ["UnexpectedControlFlowInExpression@1-4"]);
    // `( ) 1 )`: the first parenthesis pairs with the second, so the group is
    // empty and closes; the `1` starts the side's surplus. Two problems.
    assert.deepEqual(diagnose("( ) 1 )"), [
      "ExpectedExpressionInSubExpr@1-1",
      "UnexpectedExpressionAfterExpression@2-4",
    ]);
    // `!beep ( 1 ) + 1 ) immediately`: the group closes at its pair, the sum
    // is beep's value, and the stray parenthesis ends the call and starts the
    // side's surplus.
    assert.deepEqual(diagnose("!beep ( 1 ) + 1 ) immediately"), ["UnexpectedControlFlowInExpression@6-8"]);
    // `) !beep 1`: a stray tile at the start of the side holds nothing (a call
    // tile begins no operand), and the call starts the side's surplus.
    assert.deepEqual(diagnose(") !beep 1"), [
      "UnexpectedControlFlowInExpression@0-1",
      "UnexpectedActionCallAfterExpression@1-3",
    ]);
  });
});
