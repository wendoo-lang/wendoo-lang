/**
 * Parser tests for argument values nested in argument values. A call-spec
 * alternative that fails after parsing a value is undone, and the next
 * alternative takes the same tiles again; a parse of one side remembers each
 * argument value it parsed, by the tile it starts at, the stop condition and
 * the value mode, and replays it there: the same value, the same end, and its
 * diagnostics reported again (see "How the Parser Carries Them Out" in
 * `docs/devs/call-spec-matching.md`). The tests check that parse time grows
 * linearly with nesting depth on every shape where an alternative fails after
 * a nested value, that a replayed value reports each of its diagnostics once
 * at its own span and in the order its parse reported them, that a value
 * parsed under another value mode is parsed afresh, and that a deeply nested side has unique node ids and
 * compiles, type-checks and runs.
 *
 * The inline sensors, each nested in the one before it, and what fails at each level:
 * - `ch`: `choice(bare number, bare string)`, reading a string. The number
 *   option refuses the nested `ch` value by its type; the string option takes it.
 * - `bg`: `bag(optional(seq(bare number, M)), optional(bare number))`. The seq
 *   takes the value and fails at the missing `M`; the second item takes it.
 * - `pv`: `bag(optional(seq(P, M)), optional(P))`, nested through P's value.
 * - `rp`: `seq(repeated(seq(bare number, M)), optional(bare number))`. The
 *   repetition fails at the missing `M`; the optional takes the value.
 * - `cd`: `seq(optional(N named n), conditional(n, bare number, choice(bare
 *   number, bare string)))`, reading a string: with no `N` the `else` branch,
 *   a choice failing as `ch` does.
 * - group: `ch ( ch ( ... ) )`, nested through a parenthesized group.
 * - `rs gb rs gb ...`: `rs` is `bag(repeated(bare number))`, `gb` is
 *   `bag(optional(seq(bare number, M)))`. `gb`'s seq takes the value and fails
 *   at the missing `M`, so `gb` takes nothing and gives the value back; the
 *   `rs` around it then takes that value as its next one, at the same tile.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import {
  coreModule,
  createHostActuator,
  createHostSensor,
  createWendooEnvironment,
  List,
  type ReadonlyList,
  type WendooModule,
} from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainTileDef,
  mkVariableTileId,
  TilePlacement,
} from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { Expr, ParseResult } from "@wendoo/core/brain/compiler";
import { ParseDiagCode, parseBrainTiles } from "@wendoo/core/brain/compiler";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import {
  BrainTileActuatorDef,
  BrainTileControlFlowDef,
  BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileOperatorDef,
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
  getSlotId,
  isNumberValue,
  mkActionDescriptor,
  mkCallDef,
  mkNumberValue,
  mkParameterTileId,
  mod,
  optional,
  param,
  repeated,
  seq,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kM = "nestedvalue.m";
const kN = "nestedvalue.n";
const kQ = "nestedvalue.q";
const kP = "nestedvalue.p";

const bareNumber = () => param(CoreParameterId.AnonymousNumber, { anonymous: true });
const bareString = () => param(CoreParameterId.AnonymousString, { anonymous: true });
const bgSpec = () => bag(optional(seq(bareNumber(), mod(kM))), optional(bareNumber()));
const pvSpec = () => bag(optional(seq(param(kP), mod(kM))), optional(param(kP)));

let services: BrainServices;
let M: BrainTileModifierDef;
let P: BrainTileParameterDef;
let ch: BrainTileSensorDef;
let bg: BrainTileSensorDef;
let pv: BrainTileSensorDef;
let rp: BrainTileSensorDef;
let cd: BrainTileSensorDef;
let rs: BrainTileSensorDef;
let gb: BrainTileSensorDef;
/** Inline sensor whose spec is `bag(optional(P))`: P without a value is a lone word. */
let lw: BrainTileSensorDef;
/** Inline sensor whose spec is `bag(P)`: with no P the call is incomplete. */
let cr: BrainTileSensorDef;
/** Inline Number sensor whose spec is `choice(bare string, seq(Q, bare number))`. */
let ss: BrainTileSensorDef;
/** Actuator whose spec is `bg`'s, so its values parse in the `expression` mode. */
let ab: BrainTileActuatorDef;
/** Actuator whose spec is a bare number repeated. */
let rpt: BrainTileActuatorDef;
let lit3: BrainTileLiteralDef;
let lit5: BrainTileLiteralDef;
let varV: BrainTileVariableDef;
let opGreater: BrainTileOperatorDef;
let opAssign: BrainTileOperatorDef;
let openParen: BrainTileControlFlowDef;
let closeParen: BrainTileControlFlowDef;

