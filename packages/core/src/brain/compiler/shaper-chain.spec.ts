/**
 * The trailing chain of a side: how it parses, types and reports, as the
 * editor's check (`parseRule`) and the build read it. A chain is taken after
 * the side's first expression, at the top of the side only: while the next
 * tile is a shaper that reads and produces a bit, its call is parsed and wraps
 * what stands before it, so `src once gate 2` is `gate(once(src), 2)`. A
 * bit shaper anywhere else is a stray tile (`ShaperWithoutSignal`) or the
 * start of a group's surplus (`ShaperOutsideChain`), and a value shaper after
 * the chain starts the side's surplus (`ValueShaperAfterChain`), warnings as
 * those tiles' reports are; on a DO side the chain is taken too, and the
 * placement check is its one report. "The Trailing Chain" of
 * `docs/devs/call-spec-matching.md` states the rule.
 *
 * The tiles are those of the shaper-chain fixture (`../__fixtures__/shaper-chain.ts`,
 * whose header lists them), with the number literals `1`, `2` and `5`, the
 * operators `+`, `<`, `and` and `not`, and the parentheses.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List, type ReadonlyList } from "@wendoo/core";
import {
  CoreControlFlowId,
  type IBrainTileDef,
  mkControlFlowTileId,
  mkOperatorTileId,
  RuleSide,
} from "@wendoo/core/brain";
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
  providersSeenAt,
  ruleSideSurroundings,
  TypeDiagCode,
  whenExprResultType,
} from "@wendoo/core/brain/compiler";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreOpId, CoreTypeIds } from "@wendoo/core/runtime";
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
  named = {
    ...fixture.tiles,
    "1": new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services),
    "2": new BrainTileLiteralDef(CoreTypeIds.Number, 2, {}, services),
    "5": new BrainTileLiteralDef(CoreTypeIds.Number, 5, {}, services),
    "+": core(mkOperatorTileId(CoreOpId.Add)),
    "<": core(mkOperatorTileId(CoreOpId.LessThan)),
    and: core(mkOperatorTileId(CoreOpId.And)),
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

/** A tree as a compact term: `kind(children)` for the nodes a chain test reads. */
function term(expr: Expr): string {
  switch (expr.kind) {
    case "shaper": {
      const args = [...expr.anons.toArray(), ...expr.parameters.toArray(), ...expr.modifiers.toArray()]
        .sort((a, b) => a.at - b.at)
        .map((slot) => term(slot.expr));
      return `${expr.tileDef.shaperId}(${[term(expr.signal), ...args].join(", ")})`;
    }
    case "sensor":
      return expr.tileDef.sensorId;
    case "actuator":
      return expr.tileDef.actuatorId;
    case "literal":
      return String(expr.tileDef.value);
    case "output":
      return expr.tileDef.outputName;
    case "parameter":
      return expr.value === undefined ? "by" : `by ${term(expr.value)}`;
    case "modifier":
      return "strict";
    case "binaryOp":
      return `(${term(expr.left)} ${expr.operator.op.id} ${term(expr.right)})`;
    case "errorExpr":
      return `error:${ParseDiagCode[expr.code]}${expr.expr === undefined ? "" : `[${term(expr.expr)}]`}`;
    default:
      return expr.kind;
  }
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

/** The name of a parse or type diagnostic code. */
function codeName(code: DiagCode): string {
  return ParseDiagCode[code as ParseDiagCode] ?? TypeDiagCode[code as TypeDiagCode] ?? String(code);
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

describe("a chain parses as one tree, the first entry of the side's parse", () => {
  test("each shaper wraps what stands before it", () => {
    assert.equal(term(parse("src once").exprs.get(0)), "once(src)");
    assert.equal(term(parse("src once inv gate 2").exprs.get(0)), "gate(inv(once(src)), 2)");
    assert.equal(parse("src once inv").exprs.size(), 1);
  });

  test("a chain follows whatever expression comes first", () => {
    assert.equal(term(parse("src + 1 once").exprs.get(0)), "once((src add 1))");
    assert.equal(term(parse("( src ) once").exprs.get(0)), "once(src)");
    assert.equal(term(parse("src and par once").exprs.get(0)), "once((src and par))");
  });

  test("a shaper reads the whole expression before it, where `not` reads only the operand after it", () => {
    // `not` binds tighter than any infix operator, so `not src < 1` compares
    // `not src`; `invert` after `src < 1` reads the comparison.
    assert.equal(term(parse("not src < 1").exprs.get(0)), "(unaryOp lt 1)");
    assert.equal(term(parse("src < 1 invert").exprs.get(0)), "invert((src lt 1))");
  });

  test("a call or a value before a shaper ends at it", () => {
    // `gate` takes an optional bare number: `2` is its, and `once` ends it.
    assert.equal(term(parse("src gate 2 once").exprs.get(0)), "once(gate(src, 2))");
    assert.equal(term(parse("src gate 2 + 1 once").exprs.get(0)), "once(gate(src, (2 add 1)))");
  });

  test("a shaper's arguments parse by the call parser, its words left to it", () => {
    assert.equal(term(parse("src gate 5 by 2 strict").exprs.get(0)), "gate(src, 5, by 2, strict)");
    // In the bare value `1 +`, `by` is `gate`'s word: the operand is missing and `by` is left to the call.
    const side = parse("src gate 1 + by 2");
    assert.equal(term(side.exprs.get(0)), "gate(src, (1 add error:ExpectedExpressionInSubExpr), by 2)");
  });

  test("the shaper node spans its signal and its call; the call span is the shaper's own tiles", () => {
    const root = parse("src + 1 gate 2").exprs.get(0);
    assert.equal(root.kind, "shaper");
    assert.deepEqual(root.kind === "shaper" && root.span, { from: 0, to: 5 });
    assert.deepEqual(root.kind === "shaper" && callSpanOf(root), { from: 3, to: 5 });
  });

  test("after the chain every further tile is the side's surplus", () => {
    const side = parse("src once 5 inv");
    assert.equal(side.exprs.size(), 2);
    assert.equal(term(side.exprs.get(0)), "once(src)");
    assert.deepEqual(
      side.diags.toArray().map((d) => [d.code, d.span.from, d.span.to]),
      [[ParseDiagCode.UnexpectedExpressionAfterExpression, 2, 4]]
    );
  });
});

describe("what a shaper reports where it stands, the editor and the build agreeing", () => {
  test("with nothing before it to read: a stray tile", () => {
    assertAgree("once", "rec", ["ShaperWithoutSignal@0-1"]);
    assertAgree("not once", "rec", ["ShaperWithoutSignal@1-2"]);
    assertAgree("src and once", "rec", ["ShaperWithoutSignal@2-3"]);
    assertAgree("src gate 1 + once", "rec", ["ShaperWithoutSignal@4-5"]);
    assert.equal(term(parse("once src").exprs.get(0)), "error:ShaperWithoutSignal[src]");
  });

  test("after a group's expression: the group's surplus", () => {
    assertAgree("( src once ) and par", "rec", ["ShaperOutsideChain@2-3"]);
  });

  test("after the chain, a shaper the chain does not take: the side's surplus", () => {
    assertAgree("src once bitNumber", "rec", ["ValueShaperAfterChain@2-3"]);
    assertAgree("src once smooth", "rec", ["ValueShaperAfterChain@2-3"]);
  });

  test("the codes are warnings, as a stray tile's and a surplus's are", () => {
    assert.deepEqual(buildDiags("once", "rec"), ["ShaperWithoutSignal/warning"]);
    assert.deepEqual(buildDiags("( src once ) and par", "rec"), ["ShaperOutsideChain/warning"]);
    assert.deepEqual(buildDiags("src once bitNumber", "rec"), ["ValueShaperAfterChain/warning"]);
  });

  test("on a DO side the chain is taken and the placement check is its one report, an error", () => {
    assertAgree("src", "rec once", ["TilePlacementSideMismatch@1-2"]);
    assertAgree("src", "rec once inv", ["TilePlacementSideMismatch@1-2", "TilePlacementSideMismatch@2-3"]);
    assert.deepEqual(buildDiags("src", "rec once"), ["TilePlacementSideMismatch/error"]);
    assert.equal(term(parse("rec once").exprs.get(0)), "once(rec)");
  });

  test("an incomplete shaper call is reported over the shaper's own tiles", () => {
    assertAgree("src + 1 need", "rec", ["ActionCallParseFailure@3-4"]);
    assertAgree("src need 5", "rec", []);
  });
});

describe("a chain types as Boolean, and the WHEN result is its signal's whatever shapers it holds", () => {
  /** The type inference gives the root of `when`'s parse, and whether it failed. */
  function rootType(when: string) {
    const result = check(when, "rec");
    const root = result.whenParseResult.exprs.get(0);
    const info = result.typeInfo.typeEnv.get(root.nodeId);
    return { inferred: info?.inferred, failed: info?.failed === true };
  }

  /** The WHEN-result type of `when`'s parse. */
  function whenResult(when: string) {
    const { services } = fixture;
    return whenExprResultType(parse(when).exprs.get(0), services.shared.conversions, services.runtime.types);
  }

  test("the chain's own type is Boolean", () => {
    assert.deepEqual(rootType("src once"), { inferred: CoreTypeIds.Boolean, failed: false });
    assert.deepEqual(rootType("pos once inv"), { inferred: CoreTypeIds.Boolean, failed: false });
  });

  test("the WHEN result is the type of the expression before the chain", () => {
    assert.equal(whenResult("src once"), CoreTypeIds.Number);
    assert.equal(whenResult("pos once inv"), fixture.pointTypeId);
    assert.equal(whenResult("src and par once"), whenResult("src and par"));
  });

  test("a DO-side consumer is judged by the signal's type", () => {
    assertAgree("pos once", "needPoint", []);
    assertAgree("pos once", "needText", ["TileWhenResultUnavailable@0-1"]);
    assertAgree("src inv", "needNum", []);
  });

  test("a chain holding core's `invert` anywhere gives its signal's WHEN result, so a DO-side consumer builds", () => {
    // The WHEN result is typed from the signal alone, wherever `invert`
    // stands in the chain. Under `invert` alone, the DO side reads nothing on
    // every firing at run time (core-bit-shapers-run.spec.ts); the
    // type check does not judge what a chain computes.
    for (const when of ["src invert", "src invert once", "src once invert", "src latch invert", "src invert latch"]) {
      assert.equal(whenResult(when), CoreTypeIds.Number, `the WHEN result of ${when}`);
      assertAgree(when, "needNum", []);
      assertAgree(when, "needPoint", ["TileWhenResultUnavailable@0-1"]);
      assert.deepEqual(rootType(when), { inferred: CoreTypeIds.Boolean, failed: false }, `the type of ${when}`);
    }
    assert.equal(whenResult("src invert invert"), CoreTypeIds.Number);
    assertAgree("pos once invert toggle nth", "needPoint", []);
    for (const when of ["src latch", "src toggle", "src nth", "src nth 2", "src once latch toggle nth"]) {
      assert.equal(whenResult(when), CoreTypeIds.Number, `the WHEN result of ${when}`);
      assertAgree(when, "needNum", []);
    }
  });

  test("under a chain holding `invert`, a child rule reading its parent's WHEN result builds", () => {
    /** The editor's check of a child rule under a rule whose WHEN side is `parent`, as codes. */
    const childEditor = (parent: string, when: string, doSide: string): string[] => {
      const { services } = fixture;
      const result = parseRule(
        List.from(tiles(when)),
        List.from(tiles(doSide)),
        fixture.catalogs,
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer,
        undefined,
        undefined,
        whenResult(parent)
      );
      return [...result.whenParseResult.diags.toArray(), ...result.doParseResult.diags.toArray()]
        .map((d) => codeName(d.code))
        .sort();
    };
    /** The parse and type diagnostics of the build of a brain whose one rule `parent` has the one child rule. */
    const childBuild = (parent: string, when: string, doSide: string): string[] =>
      fixture
        .build([[{ when: tiles(parent), children: [{ when: tiles(when), do: tiles(doSide) }] }]])
        .built.diagnostics.toArray()
        .filter((d: BrainBuildDiagnostic) => d.code < 3000)
        .map((d) => codeName(d.code))
        .sort();
    // A child with no WHEN of its own reads its parent's result, the parent
    // signal's Number; one with a WHEN side of its own reads that side's.
    for (const parent of ["src invert", "src once invert", "src invert once"]) {
      for (const [when, doSide, expected] of [
        ["", "needNum", []],
        ["", "needPoint", ["TileWhenResultUnavailable"]],
        ["src", "needNum", []],
        ["pos", "needPoint", []],
      ] as const) {
        assert.deepEqual(
          childEditor(parent, when, doSide),
          expected,
          `the editor's check of WHEN ${when} DO ${doSide} under ${parent}`
        );
        assert.deepEqual(
          childBuild(parent, when, doSide),
          expected,
          `the build of WHEN ${when} DO ${doSide} under ${parent}`
        );
      }
    }
    assert.deepEqual(childEditor("src once", "", "needNum"), []);
    assert.deepEqual(childBuild("src once", "", "needNum"), []);
  });

  test("a bit reader takes a signal of any type; its arguments are checked as a sensor's are", () => {
    assertAgree("pos once", "rec", []);
    assertAgree("src gate pos", "rec", ["DataTypeMismatch"]);
  });

  test("a chain over a signal of the failed type has the failed type and adds no report", () => {
    assertAgree("pos + 1 inv", "rec", ["NoOverloadForBinaryOp"]);
    assert.deepEqual(rootType("pos + 1 inv"), { inferred: CoreTypeIds.Boolean, failed: true });
    assert.equal(whenResult("pos + 1 inv"), undefined);
    assertAgree("+ inv", "rec", ["UnexpectedOperatorInExpression@0-1"]);
    assert.equal(term(parse("+ inv").exprs.get(0)), "inv(error:UnexpectedOperatorInExpression)");
  });
});

describe("providers around a chain", () => {
  /** Whether the tile at `index` of `when` sees a provider of the output `level`. */
  function seesLevel(when: string, index: number): boolean {
    const side = List.from(tiles(when));
    const scope = providersSeenAt(side, parse(when).exprs, index, ruleSideSurroundings(undefined, RuleSide.When));
    return scope.outputKeys.has((fixture.tiles.level as unknown as { outputKey: string }).outputKey);
  }

  test("a shaper's argument sees a provider in the signal", () => {
    assert.equal(seesLevel("prov gate level", 2), true);
    assertAgree("prov gate level", "rec", []);
  });

  test("a tile inside one argument value does not see a provider in a later one", () => {
    assert.equal(seesLevel("src gate level by prov", 2), false);
    assert.deepEqual(
      editorDiags("src gate level by prov", "rec").filter((d) => d.startsWith("OutputTileMissingProvider")),
      ["OutputTileMissingProvider@2-3"]
    );
  });
});

describe("a head-only sensor as the signal stands at the head", () => {
  test("no position report", () => {
    assertAgree("head once", "rec", []);
  });
});

describe("the open-end parse of a side that holds a chain", () => {
  test("a shaper call waiting for a tile is kept at the end", () => {
    // A lone `by` at the end waits for its value, which a later tile places.
    const open = parseOpen("src gate by");
    assert.equal(term(open.exprs.get(0)), "gate(src, by)");
    assert.equal(open.exprs.size(), 1);
  });

  test("an operand missing at the end of a shaper's bare value is the hole a later tile fills", () => {
    const open = parseOpen("src gate 1 +");
    assert.equal(term(open.exprs.get(0)), "gate(src, (1 add error:ExpectedExpressionInSubExpr))");
    const spine = __test__buildAppendSpine(open.exprs.get(0));
    assert.equal(spine.leaf.kind, "hole");
    assert.deepEqual(
      spine.calls.toArray().map((call) => call.call.kind),
      ["shaper"]
    );
  });

  test("the spine of a chain ends in its last call, which stands at a statement root", () => {
    // Only a further shaper follows a chain, so no operator or accessor
    // extends its root, as none extends an actuator's statement call.
    const spine = __test__buildAppendSpine(parseOpen("src once").exprs.get(0));
    assert.equal(spine.leaf.kind, "callEnd");
    assert.equal(spine.leaf.kind === "callEnd" && spine.leaf.call.call.kind, "shaper");
    assert.equal(spine.levels.get(0).kind, "statementRoot");
    assert.equal(__test__buildAppendSpine(parseOpen("src").exprs.get(0)).levels.get(0).kind, "expressionRoot");
  });

  test("a shaper the chain does not take is the side's surplus, as with the end closed", () => {
    const open = parseOpen("src once bitNumber");
    assert.equal(open.exprs.size(), 2);
    assert.equal(term(open.exprs.get(1)), "error:ValueShaperAfterChain");
  });
});

describe("parse time grows linearly with the length of a chain", () => {
  /** The fastest of `runs` parses of `side`, in milliseconds. */
  function fastestParse(side: ReadonlyList<IBrainTileDef>, runs: number): number {
    const { services } = fixture;
    let fastest = Number.POSITIVE_INFINITY;
    for (let r = 0; r < runs; r++) {
      const start = performance.now();
      parseBrainTiles(side, services.shared.conversions, services.runtime.types, services.app.localizer);
      fastest = Math.min(fastest, performance.now() - start);
    }
    return fastest;
  }

  /** A side of `src` and `length` shapers, each `gate` with a bare value. */
  function chain(length: number): ReadonlyList<IBrainTileDef> {
    const side: IBrainTileDef[] = [named.src];
    for (let i = 0; i < length; i++) side.push(named.gate, named["2"]);
    return List.from(side);
  }

  test("eight times the shapers take about eight times as long", () => {
    // The fastest of five runs after a warm-up decides. A parse that went over
    // the chain again for each shaper would take about 64 times as long at
    // eight times the length; the bound of 24 leaves room for a busy machine.
    fastestParse(chain(100), 5);
    const atLength = fastestParse(chain(200), 5);
    const atEightTimes = fastestParse(chain(1600), 5);
    assert.ok(atEightTimes < 2000, `1600 shapers parse within 2 s (took ${atEightTimes.toFixed(1)} ms)`);
    assert.ok(
      atEightTimes <= 24 * Math.max(atLength, 0.05),
      `1600 shapers take at most 24 times as long as 200 (${atEightTimes.toFixed(3)} ms against ${atLength.toFixed(3)} ms)`
    );
  });
});
