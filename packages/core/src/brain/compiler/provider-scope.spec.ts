/**
 * The provider scope: which providers a tile sees.
 *
 * A tile is GATED on a provider in two ways: a tile with `requirements()`
 * bits needs tiles whose `capabilities()` cover them, and an output tile needs
 * a tile whose `providedOutputs()` holds its `outputKey`. A tile sees a
 * provider standing
 *
 * 1. in a rule around it (any ancestor rule), on either side;
 * 2. on the WHEN side of its own rule, when the tile stands on the DO side;
 * 3. earlier on its own side, with the provider's whole call finished before
 *    the tile: a tile inside the provider's own arguments does not see it,
 *    and a tile inside a value of a call does not see it in another value of
 *    that call that evaluates after the tile's value
 *    (`argumentEvaluationOrder`).
 *
 * Clauses 1 and 2 are the side's surroundings (`sideSurroundings`,
 * `ancestorProviderScope`, `ruleSideSurroundings`); clause 3 is
 * `providersSeenAt` over the parse of the side. The compiler's validators and
 * the picker both read these functions; the picker judges a candidate placed
 * at the position, the tiles before it and the candidate parsed together.
 *
 * Fixture tiles, all registered in this file's own services:
 *
 * - `relay`: an inline Number sensor taking an optional bare Number and an
 *   optional `gain` word with a Number value; it provides the capability bit
 *   `kBit` and the output key of `signal`.
 * - `signal`: the Number output tile `relay` provides (gate kind: output).
 * - `gated`: a Number literal requiring `kBit` (gate kind: capability).
 * - `carry`: an actuator taking an optional bare Number and an optional `load`
 *   word with a Number value; it provides nothing.
 * - `carryAll`: an actuator taking any number of bare Numbers, gathered into
 *   one list (a repeated argument), and an optional `load` word with a Number
 *   value; it provides nothing.
 * - `pass`: an inline Number sensor taking an optional bare Number; it
 *   provides nothing.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import {
  type BrainServices,
  CoreControlFlowId,
  type IBrainTileDef,
  type ITileCatalog,
  mkControlFlowTileId,
  mkOperatorTileId,
  RuleSide,
  TilePlacement,
} from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  ancestorProviderScope,
  emptyProviderScope,
  type ProviderScope,
  parseBrainTiles,
  providersMet,
  providersSeenAt,
  ruleSideSurroundings,
  sideSurroundings,
} from "@wendoo/core/brain/compiler";
import { buildInsertionContext, suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileOutputDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
} from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  mkActionDescriptor,
  mkCallDef,
  NIL_VALUE,
  optional,
  param,
  repeated,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";

const kBit = 9;

let world: BrainServices;
let relay: BrainTileSensorDef;
let gain: BrainTileParameterDef;
let signal: BrainTileOutputDef;
let gated: BrainTileLiteralDef;
let carry: BrainTileActuatorDef;
let load: BrainTileParameterDef;
let carryAll: BrainTileActuatorDef;
let pass: BrainTileSensorDef;
let seven: BrainTileLiteralDef;
let greaterThan: IBrainTileDef;
let open: IBrainTileDef;
let close: IBrainTileDef;

before(() => {
  world = __test__createBrainServices();
  const tiles = world.edit.tiles;
  const fns = world.runtime.functions;

  signal = new BrainTileOutputDef(CoreTypeIds.Number, "pscope-signal", { metadata: { label: "signal" } });
  gain = new BrainTileParameterDef("pscope.gain", CoreTypeIds.Number, { metadata: { label: "gain" } });
  const relayFn = fns.register(
    4950,
    "pscope-relay",
    false,
    { exec: () => NIL_VALUE },
    mkCallDef(
      bag(
        optional(param(CoreParameterId.AnonymousNumber, { name: "input", anonymous: true })),
        optional(param("pscope.gain"))
      )
    )
  );
  relay = new BrainTileSensorDef("pscope-relay", mkActionDescriptor("sensor", relayFn, CoreTypeIds.Number), {
    metadata: { label: "relay" },
    placement: TilePlacement.EitherSide | TilePlacement.Inline,
    capabilities: new BitSet().set(kBit),
    providedOutputs: List.from([signal.outputKey]),
  });
  gated = new BrainTileLiteralDef(
    CoreTypeIds.Number,
    42,
    { metadata: { label: "gated 42" }, requirements: new BitSet().set(kBit) },
    world
  );
  load = new BrainTileParameterDef("pscope.load", CoreTypeIds.Number, { metadata: { label: "load" } });
  const carryFn = fns.register(
    4951,
    "pscope-carry",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(
      bag(
        optional(param(CoreParameterId.AnonymousNumber, { name: "amount", anonymous: true })),
        optional(param("pscope.load"))
      )
    )
  );
  carry = new BrainTileActuatorDef("pscope-carry", mkActionDescriptor("actuator", carryFn), {
    metadata: { label: "carry" },
  });
  const carryAllFn = fns.register(
    4952,
    "pscope-carry-all",
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(
      bag(
        repeated(param(CoreParameterId.AnonymousNumber, { name: "amounts", anonymous: true }), { min: 0 }),
        optional(param("pscope.load"))
      )
    )
  );
  carryAll = new BrainTileActuatorDef("pscope-carry-all", mkActionDescriptor("actuator", carryAllFn), {
    metadata: { label: "carry all" },
  });
  const passFn = fns.register(
    4953,
    "pscope-pass",
    false,
    { exec: () => NIL_VALUE },
    mkCallDef(bag(optional(param(CoreParameterId.AnonymousNumber, { name: "input", anonymous: true }))))
  );
  pass = new BrainTileSensorDef("pscope-pass", mkActionDescriptor("sensor", passFn, CoreTypeIds.Number), {
    metadata: { label: "pass" },
    placement: TilePlacement.EitherSide | TilePlacement.Inline,
  });
  seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, world);
  for (const tile of [signal, gain, relay, gated, load, carry, carryAll, pass, seven]) tiles.registerTileDef(tile);
  greaterThan = tiles.get(mkOperatorTileId(CoreOpId.GreaterThan))!;
  open = tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  close = tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
});

/** What the tile at `index` of `tiles`, parsed as one side, sees over `surroundings`. */
function seenAt(tiles: IBrainTileDef[], index: number, surroundings: ProviderScope = emptyProviderScope()) {
  const list = List.from(tiles);
  const exprs = parseBrainTiles(list, world.shared.conversions, world.runtime.types, world.app.localizer).exprs;
  const scope = providersSeenAt(list, exprs, index, surroundings);
  return { output: providersMet(signal, scope), capability: providersMet(gated, scope) };
}

