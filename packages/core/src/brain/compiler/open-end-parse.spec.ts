/**
 * The facts the parse tree carries for a reader that must not read the
 * diagnostics, and the open-end parse (the sections "Open-End Parsing" and
 * "Nested Calls" of `docs/devs/call-spec-matching.md`).
 *
 * - A call node is marked `incomplete` when its arguments do not all match its
 *   spec, and the parse result derives `ActionCallParseFailure` from that
 *   mark, over the node's span.
 * - The expression of a group with no closing parenthesis that ended at a
 *   tile, not at the end of the tiles, is marked `unclosedAtTile`, whatever
 *   group marker it holds; `ExpectedClosingParen` is reported either way.
 * - `parseBrainTilesOpenEnd`: an attempt of a call's spec matching (a choice
 *   option, a bag item's first match, a repetition, an optional's item, a
 *   continuation) that consumed a tile and stands at the end of the tiles,
 *   having found the end at a required item, is kept, its arguments in the
 *   call, and the call is marked incomplete. An attempt that consumed no
 *   tile, that fails at a tile, or that holds a lone word of a parameter
 *   without `optionalValue` that a tile follows, is not kept. Each kept and
 *   not-kept case is parsed in the default mode too, except the
 *   enclosing-group case, which asks only the open end.
 *
 * The calls are actuators of the conformance kit's words (`grammar.m`) heading
 * the tiles, or inline sensors where a test says so; `I` is an inline sensor.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainActionTileDef,
  type IBrainTileDef,
} from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type Expr,
  ParseDiagCode,
  type ParseResult,
  parseBrainTiles,
  parseBrainTilesOpenEnd,
  type SensorExpr,
} from "@wendoo/core/brain/compiler";
import { type __test__GrammarHarness, __test__grammar as grammar } from "@wendoo/core/brain/compiler/__test__";
import { BrainTileControlFlowDef, BrainTileOperatorDef } from "@wendoo/core/brain/tiles";
import type { BrainActionCallArgSpec, BrainActionCallSpec } from "@wendoo/core/runtime";
import { bag, choice, optional, repeated, seq } from "@wendoo/core/runtime";

const { m, anon, astr } = grammar;

/** Every call node of `exprs`, at any depth, by the index of its tile. */
function callsOf(exprs: readonly Expr[]): Map<number, SensorExpr> {
  const out = new Map<number, SensorExpr>();
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    const items = (node as { toArray?: () => unknown[] }).toArray?.() ?? (Array.isArray(node) ? node : undefined);
    if (items !== undefined) {
      for (const item of items) visit(item);
      return;
    }
    const expr = node as Expr;
    if (expr.kind === "sensor" || expr.kind === "actuator") out.set(expr.span.from, expr as SensorExpr);
    for (const [key, value] of Object.entries(node)) if (key !== "tileDef") visit(value);
  };
  visit(exprs);
  return out;
}

/** Every node of `exprs` marked `unclosedAtTile`, by its span as `<from>-<to>`. */
function unclosedAtTile(exprs: readonly Expr[]): string[] {
  const out: string[] = [];
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    const items = (node as { toArray?: () => unknown[] }).toArray?.() ?? (Array.isArray(node) ? node : undefined);
    if (items !== undefined) {
      for (const item of items) visit(item);
      return;
    }
    const expr = node as Expr;
    if (expr.unclosedAtTile === true && expr.kind !== "empty") out.push(`${expr.span.from}-${expr.span.to}`);
    for (const [key, value] of Object.entries(node)) if (key !== "tileDef") visit(value);
  };
  visit(exprs);
  return out;
}

