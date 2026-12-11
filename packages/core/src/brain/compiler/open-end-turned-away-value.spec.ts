/**
 * The value an open-end parse holds in the side's surplus ("Open-End
 * Parsing" of `docs/devs/call-spec-matching.md`).
 *
 * Where the side's surplus starts with a bare value an anonymous argument's
 * tier turned away ("Typed Bare Values") and that value runs to the end of
 * the tiles, `parseBrainTilesOpenEnd` makes the surplus node hold the value
 * (`expr`) and marks it `turnedAway`; the node's span starts where the
 * value's tiles start, its groups' opening parentheses included. The node reports its own diagnostic alone, the one the parse with
 * its end closed reports, and nothing from inside the value. A value that
 * does not run to the end is closed and the node holds nothing. The parse
 * with its end closed never holds a value in its surplus.
 *
 * The sides are on the usage corpus (`__test__usageCorpus`): `place` takes a
 * `Glyph`, `Piece` or `Plan` in one choice and a number; `score` a number and
 * a `Seat`; `nearest` is a sensor of `Piece` taking a `Glyph`, `Piece` or
 * `Plan`. `I` is an inline sensor of `score`'s spec, of a number.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainActionTileDef,
  type IBrainTileDef,
  mkControlFlowTileId,
  mkOperatorTileId,
} from "@wendoo/core/brain";
import { type Expr, type ParseResult, parseBrainTiles, parseBrainTilesOpenEnd } from "@wendoo/core/brain/compiler";
import { __test__usageCorpus as corpus, __test__grammar as grammar } from "@wendoo/core/brain/compiler/__test__";
import { trialPlacement } from "@wendoo/core/brain/language-service";
import { CoreOpId } from "@wendoo/core/runtime";

type ErrorExpr = Extract<Expr, { kind: "errorExpr" }>;

/**
 * A tree as a string of kinds, spans, tiles and marks, node ids left out: two
 * trees are the same when their strings are.
 */
function shape(expr: Expr | undefined): string {
  return JSON.stringify(expr, (key, value) => {
    if (key === "nodeId" || key === "message") return undefined;
    if (key === "tileDef" || key === "operator" || key === "accessor") return (value as { tileId: string }).tileId;
    if (value !== null && typeof value === "object" && typeof value.toArray === "function") return value.toArray();
    return value;
  });
}