/** Asserts that both gate kinds give `expected` at `index` of `tiles`. */
function assertSeen(tiles: IBrainTileDef[], index: number, expected: boolean, why: string): void {
  assert.deepEqual(seenAt(tiles, index), { output: expected, capability: expected }, why);
}

describe("providersSeenAt: earlier on the side, the provider's call finished (clause 3)", () => {
  test("a provider whose call ended before the tile is seen", () => {
    assertSeen([relay, greaterThan, signal], 2, true, "relay ends at index 1, before the operator");
  });

  test("a provider later on the same side is not seen", () => {
    assertSeen([signal, greaterThan, relay], 0, false, "relay stands after the tile");
  });

  test("a tile standing as the provider's bare value is inside its call and does not see it", () => {
    assertSeen([carry, relay, signal], 2, false, "relay takes the tile as its bare value");
  });

  test("a tile standing as the value of the provider's parameter word does not see it", () => {
    assertSeen([carry, relay, gain, signal], 3, false, "relay takes the tile as the value of gain");
  });

  test("a tile inside a group that is the provider's argument does not see it", () => {
    assertSeen([carry, relay, open, signal, close], 3, false, "the group is relay's bare value");
  });

  test("a provider inside a closed group before the tile is seen", () => {
    assertSeen([open, relay, close, greaterThan, signal], 4, true, "relay's call ends inside the group");
  });

  test("a nested provider call followed by a further argument of the outer call is seen by that argument", () => {
    // `relay` is the value of carry's `load`; it takes 7 as its bare value and
    // turns the next bare value away, which becomes carry's own bare value.
    // Before that tile is placed, relay's call can take its `gain` word; the
    // rule reads the parse with the tile placed.
    assertSeen([carry, load, relay, seven, signal], 4, true, "the tile is carry's bare value, after relay's call");
  });

  test("a provider in the side's surplus heads no call and is seen by every later tile", () => {
    // The side's expression is the first 7; everything after it is the
    // unparsed surplus.
    assertSeen([seven, seven, relay, signal], 3, true, "relay in the surplus stands before the tile");
    assertSeen([seven, seven, signal, relay], 2, false, "relay in the surplus stands after the tile");
  });

  test("the surroundings are seen at every index", () => {
    const surroundings = sideSurroundings(RuleSide.Do, List.from<IBrainTileDef>([relay]), emptyProviderScope());
    assert.deepEqual(seenAt([signal, greaterThan, gated], 0, surroundings), { output: true, capability: true });
    assert.deepEqual(seenAt([signal, greaterThan, gated], 2, surroundings), { output: true, capability: true });
  });
});