before(() => {
  services = __test__createBrainServices();
  let nextFnId = 4700;
  const entry = (name: string, callSpec: BrainActionCallSpec) =>
    services.runtime.functions.register(nextFnId++, name, false, { exec: () => VOID_VALUE }, mkCallDef(callSpec));
  const inlineSensor = (name: string, callSpec: BrainActionCallSpec, outputType: string) => {
    const id = `nestedvalue.${name}`;
    return new BrainTileSensorDef(id, mkActionDescriptor("sensor", entry(id, callSpec), outputType), {
      placement: TilePlacement.EitherSide | TilePlacement.Inline,
    });
  };
  const actuator = (name: string, callSpec: BrainActionCallSpec) => {
    const id = `nestedvalue.${name}`;
    return new BrainTileActuatorDef(id, mkActionDescriptor("actuator", entry(id, callSpec)));
  };

  M = new BrainTileModifierDef(kM);
  P = new BrainTileParameterDef(kP, CoreTypeIds.Number);
  ch = inlineSensor("ch", choice(bareNumber(), bareString()), CoreTypeIds.String);
  bg = inlineSensor("bg", bgSpec(), CoreTypeIds.Number);
  pv = inlineSensor("pv", pvSpec(), CoreTypeIds.Number);
  rp = inlineSensor("rp", seq(repeated(seq(bareNumber(), mod(kM))), optional(bareNumber())), CoreTypeIds.Number);
  cd = inlineSensor(
    "cd",
    seq(optional({ ...mod(kN), name: "n" }), conditional("n", bareNumber(), choice(bareNumber(), bareString()))),
    CoreTypeIds.String
  );
  rs = inlineSensor("rs", bag(repeated(bareNumber(), { min: 0 })), CoreTypeIds.Number);
  gb = inlineSensor("gb", bag(optional(seq(bareNumber(), mod(kM)))), CoreTypeIds.Number);
  lw = inlineSensor("lw", bag(optional(param(kP))), CoreTypeIds.Number);
  cr = inlineSensor("cr", bag(param(kP)), CoreTypeIds.Number);
  ss = inlineSensor("ss", choice(bareString(), seq(mod(kQ), bareNumber())), CoreTypeIds.Number);
  ab = actuator("ab", bgSpec());
  rpt = actuator("rpt", repeated(bareNumber()));
  lit3 = new BrainTileLiteralDef(CoreTypeIds.Number, 3, {}, services);
  lit5 = new BrainTileLiteralDef(CoreTypeIds.Number, 5, {}, services);
  varV = new BrainTileVariableDef(mkVariableTileId("nestedvalue-v"), "v", CoreTypeIds.Number, "nestedvalue-v");
  opGreater = new BrainTileOperatorDef("gt", {}, services);
  opAssign = new BrainTileOperatorDef("assign", {}, services);
  openParen = new BrainTileControlFlowDef(CoreControlFlowId.OpenParen);
  closeParen = new BrainTileControlFlowDef(CoreControlFlowId.CloseParen);
});

// ---- Helpers ----

function parse(tiles: IBrainTileDef[]): ParseResult {
  return parseBrainTiles(List.from(tiles), services.shared.conversions, services.runtime.types, services.app.localizer);
}

const repeat = (n: number, tiles: IBrainTileDef[]): IBrainTileDef[] => Array.from({ length: n }, () => tiles).flat();

/** The sides of each shape, `depth` levels deep, ending in the literal 5. */
const shapes: { name: string; side: (depth: number) => IBrainTileDef[] }[] = [
  { name: "a choice refusing a bare value by its type", side: (d) => [...repeat(d, [ch]), lit5] },
  { name: "a bag item whose seq fails after the bare value", side: (d) => [...repeat(d, [bg]), lit5] },
  { name: "a bag item whose seq fails after a parameter's value", side: (d) => [...repeat(d, [pv, P]), lit5] },
  {
    name: "a choice refusing a parenthesized group by its type",
    side: (d) => [...repeat(d, [ch, openParen]), lit5, ...repeat(d, [closeParen])],
  },
  { name: "a repetition failing after the bare value", side: (d) => [...repeat(d, [rp]), lit5] },
  { name: "a conditional's branch refusing a bare value by its type", side: (d) => [...repeat(d, [cd]), lit5] },
  { name: "a call giving its value back to the call around it", side: (d) => [...repeat(d, [rs, gb]), lit5] },
];