describe("the open-end parse holds a value its tier turned away in the side's surplus", () => {
  let services: BrainServices;
  let tile: (name: string) => IBrainTileDef;
  let I: IBrainActionTileDef;

  before(() => {
    services = createWendooEnvironment({ modules: [coreModule(), corpus.module()] }).brainServices;
    const catalog = services.edit.tiles;
    const harness = grammar.createHarness(services, { firstFnId: 53000 });
    const score = catalog.get("tile.actuator->corpus.score") as IBrainActionTileDef;
    I = harness.mkSensor(score.action.callDef.callSpec, true);
    tile = (name) => {
      if (name === "(") return catalog.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
      if (name === ")") return catalog.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
      if (name === "+") return catalog.get(mkOperatorTileId(CoreOpId.Add))!;
      if (name === "I") return I;
      if (name === "1" || name === "2") return corpus.valueTile(catalog, "number", "literal");
      if (name.startsWith("$")) return corpus.valueTile(catalog, name.slice(1), "variable");
      if (name.startsWith(".")) {
        const [, struct, field] = name.split(".");
        return catalog.get(`tile.accessor->struct:<${struct}>->${field}`)!;
      }
      const found =
        catalog.get(`tile.actuator->corpus.${name}`) ??
        catalog.get(`tile.sensor->corpus.${name}`) ??
        catalog.get(`tile.modifier->corpus.${name}`);
      assert.ok(found, name);
      return found;
    };
  });

  const parse = (names: string[], openEnd: boolean): ParseResult =>
    (openEnd ? parseBrainTilesOpenEnd : parseBrainTiles)(
      List.from(names.map(tile)),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

  /** The side's surplus node of `result`, the parse's second entry. */
  const surplusOf = (result: ParseResult): ErrorExpr => {
    assert.equal(result.exprs.size(), 2, "the side ends in a surplus");
    const surplus = result.exprs.get(1);
    assert.equal(surplus.kind, "errorExpr");
    return surplus as ErrorExpr;
  };

  /** The diagnostics of `result` as `<code>@<from>-<to>`. */
  const diags = (result: ParseResult): string[] =>
    result.diags.toArray().map((d) => `${d.code}@${d.span.from}-${d.span.to}`);

  /**
   * The four sides a tier turns a value away on, the value's start, the kind
   * and span of the value held, and the diagnostics both parses report.
   */
  const sides: { names: string[]; start: number; held: string; diags: string[] }[] = [
    // `$Piece`'s tier is the struct choice, which `$Glyph` took.
    { names: ["place", "$Glyph", "$Piece"], start: 2, held: "variable@2-3", diags: ["1003@2-3"] },
    { names: ["place", "$Phase", "$Plan"], start: 2, held: "variable@2-3", diags: ["1003@2-3"] },
    // The surplus starts where the group starts; the group's expression is held.
    { names: ["place", "$Glyph", "(", "$Piece", ")"], start: 2, held: "variable@3-4", diags: ["1003@2-5"] },
    // Two readers deep: `.owner` makes a `Seat`, whose argument `$Seat` took.
    { names: ["score", "$Seat", "$Piece", ".Piece.owner"], start: 2, held: "fieldAccess@2-4", diags: ["1003@2-4"] },
  ];

  for (const side of sides) {
    test(`[${side.names.join(" ")}] holds the value starting at ${side.start}; the default parse holds nothing`, () => {
      const opened = parse(side.names, true);
      const surplus = surplusOf(opened);
      assert.equal(surplus.turnedAway, true);
      assert.equal(surplus.span.from, side.start);
      assert.equal(surplus.span.to, side.names.length);
      const held = surplus.expr;
      assert.ok(held !== undefined && held.kind !== "empty");
      assert.equal(`${held.kind}@${held.span.from}-${held.span.to}`, side.held);
      const closed = parse(side.names, false);
      const closedSurplus = surplusOf(closed);
      assert.equal(closedSurplus.turnedAway, undefined);
      assert.equal(closedSurplus.expr, undefined);
      assert.equal(shape(closed.exprs.get(0)), shape(opened.exprs.get(0)));
      assert.deepEqual(diags(opened), side.diags);
      assert.deepEqual(diags(closed), side.diags);
    });
  }

  test("on a WHEN side in a group, the value its call turns away is held; the group ended at it", () => {
    // `I` takes `1` into its number argument; the second number's tier is
    // that argument, so `I` turns it away and the group ends there.
    const opened = parse(["(", "I", "1", "2"], true);
    const surplus = surplusOf(opened);
    assert.equal(surplus.turnedAway, true);
    assert.equal(surplus.span.from, 3);
    assert.equal(opened.exprs.get(0).unclosedAtTile, true);
    assert.equal(surplusOf(parse(["(", "I", "1", "2"], false)).expr, undefined);
  });

  test("a value that does not run to the end of the tiles is closed: the surplus holds nothing", () => {
    const opened = parse(["place", "$Glyph", "$Piece", "1"], true);
    const surplus = surplusOf(opened);
    assert.equal(surplus.turnedAway, undefined);
    assert.equal(surplus.expr, undefined);
    assert.deepEqual(diags(opened), ["1003@2-4"]);
  });

  test("a surplus no tier turned a value away at holds nothing", () => {
    // `nearest`'s struct choice took `$Glyph`; its bag item is matched and
    // asks nothing of `$Piece`, and the group has no call around it.
    const opened = parse(["(", "nearest", "$Glyph", "$Piece"], true);
    const surplus = surplusOf(opened);
    assert.equal(surplus.turnedAway, undefined);
    assert.equal(surplus.expr, undefined);
  });

  test("a held value that holds an error node of its own reports only the surplus node's diagnostic", () => {
    // `nearest (`: the sensor's value is an empty group whose operand is
    // missing, an error node inside the held value.
    const names = ["place", "$Glyph", "nearest", "("];
    const opened = parse(names, true);
    const surplus = surplusOf(opened);
    assert.equal(surplus.turnedAway, true);
    assert.equal(surplus.expr?.kind, "sensor");
    assert.match(shape(surplus.expr), /"kind":"errorExpr"/);
    assert.deepEqual(diags(opened), diags(parse(names, false)));
    assert.deepEqual(diags(opened), ["1002@2-4"]);
  });

  describe("a value two calls turn away", () => {
    // In `score I 1 V`, `I` takes `1`; at V it asks its `Seat` argument,
    // which turns a number away, and ends; `score` takes `I` as its number
    // and asks its own `Seat` argument at V, which turns it away too. `I`
    // parses V as a sensor's argument value, `score` as an actuator's.
    const values: string[][] = [["2"], ["2", "+", "1"], ["(", "2", ")"]];
    for (const value of values) {
      test(`[score I 1 ${value.join(" ")}] holds the same tree as the inner call alone turns away`, () => {
        const nested = surplusOf(parse(["score", "I", "1", ...value], true));
        assert.equal(nested.turnedAway, true);
        assert.equal(nested.span.from, 3);
        // In a group with no call around `I`, `I` alone turns V away, at the same tile.
        const inner = surplusOf(parse(["(", "I", "1", ...value], true));
        assert.equal(inner.turnedAway, true);
        assert.equal(shape(nested.expr), shape(inner.expr));
      });
    }
  });

  test("a trial of a word after a held sensor call names that call and shows a problem", () => {
    // The trial reads the held value's call as the candidate's; the surplus
    // makes the trial show a problem, which every reader of a trial tests.
    const before = List.from(["place", "$Glyph", "nearest"].map(tile));
    const trial = trialPlacement(before, tile("above"), services.shared.conversions, services.runtime.types);
    assert.equal(trial.call, 2);
    assert.equal(trial.holdsProblem, true);
  });
});