/**
 * A call's placed values evaluate in placement order, except that every value
 * of a repeated argument evaluates where the first of them stands
 * (`argumentEvaluationOrder`). A tile in a value of a call does not see a
 * provider standing anywhere in another value of the same call that evaluates
 * after the tile's value, at every nesting level. In `carryAll 7 load relay 7
 * signal`, `relay` takes the second 7 as its bare value and its call ends
 * there; `signal` is the repeated argument's second value, so it evaluates
 * with the first 7, before the value of `load`.
 */
describe("providersSeenAt: a provider in a value that evaluates after the tile's value is not seen", () => {
  test("a later value of a repeated argument does not see a provider in a value placed between it and the first", () => {
    assertSeen([carryAll, seven, load, relay, seven, signal], 5, false, "signal evaluates before load's value");
  });

  test("a later value of a repeated argument sees a provider placed before the argument's first value", () => {
    // `relay` takes the first 7; the second 7 is carryAll's first bare value.
    assertSeen([carryAll, load, relay, seven, seven, signal], 5, true, "load's value evaluates first");
  });

  test("a later value of a repeated argument sees a provider inside an earlier value of that argument", () => {
    // `relay`, taking 7, is carryAll's first bare value; signal is its second.
    assertSeen([carryAll, relay, seven, signal], 3, true, "the earlier value evaluates first");
  });

  test("a parameter value placed between two values of a repeated argument does not see a provider in the later value", () => {
    // The later value evaluates before the parameter value, but the provider
    // stands after the tile: the rule only removes what a tile sees.
    assertSeen([carryAll, seven, load, signal, relay, seven], 3, false, "relay stands after the tile");
  });

  test("the rule holds for a tile nested in a group that is the later value", () => {
    assertSeen([carryAll, seven, load, relay, seven, open, signal, close], 6, false, "the group is the later value");
    assertSeen([carryAll, load, relay, seven, seven, open, signal, close], 6, true, "load's value evaluates first");
  });

  test("the rule holds one call level down: a tile that is the bare value of a call inside the later value", () => {
    assertSeen([carryAll, seven, load, relay, seven, pass, signal], 6, false, "pass is the later value");
    assertSeen([carryAll, load, relay, seven, seven, pass, signal], 6, true, "load's value evaluates first");
  });
});

/** A root rule holding `when` and `doTiles`, with a child rule under it holding `childWhen` and `childDo`. */
function ruleTree(
  when: IBrainTileDef[],
  doTiles: IBrainTileDef[],
  childWhen: IBrainTileDef[] = [],
  childDo: IBrainTileDef[] = []
): { rule: BrainRuleDef; child: BrainRuleDef } {
  const brain = BrainDef.emptyBrainDef(world, "provider-scope");
  const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
  for (const tile of when) __test__appendTile(rule.when(), tile);
  for (const tile of doTiles) __test__appendTile(rule.do(), tile);
  const child = rule.appendNewRule();
  for (const tile of childWhen) __test__appendTile(child.when(), tile);
  for (const tile of childDo) __test__appendTile(child.do(), tile);
  return { rule, child };
}

/** Whether `scope` gives both `signal` and `gated` what they need. */
function provides(scope: ProviderScope): boolean {
  return providersMet(signal, scope) && providersMet(gated, scope);
}

describe("side surroundings: the rule's own WHEN side and the ancestors (clauses 1 and 2)", () => {
  test("a DO side sees its own rule's WHEN side; a WHEN side does not see its own rule's DO side", () => {
    const fromWhen = ruleTree([relay], []).rule;
    assert.ok(provides(ruleSideSurroundings(fromWhen, RuleSide.Do)), "WHEN-side provider, DO-side tile");
    assert.ok(
      !provides(ruleSideSurroundings(fromWhen, RuleSide.When)),
      "the WHEN side's own tiles are not surroundings"
    );
    const fromDo = ruleTree([], [carry, relay]).rule;
    assert.ok(!provides(ruleSideSurroundings(fromDo, RuleSide.When)), "DO-side provider, WHEN-side tile");
  });

  test("RuleSide.Either sees the ancestors alone", () => {
    const rule = ruleTree([relay], []).rule;
    assert.ok(!provides(ruleSideSurroundings(rule, RuleSide.Either)));
  });

  test("an ancestor's providers are seen on both sides of the rules under it, from either of its sides", () => {
    for (const [name, when, doTiles] of [
      ["WHEN", [relay], []],
      ["DO", [], [carry, relay]],
    ] as const) {
      const { rule, child } = ruleTree([...when], [...doTiles]);
      assert.ok(provides(ancestorProviderScope(child)), `the ancestor's ${name} side`);
      assert.ok(provides(ruleSideSurroundings(child, RuleSide.When)), `the ancestor's ${name} side, child WHEN`);
      assert.ok(provides(ruleSideSurroundings(child, RuleSide.Do)), `the ancestor's ${name} side, child DO`);
      assert.ok(!provides(ancestorProviderScope(rule)), "a rule is not its own ancestor");
    }
  });

  test("with no rule the surroundings provide nothing", () => {
    assert.ok(!provides(ruleSideSurroundings(undefined, RuleSide.Do)));
  });
});