describe("the call and group facts of the tree, and the open-end parse", () => {
  let services: BrainServices;
  let harness: __test__GrammarHarness;
  const open = new BrainTileControlFlowDef(CoreControlFlowId.OpenParen);
  const close = new BrainTileControlFlowDef(CoreControlFlowId.CloseParen);

  before(() => {
    services = __test__createBrainServices();
    harness = grammar.createHarness(services, { firstFnId: 52000 });
  });

  /** The tile of word `name` of this kit. */
  const w = (name: string): IBrainTileDef => harness.tileOf({ name, kind: "mod", tileId: m(name).tileId });
  /** A number value tile. */
  const one = (): IBrainTileDef => harness.tileOf(grammar.values.number);

  const parse = (tiles: IBrainTileDef[], openEnd: boolean): ParseResult =>
    (openEnd ? parseBrainTilesOpenEnd : parseBrainTiles)(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );

  /** The diagnostics of `result` as `<code name>@<from>-<to>`. */
  const diags = (result: ParseResult): string[] =>
    result.diags.toArray().map((d) => `${ParseDiagCode[d.code as ParseDiagCode]}@${d.span.from}-${d.span.to}`);

  /** The fills of the call at tile 0 of `result`, as `<tile index>:<arg>`, the arg named by `names`. */
  const fills = (call: IBrainActionTileDef, result: ParseResult, names: Map<BrainActionCallArgSpec, string>) => {
    const node = callsOf(result.exprs.toArray()).get(0);
    assert.ok(node, "the call is in the tree");
    const slotsOf = harness.slotsOf(call.action.callDef);
    const nameOf = (slotId: number): string =>
      [...names].find(([arg]) => slotsOf(arg).includes(slotId))?.[1] ?? `slot ${slotId}`;
    return [...node.anons.toArray(), ...node.parameters.toArray(), ...node.modifiers.toArray()]
      .sort((a, b) => a.at - b.at)
      .map((slot) => `${slot.at}:${nameOf(slot.slotId)}`);
  };

  /** The call at tile 0 of `result`: whether it is incomplete, and where it ends. */
  const callState = (result: ParseResult) => {
    const node = callsOf(result.exprs.toArray()).get(0);
    assert.ok(node, "the call is in the tree");
    return { incomplete: node.incomplete === true, end: node.span.to, exprs: result.exprs.size() };
  };

  describe("the call node says whether the call is complete", () => {
    test("a complete call is not marked, and no failure is reported", () => {
      const call = harness.mkCall(seq(m("A"), m("B")));
      const result = parse([call, w("A"), w("B")], false);
      assert.deepEqual(callState(result), { incomplete: false, end: 3, exprs: 1 });
      assert.deepEqual(diags(result), []);
    });

    test("a call incomplete at the end of the tiles is marked, and the failure is derived over its span", () => {
      const call = harness.mkCall(seq(m("A"), m("B")));
      const result = parse([call, w("A")], false);
      assert.deepEqual(callState(result), { incomplete: true, end: 2, exprs: 1 });
      assert.deepEqual(diags(result), ["ActionCallParseFailure@0-2"]);
    });

    test("a call incomplete before the end of the tiles is marked: an inline sensor an operator ends", () => {
      // The sensor's seq needs B; the add operator after A ends it, and the
      // add takes the call as its left operand.
      const sensor = harness.mkSensor(seq(m("A"), m("B")), true);
      const add = new BrainTileOperatorDef("add", {}, services);
      const result = parse([sensor, w("A"), add, one()], false);
      assert.deepEqual(callState(result), { incomplete: true, end: 2, exprs: 1 });
      assert.deepEqual(diags(result), ["ActionCallParseFailure@0-2"]);
    });

    test("a lone parameter word is its own problem and leaves the call complete", () => {
      const spec = grammar.p("P");
      const call = harness.mkCall(spec);
      const word = harness.tileOf({ name: "P", kind: "param", tileId: spec.tileId });
      const result = parse([call, word], false);
      assert.deepEqual(callState(result), { incomplete: false, end: 2, exprs: 1 });
      assert.deepEqual(diags(result), ["ExpectedExpressionInSubExpr@1-2"]);
    });
  });

  describe("the tree shows a group that ended at a tile, unclosed", () => {
    test("a group that ends at the end of the tiles is not marked", () => {
      const call = harness.mkCall(repeated(anon()));
      const result = parse([call, open, one()], false);
      assert.deepEqual(unclosedAtTile(result.exprs.toArray()), []);
      assert.deepEqual(diags(result), ["ExpectedClosingParen@1-3"]);
    });

    test("a group that a value ends is marked, and the value goes to the call", () => {
      // `call ( 1 1`: the second value ends the group and is the call's.
      const call = harness.mkCall(repeated(anon()));
      const result = parse([call, open, one(), one()], false);
      assert.deepEqual(unclosedAtTile(result.exprs.toArray()), ["2-3"]);
      assert.deepEqual(diags(result), ["ExpectedClosingParen@1-3"]);
      assert.deepEqual(
        callsOf(result.exprs.toArray())
          .get(0)
          ?.anons.toArray()
          .map((slot) => slot.at),
        [1, 3]
      );
    });

    test("a group that a word ends is marked, and the word goes to the call", () => {
      const call = harness.mkCall(bag(anon(), optional(m("A"))));
      const result = parse([call, open, one(), w("A")], false);
      assert.deepEqual(unclosedAtTile(result.exprs.toArray()), ["2-3"]);
      assert.deepEqual(diags(result), ["ExpectedClosingParen@1-3"]);
      assert.deepEqual(
        callsOf(result.exprs.toArray())
          .get(0)
          ?.modifiers.toArray()
          .map((slot) => slot.at),
        [3]
      );
    });

    test("an outer group that ends at a tile is marked on a node a closed inner group marks closed", () => {
      // `( ( 1 ) 1`: the inner group closes; the outer one ends at the second value.
      const call = harness.mkCall(repeated(anon()));
      const result = parse([call, open, open, one(), close, one()], false);
      const value = callsOf(result.exprs.toArray()).get(0)?.anons.get(0).expr;
      assert.equal(value?.parenGroup, "closed");
      assert.equal(value?.unclosedAtTile, true);
      assert.deepEqual(diags(result), ["ExpectedClosingParen@1-5"]);
    });

    test("directly nested groups that both end at a tile mark the node once", () => {
      const call = harness.mkCall(repeated(anon()));
      const result = parse([call, open, open, one(), one()], false);
      assert.deepEqual(unclosedAtTile(result.exprs.toArray()), ["3-4"]);
      assert.deepEqual(diags(result), ["ExpectedClosingParen@1-4", "ExpectedClosingParen@2-4"]);
    });
  });

  describe("the open end keeps a match that falls short for want of a tile", () => {
    /** One kept attempt: the spec, the tiles after the call, and the fills and state each mode gives. */
    const cases: {
      kind: string;
      spec: () => { spec: BrainActionCallSpec; names: Map<BrainActionCallArgSpec, string> };
      tiles: string[];
      openFills: string[];
      defaultFills: string[];
      defaultState: { incomplete: boolean; end: number; exprs: number };
    }[] = [
      {
        kind: "a choice option",
        spec: () => {
          const [a, b, c] = [m("A"), m("B"), m("C")];
          return {
            spec: choice(seq(a, b), c),
            names: new Map([
              [a, "A"],
              [b, "B"],
              [c, "C"],
            ]),
          };
        },
        tiles: ["A"],
        openFills: ["1:A"],
        // No option matches: the call takes nothing, and A is the side's surplus.
        defaultFills: [],
        defaultState: { incomplete: true, end: 1, exprs: 2 },
      },
      {
        kind: "a bag item's first match",
        spec: () => {
          const [a, b, c] = [m("A"), m("B"), m("C")];
          return {
            spec: bag(seq(a, b), optional(c)),
            names: new Map([
              [a, "A"],
              [b, "B"],
              [c, "C"],
            ]),
          };
        },
        tiles: ["C", "A"],
        openFills: ["1:C", "2:A"],
        defaultFills: ["1:C"],
        defaultState: { incomplete: true, end: 2, exprs: 2 },
      },
      {
        kind: "a repetition",
        spec: () => {
          const [a, b] = [m("A"), m("B")];
          return {
            spec: repeated(seq(a, b)),
            names: new Map([
              [a, "A"],
              [b, "B"],
            ]),
          };
        },
        tiles: ["A", "B", "A"],
        openFills: ["1:A", "2:B", "3:A"],
        // The second repetition does not count: the call is complete after one, and A is the surplus.
        defaultFills: ["1:A", "2:B"],
        defaultState: { incomplete: false, end: 3, exprs: 2 },
      },
      {
        kind: "an optional's item",
        spec: () => {
          const [a, b, c] = [m("A"), m("B"), m("C")];
          return {
            spec: seq(optional(seq(a, b)), optional(c)),
            names: new Map([
              [a, "A"],
              [b, "B"],
              [c, "C"],
            ]),
          };
        },
        tiles: ["A"],
        openFills: ["1:A"],
        defaultFills: [],
        defaultState: { incomplete: false, end: 1, exprs: 2 },
      },
      {
        kind: "a continuation",
        spec: () => {
          const [a, b, c] = [m("A"), m("B"), m("C")];
          return {
            spec: bag(repeated(seq(a, b)), c),
            names: new Map([
              [a, "A"],
              [b, "B"],
              [c, "C"],
            ]),
          };
        },
        tiles: ["A", "B", "C", "A"],
        openFills: ["1:A", "2:B", "3:C", "4:A"],
        defaultFills: ["1:A", "2:B", "3:C"],
        defaultState: { incomplete: false, end: 4, exprs: 2 },
      },
    ];

    for (const c of cases) {
      test(`${c.kind}: kept with the end open, the call incomplete at the end; the default mode drops it`, () => {
        const { spec, names } = c.spec();
        const call = harness.mkCall(spec);
        const tiles = [call, ...c.tiles.map(w)];
        const opened = parse(tiles, true);
        assert.deepEqual(fills(call, opened, names), c.openFills, "open end: fills");
        assert.deepEqual(callState(opened), { incomplete: true, end: tiles.length, exprs: 1 }, "open end: state");
        const closed = parse(tiles, false);
        assert.deepEqual(fills(call, closed, names), c.defaultFills, "default: fills");
        assert.deepEqual(callState(closed), c.defaultState, "default: state");
      });
    }

    test("an attempt that consumed no tile is not kept: an optional at the end is skipped and the call complete", () => {
      const call = harness.mkCall(seq(m("C"), optional(seq(m("A"), m("B")))));
      for (const openEnd of [true, false]) {
        const result = parse([call, w("C")], openEnd);
        assert.deepEqual(callState(result), { incomplete: false, end: 2, exprs: 1 }, `open end ${openEnd}`);
        assert.deepEqual(diags(result), []);
      }
    });

    test("an attempt that fails at a word is not kept: the later option takes the tiles", () => {
      const [a1, b, a2, c] = [m("A"), m("B"), m("A"), m("C")];
      const names = new Map([
        [a1, "first A"],
        [b, "B"],
        [a2, "second A"],
        [c, "C"],
      ]);
      const call = harness.mkCall(choice(seq(a1, b), seq(a2, c)));
      for (const openEnd of [true, false]) {
        const result = parse([call, w("A"), w("C")], openEnd);
        assert.deepEqual(fills(call, result, names), ["1:second A", "2:C"], `open end ${openEnd}`);
        assert.deepEqual(callState(result), { incomplete: false, end: 3, exprs: 1 });
      }
    });

    test("an attempt that fails at a value outside its tier is not kept, though the value is the last tile", () => {
      // The number is outside the string argument's tier: the first option
      // fails at the value, which the second option takes.
      const [a1, s, a2, n] = [m("A"), astr(), m("A"), anon()];
      const names = new Map([
        [a1, "first A"],
        [s, "string"],
        [a2, "second A"],
        [n, "number"],
      ]);
      const call = harness.mkCall(choice(seq(a1, s), seq(a2, n)));
      for (const openEnd of [true, false]) {
        const result = parse([call, w("A"), one()], openEnd);
        assert.deepEqual(fills(call, result, names), ["1:second A", "2:number"], `open end ${openEnd}`);
        assert.deepEqual(callState(result), { incomplete: false, end: 3, exprs: 1 });
      }
    });

    test("an attempt holding a lone word that a tile follows is not kept: the tiles parse as with the end closed", () => {
      // The first option's P needs a value and A follows it, so no placed
      // tile mends that option; the second option, whose P declares
      // `optionalValue`, takes `P A` in both modes.
      const [p1, a1, b, p2, a2] = [grammar.p("P"), m("A"), m("B"), grammar.pv("P"), m("A")];
      const names = new Map([
        [p1, "first P"],
        [a1, "first A"],
        [b, "B"],
        [p2, "second P"],
        [a2, "second A"],
      ]);
      const call = harness.mkCall(choice(seq(p1, a1, b), seq(p2, a2)));
      const word = harness.tileOf({ name: "P", kind: "param", tileId: p1.tileId });
      for (const openEnd of [true, false]) {
        const result = parse([call, word, w("A")], openEnd);
        assert.deepEqual(fills(call, result, names), ["1:second P", "2:second A"], `open end ${openEnd}`);
        assert.deepEqual(callState(result), { incomplete: false, end: 3, exprs: 1 });
        assert.deepEqual(diags(result), []);
      }
    });

    test("a match is not kept inside an attempt holding a lone word that a tile follows: the tiles parse as with the end closed", () => {
      // The inner choice's option waits for B, but the first option around it
      // holds P lone with A after it; no placed tile mends that option, so the
      // inner option is not kept, the first option fails, and the second takes
      // `P A` in both modes.
      const [p1, a1, b, p2, a2] = [grammar.p("P"), m("A"), m("B"), grammar.pv("P"), m("A")];
      const names = new Map([
        [p1, "first P"],
        [a1, "first A"],
        [b, "B"],
        [p2, "second P"],
        [a2, "second A"],
      ]);
      const call = harness.mkCall(choice(seq(p1, choice(seq(a1, b))), seq(p2, a2)));
      const word = harness.tileOf({ name: "P", kind: "param", tileId: p1.tileId });
      for (const openEnd of [true, false]) {
        const result = parse([call, word, w("A")], openEnd);
        assert.deepEqual(fills(call, result, names), ["1:second P", "2:second A"], `open end ${openEnd}`);
        assert.deepEqual(callState(result), { incomplete: false, end: 3, exprs: 1 });
        assert.deepEqual(diags(result), []);
      }
    });

    test("an attempt that counts with a lone word that a tile follows keeps its verdict: the side's surplus", () => {
      // The first option counts with P alone, its optional skipped: with the
      // end closed A is the side's surplus, and the open end keeps nothing
      // inside that option, so it gives the same tree.
      const [p1, a1, b, p2, a2] = [grammar.p("P"), m("A"), m("B"), grammar.pv("P"), m("A")];
      const names = new Map([
        [p1, "first P"],
        [a1, "first A"],
        [b, "B"],
        [p2, "second P"],
        [a2, "second A"],
      ]);
      const call = harness.mkCall(choice(seq(p1, optional(seq(a1, b))), seq(p2, a2)));
      const word = harness.tileOf({ name: "P", kind: "param", tileId: p1.tileId });
      for (const openEnd of [true, false]) {
        const result = parse([call, word, w("A")], openEnd);
        assert.deepEqual(fills(call, result, names), ["1:first P"], `open end ${openEnd}`);
        assert.deepEqual(callState(result), { incomplete: false, end: 2, exprs: 2 });
      }
    });

    test("an attempt whose lone word is the last tile is kept: a placed value mends it", () => {
      const [p1, a1, b, p2, a2] = [grammar.p("P"), m("A"), m("B"), grammar.pv("P"), m("A")];
      const names = new Map([
        [p1, "first P"],
        [a1, "first A"],
        [b, "B"],
        [p2, "second P"],
        [a2, "second A"],
      ]);
      const call = harness.mkCall(choice(seq(p1, a1, b), seq(p2, a2)));
      const word = harness.tileOf({ name: "P", kind: "param", tileId: p1.tileId });
      const result = parse([call, word], true);
      assert.deepEqual(fills(call, result, names), ["1:first P"]);
      assert.deepEqual(callState(result), { incomplete: true, end: 2, exprs: 1 });
    });

    test("an attempt holding a lone word of a parameter with `optionalValue` that a tile follows is kept", () => {
      const [p1, a, b, c] = [grammar.pv("P"), m("A"), m("B"), m("C")];
      const names = new Map([
        [p1, "P"],
        [a, "A"],
        [b, "B"],
        [c, "C"],
      ]);
      const call = harness.mkCall(choice(seq(p1, a, b), c));
      const word = harness.tileOf({ name: "P", kind: "param", tileId: p1.tileId });
      const result = parse([call, word, w("A")], true);
      assert.deepEqual(fills(call, result, names), ["1:P", "2:A"]);
      assert.deepEqual(callState(result), { incomplete: true, end: 3, exprs: 1 });
    });

    test("a nested call's attempt holding a lone word that a tile follows is not kept: the words are the outer call's", () => {
      // `O I P A`: I's optional item would take P lone and A and wait for B;
      // P needs a value and A follows it, so I takes nothing and `P A` are
      // O's, as with the end closed.
      const pO = grammar.pv("P");
      const aO = m("A");
      const host = harness.mkCall(seq(anon(), pO, aO));
      const sensor = harness.mkSensor(optional(seq(grammar.p("P"), m("A"), m("B"))), true);
      const word = harness.tileOf({ name: "P", kind: "param", tileId: pO.tileId });
      const hostSlots = harness.slotsOf(host.action.callDef);
      for (const openEnd of [true, false]) {
        const result = parse([host, sensor, word, w("A")], openEnd);
        const calls = callsOf(result.exprs.toArray());
        const own = calls.get(0);
        assert.deepEqual(
          [...(own?.parameters.toArray() ?? []), ...(own?.modifiers.toArray() ?? [])].map((slot) => [
            slot.at,
            hostSlots(slot.at === 2 ? pO : aO).includes(slot.slotId),
          ]),
          [
            [2, true],
            [3, true],
          ],
          `open end ${openEnd}`
        );
        assert.equal(calls.get(1)?.incomplete, undefined);
        assert.deepEqual(diags(result), []);
      }
    });

    test("a nested call keeps no match inside its attempt holding a lone word that a tile follows: the words are the outer call's", () => {
      // `O I P A`: I's optional item takes P lone, and its inner choice waits
      // for B; P needs a value and A follows it, so the inner option is not
      // kept, I takes nothing, and `P A` are O's, as with the end closed.
      const pO = grammar.pv("P");
      const aO = m("A");
      const host = harness.mkCall(seq(anon(), pO, aO));
      const sensor = harness.mkSensor(optional(seq(grammar.p("P"), choice(seq(m("A"), m("B"))))), true);
      const word = harness.tileOf({ name: "P", kind: "param", tileId: pO.tileId });
      const hostSlots = harness.slotsOf(host.action.callDef);
      for (const openEnd of [true, false]) {
        const result = parse([host, sensor, word, w("A")], openEnd);
        const own = callsOf(result.exprs.toArray()).get(0);
        assert.deepEqual(
          [...(own?.parameters.toArray() ?? []), ...(own?.modifiers.toArray() ?? [])].map((slot) => [
            slot.at,
            hostSlots(slot.at === 2 ? pO : aO).includes(slot.slotId),
          ]),
          [
            [2, true],
            [3, true],
          ],
          `open end ${openEnd}`
        );
        assert.deepEqual(diags(result), []);
      }
    });

    test("the closing parenthesis of an enclosing group is not the end of the tiles", () => {
      // `O ( I A )`: inside the group the sensor's option is short at the
      // closing parenthesis, the last tile but not the end of the tiles, so
      // nothing is kept.
      const sensor = harness.mkSensor(choice(seq(m("A"), m("B")), m("C")), true);
      const host = harness.mkCall(repeated(anon()));
      const result = parse([host, open, sensor, w("A"), close], true);
      const inner = callsOf(result.exprs.toArray()).get(2);
      assert.equal(inner?.incomplete, true);
      assert.deepEqual(inner?.span, { from: 2, to: 3 });
    });

    test("a nested call keeps its match, and the call around it does not take the tile", () => {
      // `O I A`: with the end open the sensor keeps A in its first option; in
      // the default mode no option of the sensor matches, and A goes to O (N3).
      const [a1, b, c] = [m("A"), m("B"), m("C")];
      const sensor = harness.mkSensor(choice(seq(a1, b), c), true);
      const a2 = m("A");
      const host = harness.mkCall(bag(anon(), optional(a2)));
      const hostSlots = harness.slotsOf(host.action.callDef);
      const sensorSlots = harness.slotsOf(sensor.action.callDef);
      const tiles = [host, sensor, w("A")];
      const opened = callsOf(parse(tiles, true).exprs.toArray());
      assert.deepEqual(
        opened
          .get(1)
          ?.modifiers.toArray()
          .map((slot) => [slot.at, sensorSlots(a1).includes(slot.slotId)]),
        [[2, true]]
      );
      assert.equal(opened.get(1)?.incomplete, true);
      assert.deepEqual(opened.get(0)?.modifiers.toArray(), []);
      const closed = callsOf(parse(tiles, false).exprs.toArray());
      assert.deepEqual(closed.get(1)?.modifiers.toArray(), []);
      assert.deepEqual(
        closed
          .get(0)
          ?.modifiers.toArray()
          .map((slot) => [slot.at, hostSlots(a2).includes(slot.slotId)]),
        [[2, true]]
      );
    });
  });
});
