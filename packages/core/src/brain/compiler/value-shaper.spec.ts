/**
 * A value-producing shaper in a rule: how it parses, types and reports, as the
 * editor's check (`parseRule`) and the build read it. It binds postfix to the
 * operand directly before it, as an accessor does, tighter than any operator,
 * so `src < par smooth` is `src < smooth(par)`; an argument value of a sensor
 * or a shaper ends at it, as at a comparison, and it reads the outermost call
 * that value closes. Its arguments parse by the one call parser. It reads its
 * operand as an argument slot takes a value: as it is, or by a registered
 * conversion, the nil literal fitting; a bit reader takes any operand. Its
 * type is its output type. "Value Shapers" of `docs/devs/call-spec-matching.md`
 * states the rule.
 *
 * The tiles are those of the shaper-chain fixture (`../__fixtures__/shaper-chain.ts`,
 * whose header lists them), with the number literals `1`, `2`, `3` and `5`,
 * the nil literal `nil`, core's operators `+`, `<` and `not`, and the
 * parentheses.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import { CoreControlFlowId, type IBrainTileDef, mkControlFlowTileId, mkOperatorTileId } from "@wendoo/core/brain";
import { __test__buildAppendSpine } from "@wendoo/core/brain/__test__";
import {
  type BrainBuildDiagnostic,
  callSpanOf,
  type DiagCode,
  type Expr,
  ParseDiagCode,
  parseBrainTiles,
  parseBrainTilesOpenEnd,
  parseRule,
  TypeDiagCode,
  whenExprResultType,
} from "@wendoo/core/brain/compiler";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreOpId, CoreTypeIds, type TypeId } from "@wendoo/core/runtime";
import { createShaperChainFixture, type ShaperChainFixture } from "../__fixtures__/shaper-chain";

let fixture: ShaperChainFixture;
let named: Record<string, IBrainTileDef>;

before(() => {
  fixture = createShaperChainFixture();
  const services = fixture.services;
  const core = (tileId: string): IBrainTileDef => {
    const tile = services.edit.tiles.get(tileId);
    assert.ok(tile, `core tile ${tileId}`);
    return tile;
  };
  const number = (value: number) => new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, services);
  named = {
    ...fixture.tiles,
    "1": number(1),
    "2": number(2),
    "3": number(3),
    "5": number(5),
    nil: new BrainTileLiteralDef(CoreTypeIds.Nil, undefined, {}, services),
    "+": core(mkOperatorTileId(CoreOpId.Add)),
    "<": core(mkOperatorTileId(CoreOpId.LessThan)),
    not: core(mkOperatorTileId(CoreOpId.Not)),
    "(": core(mkControlFlowTileId(CoreControlFlowId.OpenParen)),
    ")": core(mkControlFlowTileId(CoreControlFlowId.CloseParen)),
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

/** The parse of `side` with its end closed. */
function parse(side: string) {
  const { services } = fixture;
  return parseBrainTiles(
    List.from(tiles(side)),
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
}

/** The parse of `side` with its end open. */
function parseOpen(side: string) {
  const { services } = fixture;
  return parseBrainTilesOpenEnd(
    List.from(tiles(side)),
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
}

/** A tree as a compact term: `name(children)` for calls, shapers with their operand first. */
function term(expr: Expr): string {
  switch (expr.kind) {
    case "shaper":
    case "sensor":
    case "actuator": {
      const args = [...expr.anons.toArray(), ...expr.parameters.toArray(), ...expr.modifiers.toArray()]
        .sort((a, b) => a.at - b.at)
        .map((slot) => term(slot.expr));
      if (expr.kind === "shaper") return `${expr.tileDef.shaperId}(${[term(expr.signal), ...args].join(", ")})`;
      const id = expr.kind === "sensor" ? expr.tileDef.sensorId : expr.tileDef.actuatorId;
      return args.length === 0 ? id : `${id}(${args.join(", ")})`;
    }
    case "literal":
      return expr.tileDef.valueType === CoreTypeIds.Nil ? "nil" : String(expr.tileDef.value);
    case "parameter":
      return expr.value === undefined ? "by" : `by ${term(expr.value)}`;
    case "binaryOp":
      return `(${term(expr.left)} ${expr.operator.op.id} ${term(expr.right)})`;
    case "unaryOp":
      return `${expr.operator.op.id}(${term(expr.operand)})`;
    case "errorExpr":
      return `error:${ParseDiagCode[expr.code]}${expr.expr === undefined ? "" : `[${term(expr.expr)}]`}`;
    default:
      return expr.kind;
  }
}

/** The first entry of `side`'s parse as a term, asserting the side parses with no surplus. */
function tree(side: string): string {
  const exprs = parse(side).exprs;
  assert.equal(exprs.size(), 1, `${side} parses with no surplus`);
  return term(exprs.get(0));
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

/** The name of a parse or type diagnostic code. */
function codeName(code: DiagCode): string {
  return ParseDiagCode[code as ParseDiagCode] ?? TypeDiagCode[code as TypeDiagCode] ?? String(code);
}

/** Every parse and type diagnostic the editor's check gives the rule, as `Code@from-to` (type ones `Code`), sorted. */
function editorDiags(when: string, doSide: string): string[] {
  const result = check(when, doSide);
  const parsed = [...result.whenParseResult.diags.toArray(), ...result.doParseResult.diags.toArray()].map(
    (d) => `${codeName(d.code)}@${d.span.from}-${d.span.to}`
  );
  const typed = result.typeInfo.diags.toArray().map((d) => codeName(d.code));
  return [...parsed, ...typed].sort();
}

/** The parse and type diagnostics of the build of the rule, as codes with their severity, sorted. */
function buildDiags(when: string, doSide: string): string[] {
  const { built } = fixture.build([[{ when: tiles(when), do: tiles(doSide) }]]);
  return built.diagnostics
    .toArray()
    .filter((d: BrainBuildDiagnostic) => d.code < 3000)
    .map((d) => `${codeName(d.code)}/${d.severity}`)
    .sort();
}

/**
 * Assert that the editor's check reports `expected` for the rule, and that the
 * build reports the same parse and type diagnostics, code for code.
 */
function assertAgree(when: string, doSide: string, expected: string[]): void {
  const editor = editorDiags(when, doSide);
  assert.deepEqual(editor, [...expected].sort(), `the editor's check of WHEN ${when} DO ${doSide}`);
  const build = buildDiags(when, doSide).map((entry) => entry.split("/")[0]);
  assert.deepEqual(
    build,
    editor.map((entry) => entry.split("@")[0]).sort(),
    `the build of WHEN ${when} DO ${doSide} reports what the editor does`
  );
}

/** The type that inference gives the root of `when`'s parse in the editor's check, and whether it failed. */
function rootType(when: string): { inferred: TypeId | undefined; failed: boolean } {
  const result = check(when, "rec");
  const info = result.typeInfo.typeEnv.get(result.whenParseResult.exprs.get(0).nodeId);
  return { inferred: info?.inferred, failed: info?.failed === true };
}

/** The WHEN-result type of `when`'s parse, as the parser's reader (`whenExprResultType`) gives it. */
function whenResult(when: string): TypeId | undefined {
  const { services } = fixture;
  return whenExprResultType(parse(when).exprs.get(0), services.shared.conversions, services.runtime.types);
}

describe("a value-producing shaper binds to the operand directly before it", () => {
  test("tighter than any operator, under a prefix operator and on a right operand", () => {
    assert.equal(tree("src < par smooth"), "(src lt smooth(par))");
    assert.equal(tree("src + par smooth"), "(src add smooth(par))");
    assert.equal(tree("not src smooth"), "not(smooth(src))");
  });

  test("a closed group is the operand it reads", () => {
    assert.equal(tree("( src + par ) smooth"), "smooth((src add par))");
  });

  test("shapers stack, each reading the one before it", () => {
    assert.equal(tree("src smooth big"), "big(smooth(src))");
    assert.equal(tree("src plus 1 big by 5"), "big(plus(src, 1), by 5)");
  });

  test("its node spans its operand and its call, a group's opening parenthesis included; the call span is its own", () => {
    const shaped = parse("src < par smooth").exprs.get(0);
    assert.ok(shaped.kind === "binaryOp" && shaped.right.kind === "shaper");
    assert.deepEqual(shaped.right.span, { from: 2, to: 4 });
    assert.deepEqual(callSpanOf(shaped.right), { from: 3, to: 4 });
    const grouped = parse("( src + par ) plus 2").exprs.get(0);
    assert.ok(grouped.kind === "shaper");
    assert.deepEqual(grouped.span, { from: 0, to: 7 });
    assert.deepEqual(callSpanOf(grouped), { from: 5, to: 7 });
  });
});

describe("after an argument value it reads the outermost call that value ends", () => {
  test("a sensor's argument value ends at it, as at a comparison", () => {
    assert.equal(tree("sens 5 smooth"), "smooth(sens(5))");
    assert.equal(tree("sens 5 + 1 smooth"), "smooth(sens((5 add 1)))");
    assert.equal(tree("sens sens 5 smooth"), "smooth(sens(sens(5)))");
  });

  test("so does a shaper's", () => {
    assert.equal(tree("src plus 1 smooth"), "smooth(plus(src, 1))");
  });

  test("inside a group an ordinary expression stands", () => {
    assert.equal(tree("sens ( 5 smooth )"), "sens(smooth(5))");
  });

  test("an actuator's argument value is an ordinary expression: the shaper reads the operand before it", () => {
    assert.equal(tree("set src smooth"), "set(smooth(src))");
    assert.equal(tree("set 1 + src smooth"), "set((1 add smooth(src)))");
    assert.equal(tree("set sens 3 smooth"), "set(smooth(sens(3)))");
  });
});

describe("its arguments parse by the one call parser", () => {
  test("arithmetic values and its parameter words", () => {
    assert.equal(tree("src plus 1 + 2 by 5"), "plus(src, (1 add 2), by 5)");
  });

  test("a word it names is left to it from inside its bare value", () => {
    assert.equal(tree("src plus 1 + by 2"), "plus(src, (1 add error:ExpectedExpressionInSubExpr), by 2)");
    assertAgree("src plus 1 + by 2", "rec", ["ExpectedExpressionInSubExpr@4-4"]);
  });

  test("an argument value of the type it does not take is reported as a sensor's is", () => {
    assertAgree("src plus pos", "rec", ["DataTypeMismatch"]);
  });
});

describe("beside the trailing chain", () => {
  test("the chain follows the side's first expression, a value shaper in it included", () => {
    assert.equal(tree("src smooth once"), "once(smooth(src))");
    assert.equal(tree("src < par smooth once"), "once((src lt smooth(par)))");
    assertAgree("src smooth once", "rec", []);
  });

  test("a value shaper after the chain starts the side's surplus", () => {
    assertAgree("src once bitNumber", "rec", ["ValueShaperAfterChain@2-3"]);
    assertAgree("src once smooth inv", "rec", ["ValueShaperAfterChain@2-4"]);
    assertAgree("src", "set once smooth", ["TilePlacementSideMismatch@1-2", "ValueShaperAfterChain@2-3"]);
    assert.deepEqual(buildDiags("src once bitNumber", "rec"), ["ValueShaperAfterChain/warning"]);
  });
});

describe("where it has nothing to read, it is a stray tile", () => {
  test("where an operand would stand", () => {
    assertAgree("smooth", "rec", ["ShaperWithoutSignal@0-1"]);
    assertAgree("src + smooth", "rec", ["ShaperWithoutSignal@2-3"]);
    assertAgree("sens 5 + smooth", "rec", ["ShaperWithoutSignal@3-4"]);
  });

  test("right after an actuator's call, which has no result, over the surplus it starts", () => {
    assertAgree("src", "set smooth", ["ShaperWithoutSignal@1-2"]);
    assertAgree("src", "rec smooth 1", ["ShaperWithoutSignal@1-3"]);
    assert.equal(term(parse("set smooth").exprs.get(1)), "error:ShaperWithoutSignal");
    assert.deepEqual(buildDiags("src", "set smooth"), ["ShaperWithoutSignal/warning"]);
  });
});

describe("its type, and how it reads its operand", () => {
  test("its type is its output type", () => {
    assert.deepEqual(rootType("src smooth"), { inferred: CoreTypeIds.Number, failed: false });
    assert.deepEqual(rootType("src big"), { inferred: CoreTypeIds.Boolean, failed: false });
    assert.deepEqual(rootType("src bitNumber"), { inferred: CoreTypeIds.Number, failed: false });
  });

  test("an operand a registered conversion reaches converts, recorded on the operand and reported as info", () => {
    assertAgree("src big smooth", "rec", ["DataTypeConverted"]);
    const result = check("src big smooth", "rec");
    const root = result.whenParseResult.exprs.get(0);
    assert.ok(root.kind === "shaper");
    assert.ok(result.typeInfo.typeEnv.get(root.signal.nodeId)?.conversion !== undefined, "the conversion is recorded");
    assert.equal(result.typeInfo.diags.get(0).nodeId, root.signal.nodeId);
  });

  test("the nil literal fits, and an operand of its input type needs nothing", () => {
    assertAgree("nil smooth", "rec", []);
    assertAgree("src smooth", "rec", []);
  });

  test("an operand it cannot read: one DataTypeMismatch with the types, and nothing reported above it", () => {
    assertAgree("pos smooth + 1", "rec", ["DataTypeMismatch"]);
    const result = check("pos smooth", "rec");
    const diag = result.typeInfo.diags.get(0);
    assert.equal(diag.nodeId, result.whenParseResult.exprs.get(0).nodeId, "reported on the shaper");
    assert.deepEqual(diag.params?.expectedTypeIds?.toArray(), [CoreTypeIds.Number]);
    assert.deepEqual(diag.params?.actualTypeIds?.toArray(), [fixture.pointTypeId]);
    assert.equal(rootType("pos smooth").failed, true);
  });

  test("a bit reader takes an operand of any type and converts nothing", () => {
    assertAgree("pos bitNumber", "rec", []);
    assertAgree("src big bitNumber", "rec", []);
  });

  test("over an operand of the failed type it has the failed type and reports nothing", () => {
    assertAgree("( pos + 1 ) smooth", "rec", ["NoOverloadForBinaryOp"]);
    assert.equal(rootType("( pos + 1 ) smooth").failed, true);
    assertAgree("( pos + 1 ) bitNumber", "rec", ["NoOverloadForBinaryOp"]);
    assert.equal(rootType("( pos + 1 ) bitNumber").failed, true);
  });

  test("the parser's reader and type inference read one rule", () => {
    // `whenExprResultType` reads the tree as the parser and the picker do;
    // the editor's check infers the same type, or the failed type where the
    // reader has none.
    for (const side of [
      "src smooth",
      "src big",
      "src big smooth",
      "nil smooth",
      "pos bitNumber",
      "pos smooth",
      "( pos + 1 ) smooth",
      "( pos + 1 ) bitNumber",
    ]) {
      const { inferred, failed } = rootType(side);
      assert.equal(whenResult(side), failed ? undefined : inferred, `WHEN ${side}`);
    }
  });
});

describe("the WHEN result", () => {
  test("is the output of a value shaper that ends the WHEN side, a chain after it included", () => {
    assert.equal(whenResult("src big"), CoreTypeIds.Boolean);
    assert.equal(whenResult("src big once"), CoreTypeIds.Boolean);
    assert.equal(whenResult("pos bitNumber once"), CoreTypeIds.Number);
  });

  test("a DO-side consumer is judged by that type", () => {
    assertAgree("pos bitNumber", "needNum", []);
    assertAgree("pos bitNumber", "needPoint", ["TileWhenResultUnavailable@0-1"]);
  });
});

describe("the open-end parse of a side that holds a value shaper", () => {
  test("its call waits for a tile as any call does", () => {
    const open = parseOpen("src big by");
    assert.equal(open.exprs.size(), 1);
    assert.equal(term(open.exprs.get(0)), "big(src, by)");
  });

  test("its result stands at an expression root, where an operator may read it", () => {
    const spine = __test__buildAppendSpine(parseOpen("src smooth").exprs.get(0));
    assert.equal(spine.levels.get(0).kind, "expressionRoot");
    assert.equal(spine.leaf.kind === "callEnd" && spine.leaf.call.call.kind, "shaper");
  });

  test("an operand missing at the end of its bare value is the hole a later tile fills", () => {
    const open = parseOpen("src plus 1 +");
    assert.equal(term(open.exprs.get(0)), "plus(src, (1 add error:ExpectedExpressionInSubExpr))");
    assert.equal(__test__buildAppendSpine(open.exprs.get(0)).leaf.kind, "hole");
  });

  test("a value shaper after the chain is the side's surplus, as with the end closed", () => {
    const open = parseOpen("src once smooth");
    assert.equal(open.exprs.size(), 2);
    assert.equal(term(open.exprs.get(1)), "error:ValueShaperAfterChain");
  });
});