/** The fastest of `runs` parses of `tiles`, in milliseconds. */
function fastestParse(tiles: IBrainTileDef[], runs: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let k = 0; k < runs; k++) {
    const start = performance.now();
    parse(tiles);
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

/** Every node of `expr` and of the nodes inside it, in preorder. */
function nodesOf(expr: Expr, out: Expr[] = []): Expr[] {
  out.push(expr);
  switch (expr.kind) {
    case "sensor":
    case "actuator":
      for (const slot of [...expr.anons.toArray(), ...expr.parameters.toArray(), ...expr.modifiers.toArray()]) {
        nodesOf(slot.expr, out);
      }
      break;
    case "parameter":
      if (expr.value !== undefined) nodesOf(expr.value, out);
      break;
    case "binaryOp":
      nodesOf(expr.left, out);
      nodesOf(expr.right, out);
      break;
    case "unaryOp":
      nodesOf(expr.operand, out);
      break;
    case "assignment":
      nodesOf(expr.target, out);
      nodesOf(expr.value, out);
      break;
    case "fieldAccess":
      nodesOf(expr.object, out);
      break;
    case "errorExpr":
      if (expr.expr !== undefined) nodesOf(expr.expr, out);
      break;
    default:
      break;
  }
  return out;
}

/** Each diagnostic of `result` as its code and span. */
const diagsOf = (result: ParseResult) =>
  result.diags.toArray().map((diag) => ({ code: diag.code, from: diag.span.from, to: diag.span.to }));

/** The call at the head of `result`, which must be a sensor or an actuator. */
function headCall(result: ParseResult) {
  const head = result.exprs.get(0);
  assert.ok(head.kind === "sensor" || head.kind === "actuator", `the side's head is a call, not ${head.kind}`);
  return head;
}

// ---- Tests ----

describe("parse time grows linearly with the depth of nested argument values", () => {
  // A parse that took a nested value again for each failed alternative would
  // double its work at every level of these shapes: about a million value
  // parses at depth 20, 2^40 at depth 40, and 2^60 more again from depth 60 to
  // 120. A parse that replays each value takes about twice as long at twice
  // the depth. Depth 20 is a gate: a parse that doubles per level takes seconds
  // there and fails the test, where depth 60 would run for longer than anyone
  // waits. The ratio bound of 8 leaves room for a busy machine and for garbage
  // collection, and the fastest of five runs is compared, after a warm-up, so
  // that one slow run does not decide; the absolute bounds are far above what
  // these depths take.
  for (const shape of shapes) {
    test(`through ${shape.name}`, () => {
      fastestParse(shape.side(10), 5);
      const atGate = fastestParse(shape.side(20), 5);
      assert.ok(atGate < 250, `depth 20 parses within 250 ms (took ${atGate.toFixed(1)} ms)`);
      const atDepth = fastestParse(shape.side(60), 5);
      const atTwiceDepth = fastestParse(shape.side(120), 5);
      assert.ok(atTwiceDepth < 2000, `depth 120 parses within 2 s (took ${atTwiceDepth.toFixed(1)} ms)`);
      assert.ok(
        atTwiceDepth <= 8 * Math.max(atDepth, 0.05),
        `depth 120 takes at most 8 times as long as depth 60 (${atTwiceDepth.toFixed(3)} ms against ${atDepth.toFixed(3)} ms)`
      );
    });
  }
});

describe("a value parsed again after a failed alternative reports its diagnostics once", () => {
  // In each side the outer `bg` (or `ab`) first tries its seq, which takes the
  // nested value and fails at the missing M; that attempt and its diagnostics
  // are undone, and the second bag item takes the same value again.

  test("a lone parameter word inside the nested value", () => {
    const result = parse([bg, lw, P]);
    assert.deepEqual(diagsOf(result), [{ code: ParseDiagCode.ExpectedExpressionInSubExpr, from: 2, to: 3 }]);
    const anon = headCall(result).anons.get(0);
    assert.equal(anon.at, 1);
    assert.equal(anon.expr.kind, "sensor");
    assert.deepEqual(anon.expr.kind === "sensor" && anon.expr.span, { from: 1, to: 3 });
  });

  test("an incomplete call as the nested value, three levels down", () => {
    const result = parse([bg, bg, bg, cr]);
    assert.deepEqual(diagsOf(result), [{ code: ParseDiagCode.ActionCallParseFailure, from: 3, to: 4 }]);
    assert.deepEqual(result.diags.get(0).params, { tileId: cr.tileId, tileKind: "sensor" });
  });

  test("an assignment as an actuator's value", () => {
    const result = parse([ab, varV, opAssign, lit5]);
    assert.deepEqual(diagsOf(result), [{ code: ParseDiagCode.AssignmentInArgumentValue, from: 2, to: 3 }]);
    const anon = headCall(result).anons.get(0);
    assert.equal(anon.expr.kind, "assignment");
  });

  test("an assignment inside a group as a sensor's value", () => {
    const result = parse([bg, openParen, varV, opAssign, lit5, closeParen]);
    assert.deepEqual(diagsOf(result), [{ code: ParseDiagCode.AssignmentInArgumentValue, from: 3, to: 4 }]);
    assert.deepEqual(headCall(result).span, { from: 0, to: 6 });
  });

  test("a lone parameter word inside an assignment as an actuator's value, in tile order", () => {
    // The value's parse reports the lone word while it parses the assignment's
    // value, and the assignment once that value ends, and the replay reports
    // the two again; the result lists them by span start, whatever order they
    // were reported in.
    const result = parse([ab, varV, opAssign, lw, P]);
    assert.deepEqual(diagsOf(result), [
      { code: ParseDiagCode.AssignmentInArgumentValue, from: 2, to: 3 },
      { code: ParseDiagCode.ExpectedExpressionInSubExpr, from: 4, to: 5 },
    ]);
    const anon = headCall(result).anons.get(0);
    assert.equal(anon.expr.kind, "assignment");
  });
});

describe("a value is replayed only under the value mode it was parsed under", () => {
  // `ss` tries its bare string on the literal 5 and refuses it by its type, as
  // its other option takes numbers; it then fails, and the 5 is left. In the
  // `arithmetic` mode of a sensor's value the 5 ends before `>`; `rpt` then
  // takes a value at the same tile in the `expression` mode of an actuator's
  // value, where the comparison belongs to it.

  test("a sensor's value and then an actuator's value at the same tile", () => {
    const result = parse([rpt, ss, lit5, opGreater, lit3]);
    assert.deepEqual(diagsOf(result), [{ code: ParseDiagCode.ActionCallParseFailure, from: 1, to: 2 }]);
    const anons = headCall(result).anons.toArray();
    assert.deepEqual(
      anons.map((anon) => ({ at: anon.at, kind: anon.expr.kind })),
      [
        { at: 1, kind: "sensor" },
        { at: 2, kind: "binaryOp" },
      ]
    );
    assert.deepEqual(anons[1].expr.kind === "binaryOp" && anons[1].expr.span, { from: 2, to: 5 });
  });

  test("a sensor's value inside a group that does not close, and then an actuator's value", () => {
    // `ss` parses the 5 inside the group as a sensor's value, in the
    // `arithmetic` mode, and refuses it; the group ends unclosed before the 5,
    // and `rpt` takes the 5 as an actuator's value, in the `expression` mode.
    // The value mode differs, so the 5 is parsed afresh and the comparison
    // belongs to it.
    const result = parse([rpt, openParen, ss, lit5, opGreater, lit3]);
    assert.deepEqual(diagsOf(result), [
      { code: ParseDiagCode.ExpectedClosingParen, from: 1, to: 3 },
      { code: ParseDiagCode.ActionCallParseFailure, from: 2, to: 3 },
    ]);
    const anons = headCall(result).anons.toArray();
    assert.deepEqual(
      anons.map((anon) => ({ at: anon.at, kind: anon.expr.kind, parenGroup: anon.expr.parenGroup })),
      [
        { at: 1, kind: "sensor", parenGroup: "unclosed" },
        { at: 3, kind: "binaryOp", parenGroup: undefined },
      ]
    );
  });
});

describe("a deeply nested side", () => {
  // Sixteen levels replay a value at every level, and stay within a second
  // even for a parse that doubles its work per level, so that these tests
  // report their own concern whatever the growth tests find.
  const kDeep = 16;

  test("gives every node a node id of its own", () => {
    for (const shape of shapes) {
      const result = parse(shape.side(kDeep));
      const nodes = result.exprs.toArray().flatMap((expr) => nodesOf(expr));
      assert.equal(new Set(nodes).size, nodes.length, `${shape.name}: no node appears twice in the tree`);
      const ids = nodes.map((node) => node.nodeId);
      assert.equal(new Set(ids).size, ids.length, `${shape.name}: node ids are unique`);
      assert.ok(
        ids.every((id) => id >= 0 && id < result.nextNodeId),
        `${shape.name}: node ids lie below nextNodeId`
      );
      assert.deepEqual(diagsOf(result), [], `${shape.name}: the side parses without a diagnostic`);
    }
  });

  test("compiles, type-checks and runs", () => {
    const received: number[] = [];
    let nextId = 0;
    const ids = () => {
      const offset = nextId++;
      return { actionId: TARGET_ACTION_ID_BASE + offset, fnId: TARGET_FUNC_ID_BASE + offset };
    };
    const sumPlusOne = {
      exec: (_ctx: unknown, args: ReadonlyList<Value>): Value => {
        let sum = 1;
        for (const arg of args.toArray()) if (isNumberValue(arg)) sum += arg.v;
        return mkNumberValue(sum);
      },
    };
    const modifier = new BrainTileModifierDef(kM);
    const parameter = new BrainTileParameterDef(kP, CoreTypeIds.Number);
    const bgHost = createHostSensor({
      key: "nestedvalue.host-bg",
      ...ids(),
      callDef: mkCallDef(bgSpec()),
      outputType: CoreTypeIds.Number,
      inline: true,
      fn: sumPlusOne,
    });
    const pvHost = createHostSensor({
      key: "nestedvalue.host-pv",
      ...ids(),
      callDef: mkCallDef(pvSpec()),
      outputType: CoreTypeIds.Number,
      inline: true,
      fn: sumPlusOne,
    });
    const recordCallDef = mkCallDef(bag(optional(bareNumber())));
    const record = createHostActuator({
      key: "nestedvalue.host-record",
      ...ids(),
      callDef: recordCallDef,
      fn: {
        exec: (_ctx: unknown, args: ReadonlyList<Value>): Value => {
          const value = args.get(getSlotId(recordCallDef, mkParameterTileId(CoreParameterId.AnonymousNumber)));
          received.push(isNumberValue(value) ? value.v : Number.NaN);
          return VOID_VALUE;
        },
      },
    });
    const module: WendooModule = {
      id: "nested-value-parsing-spec-host",
      install(api): void {
        api.registerTile(modifier);
        api.registerTile(parameter);
        api.registerHostSensor(bgHost);
        api.registerHostSensor(pvHost);
        api.registerHostActuator(record);
      },
    };
    const environment = createWendooEnvironment({ modules: [coreModule(), module] });
    const brainServices = environment.brainServices;
    const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, brainServices);
    const brainDef = BrainDef.emptyBrainDef(brainServices, "Nested Value Parsing Brain");
    const page = brainDef.pages().get(0) as BrainPageDef;
    const sides: IBrainTileDef[][] = [
      [record.tile, ...repeat(kDeep, [bgHost.tile]), one],
      [record.tile, ...repeat(kDeep, [pvHost.tile, parameter]), one],
    ];
    sides.forEach((tiles, k) => {
      const rule = (k === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef;
      for (const tile of tiles) __test__appendTile(rule.do(), tile);
    });

    const build = environment.linkBrain(brainDef);
    assert.deepEqual(
      build.diagnostics
        .toArray()
        .filter((d) => d.severity !== "info")
        .map((d) => d.code),
      [],
      "the brain builds without an error or a warning"
    );
    const faults: string[] = [];
    const brain = environment.createBrain(brainDef, {
      vmEvents: {
        onFiberFault: ({ err }) => {
          faults.push(err.message);
        },
      },
    });
    brain.startup();
    brain.think(16);
    assert.deepEqual(faults, [], "the brain runs without faulting");
    assert.deepEqual(received, [kDeep + 1, kDeep + 1], "each nested call adds one to the 1 at the bottom");
  });
});