/** The ids of the tiles the picker offers at `positionIndex` of `side` of `rule`, exact or by conversion. */
function offered(rule: BrainRuleDef, side: RuleSide, positionIndex?: number): string[] {
  const context = buildInsertionContext({
    conversions: world.shared.conversions,
    typeRegistry: world.runtime.types,
    side,
    ruleDef: rule,
    positionIndex,
    existingTiles: rule.side(side).tiles(),
  });
  const result = suggestTiles(context, List.from<ITileCatalog>([world.edit.tiles]), world);
  return [...result.exact.toArray(), ...result.withConversion.toArray()].map((s) => s.tileDef.tileId);
}

/** Asserts that the picker offers both gated tiles, or neither, at the position. */
function assertOffered(ids: string[], expected: boolean, why: string): void {
  assert.deepEqual(
    { output: ids.includes(signal.tileId), capability: ids.includes(gated.tileId) },
    { output: expected, capability: expected },
    why
  );
}

describe("the picker judges a gated candidate placed at the position", () => {
  test("not offered before its provider on the same side", () => {
    const { rule } = ruleTree([relay, greaterThan, seven], []);
    assertOffered(offered(rule, RuleSide.When, 0), false, "in place of the provider");
  });

  test("offered after an operator that follows the provider's finished call", () => {
    const { rule } = ruleTree([relay, greaterThan], []);
    assertOffered(offered(rule, RuleSide.When), true, "the operator's right operand");
  });

  test("not offered as the provider's own argument", () => {
    const { rule } = ruleTree([], [carry, relay]);
    assertOffered(offered(rule, RuleSide.Do), false, "relay's bare value");
    const { rule: worded } = ruleTree([], [carry, relay, gain]);
    assertOffered(offered(worded, RuleSide.Do), false, "the value of relay's gain");
  });

  test("offered as a later argument of an outer call, after the nested provider's call", () => {
    const { rule } = ruleTree([], [carry, load, relay, seven]);
    assertOffered(offered(rule, RuleSide.Do), true, "carry's bare value after relay took 7");
  });

  test("not offered as a later value of a repeated argument when the provider stands between it and the first", () => {
    const { rule } = ruleTree([], [carryAll, seven, load, relay, seven]);
    assertOffered(offered(rule, RuleSide.Do), false, "carryAll's second bare value evaluates before load's value");
  });

  test("offered as a later value of a repeated argument when the provider stands before the argument's first value", () => {
    const { rule } = ruleTree([], [carryAll, load, relay, seven, seven]);
    assertOffered(offered(rule, RuleSide.Do), true, "load's value evaluates before carryAll's bare values");
  });

  test("not offered on the WHEN side of a rule whose only provider stands on its DO side", () => {
    const { rule } = ruleTree([], [carry, relay]);
    assertOffered(offered(rule, RuleSide.When), false, "the WHEN side's start");
  });

  test("offered on the DO side of a rule whose WHEN side holds the provider", () => {
    const { rule } = ruleTree([relay], [carry]);
    assertOffered(offered(rule, RuleSide.Do), true, "carry's bare value");
  });

  test("offered on either side of a child rule whose ancestor holds the provider on either side", () => {
    for (const [name, when, doTiles] of [
      ["WHEN", [relay], []],
      ["DO", [], [carry, relay]],
    ] as const) {
      const { child } = ruleTree([...when], [...doTiles], [], [carry]);
      assertOffered(offered(child, RuleSide.When), true, `the ancestor's ${name} side, child WHEN start`);
      assertOffered(offered(child, RuleSide.Do), true, `the ancestor's ${name} side, child DO after carry`);
    }
  });
});
