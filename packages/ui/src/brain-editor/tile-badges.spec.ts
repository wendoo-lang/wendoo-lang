import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { IBrainActionTileDef, IBrainTileDef, ParseDiag, ParseResult } from "@wendoo/core/brain";
import {
  CoreCapabilityBits,
  CoreControlFlowId,
  mkControlFlowTileId,
  mkOperatorTileId,
  mkVariableTileId,
  RuleTriggerMode,
} from "@wendoo/core/brain";
import { __test__createBrainServices, __test__mkShaperTileDef } from "@wendoo/core/brain/__test__";
import {
  type DiagCode,
  diagnosticSeverity,
  ParseDiagCode,
  parseBrainTiles,
  parseRule,
  TypeDiagCode,
} from "@wendoo/core/brain/compiler";
import {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileMissingDef,
  BrainTileModifierDef,
  BrainTileOutputDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import { bag, CoreOpId, CoreTypeIds, choice, mkCallDef, mod, optional, param, repeated } from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";
import {
  applyBrokenTileBadges,
  applyMissingTileBadges,
  BROKEN_TILE_BADGE_MESSAGE,
  buildNodeMap,
  computeTileBadges,
  computeTriggerBadge,
  diagBadgeKind,
  type TileBadge,
} from "./tile-badges";

/** An action (actuator) tile keyed by `id`; carries an `action` descriptor. */
function actionTile(id: string): BrainTileActuatorDef {
  return new BrainTileActuatorDef(id, { key: id, kind: "actuator", callDef: mkCallDef(bag()), isAsync: false });
}

/** A non-action parameter tile; carries no `action` descriptor. */
function nonActionTile(id: string): BrainTileParameterDef {
  return new BrainTileParameterDef(id, CoreTypeIds.String);
}

const brokenKeys = (keys: ReadonlySet<string>) => (tile: IBrainActionTileDef) => keys.has(tile.action.key);

describe("applyBrokenTileBadges", () => {
  test("sets an error badge at the index of each action tile the predicate reports broken", () => {
    const tiles: IBrainTileDef[] = [actionTile("a.broken")];
    const badges = applyBrokenTileBadges(tiles, new Map(), brokenKeys(new Set(["a.broken"])));

    const badge = badges.get(0);
    assert.ok(badge, "the broken tile index gets a badge");
    assert.equal(badge.type, "error");
    assert.equal(badge.message, BROKEN_TILE_BADGE_MESSAGE);
    assert.equal(badge.isOfBrokenTile, true);
  });

  test("a predicate that returns false produces no broken-tile badge", () => {
    const tiles: IBrainTileDef[] = [actionTile("a.clean")];
    const badges = applyBrokenTileBadges(tiles, new Map(), brokenKeys(new Set()));

    assert.equal(badges.size, 0);
  });

  test("badges land on the index the predicate selects, not on other tiles", () => {
    const tiles: IBrainTileDef[] = [actionTile("a.clean"), actionTile("a.broken")];
    const badges = applyBrokenTileBadges(tiles, new Map(), brokenKeys(new Set(["a.broken"])));

    assert.equal(badges.has(0), false, "the clean tile keeps no badge");
    assert.equal(badges.get(1)?.type, "error", "the broken tile at index 1 gets the error badge");
  });

  test("a broken-tile badge overrides an existing per-rule badge on the same tile", () => {
    const tiles: IBrainTileDef[] = [actionTile("a.broken")];
    const perRule = new Map<number, TileBadge>([[0, { type: "warning", message: "Missing value" }]]);

    const badges = applyBrokenTileBadges(tiles, perRule, brokenKeys(new Set(["a.broken"])));

    assert.equal(badges.get(0)?.type, "error", "the warning is overridden to an error");
    assert.equal(badges.get(0)?.message, BROKEN_TILE_BADGE_MESSAGE);
  });

  test("a broken-tile badge overrides even an existing per-rule error badge", () => {
    const tiles: IBrainTileDef[] = [actionTile("a.broken")];
    const perRule = new Map<number, TileBadge>([[0, { type: "error", message: "Type mismatch" }]]);

    const badges = applyBrokenTileBadges(tiles, perRule, brokenKeys(new Set(["a.broken"])));

    assert.equal(badges.get(0)?.message, BROKEN_TILE_BADGE_MESSAGE, "the root-cause broken message wins");
  });

  test("non-action tiles are skipped and never receive a broken-tile badge", () => {
    const tiles: IBrainTileDef[] = [nonActionTile("p.text"), actionTile("a.broken")];
    // Predicate would report broken for any tile it is handed; the guard must
    // keep it from ever seeing the non-action tile at index 0.
    const badges = applyBrokenTileBadges(tiles, new Map(), () => true);

    assert.equal(badges.has(0), false, "the parameter tile is skipped");
    assert.equal(badges.get(1)?.type, "error", "the action tile still gets its badge");
  });
});

describe("the placeholder of a tile that the project no longer has", () => {
  const missing = new BrainTileMissingDef("tile.sensor->gone", "sensor", "gone");
  const misplaced: TileBadge = { type: "warning", message: "misplaced" };

  test("says something of its own, with its badge of the kind it had", () => {
    const badges = applyMissingTileBadges(
      [missing, nonActionTile("p.text")],
      new Map([
        [0, misplaced],
        [1, misplaced],
      ])
    );
    assert.equal(badges.get(0)?.type, "warning");
    assert.notEqual(badges.get(0)?.message, misplaced.message);
    assert.equal(badges.get(1), misplaced);
  });

  test("gets no badge where it has none", () => {
    assert.equal(applyMissingTileBadges([missing], new Map()).size, 0);
  });
});

/** A parse result carrying `codes` as its diagnostics and no expressions. */
function parseResultWith(codes: readonly number[]): ParseResult {
  const diags = List.from<ParseDiag>(codes.map((code) => ({ code, message: "", span: { from: 0, to: 0 } })));
  return { exprs: List.empty(), diags } as unknown as ParseResult;
}

describe("computeTriggerBadge", () => {
  test("a parse result holding no trigger diagnostic badges nothing", () => {
    assert.equal(computeTriggerBadge(parseResultWith([])), undefined);
    assert.equal(computeTriggerBadge(parseResultWith([ParseDiagCode.NoPrecedingSiblingRule])), undefined);
  });

  test("each trigger diagnostic yields an error badge summarising it", () => {
    const codes = [
      ParseDiagCode.OtherwiseTriggerNoPrecedingSiblingRule,
      ParseDiagCode.ThenTriggerNoPrecedingSiblingRule,
    ];
    const badges = codes.map((code) => computeTriggerBadge(parseResultWith([code])));

    for (const badge of badges) {
      assert.ok(badge, "the trigger diagnostic yields a badge");
      assert.equal(badge.type, "error");
      assert.ok(badge.message.length > 0);
    }
  });

  test("the badge is found among diagnostics the side raises for other reasons", () => {
    const badge = computeTriggerBadge(
      parseResultWith([ParseDiagCode.NoPrecedingSiblingRule, ParseDiagCode.ThenTriggerNoPrecedingSiblingRule])
    );

    assert.ok(badge);
    assert.equal(badge.type, "error");
  });
});

describe("a lone parameter word", () => {
  const services = __test__createBrainServices();
  const speed = new BrainTileParameterDef("badges-lone.speed", CoreTypeIds.Number);
  const amount = new BrainTileParameterDef("badges-lone.amount", CoreTypeIds.Number);
  const callDef = mkCallDef(
    bag(optional(param("badges-lone.speed", { optionalValue: true })), optional(param("badges-lone.amount")))
  );
  const actuator = new BrainTileActuatorDef("badges-lone.act", {
    key: "badges-lone.act",
    kind: "actuator",
    callDef,
    isAsync: false,
  });

  /** The parse result of the side `tiles`, the node map built from it, and the badges computed from both. */
  function badgesOf(tiles: IBrainTileDef[]) {
    const parseResult = parseBrainTiles(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const nodeMap = buildNodeMap(parseResult);
    return { parseResult, nodeMap, badges: computeTileBadges(parseResult, [], nodeMap) };
  }

  /** The expression of the first parameter entry the side's first call holds. */
  function wordNode(parseResult: ParseResult) {
    const call = parseResult.exprs.get(0);
    if (call.kind !== "actuator") assert.fail(`expected an actuator call, got ${call.kind}`);
    return call.parameters.get(0).expr;
  }

  test("the node map holds the word's parameter node", () => {
    const { parseResult, nodeMap } = badgesOf([actuator, speed]);
    const node = wordNode(parseResult);
    assert.equal(nodeMap.get(node.nodeId), node);
  });

  test("a word whose parameter declares optionalValue carries no badge", () => {
    const { badges } = badgesOf([actuator, speed]);
    assert.equal(badges.size, 0);
  });

  test("a word whose parameter requires a value carries a warning badge, on the word alone", () => {
    const { badges } = badgesOf([actuator, amount]);
    assert.deepEqual([...badges.keys()], [1]);
    assert.equal(badges.get(1)?.type, "warning");
  });

  test("a lone word in an expression stranded after the side's first marks its call's tiles as warnings", () => {
    // The stranded call is the side's surplus, whose diagnostic still lets the brain build.
    const { badges } = badgesOf([actuator, actuator, speed]);
    assert.deepEqual([...badges.keys()].sort(), [1, 2]);
    assert.equal(badges.get(1)?.type, "warning");
    assert.equal(badges.get(2)?.type, "warning");
  });
});

describe("a modifier its call's bag turns away", () => {
  const services = __test__createBrainServices();
  const quickly = new BrainTileModifierDef("badges-speed.quickly");
  const slowly = new BrainTileModifierDef("badges-speed.slowly");
  const callDef = mkCallDef(
    bag(
      optional(
        choice(repeated(mod("badges-speed.quickly"), { max: 3 }), repeated(mod("badges-speed.slowly"), { max: 3 }))
      )
    )
  );
  const actuator = new BrainTileActuatorDef("badges-speed.act", {
    key: "badges-speed.act",
    kind: "actuator",
    callDef,
    isAsync: false,
  });

  /** The badges computed for the side `tiles`. */
  function badgesOf(tiles: IBrainTileDef[]) {
    const parseResult = parseBrainTiles(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    return computeTileBadges(parseResult, [], buildNodeMap(parseResult));
  }

  test("each modifier of the choice's other branch carries a warning badge", () => {
    const badges = badgesOf([actuator, slowly, quickly, quickly]);
    assert.deepEqual([...badges.keys()].sort(), [2, 3]);
    assert.equal(badges.get(2)?.type, "warning");
    assert.equal(badges.get(3)?.type, "warning");
  });

  test("a modifier past its repeat's max carries a warning badge", () => {
    const badges = badgesOf([actuator, quickly, quickly, quickly, quickly]);
    assert.deepEqual([...badges.keys()], [4]);
    assert.equal(badges.get(4)?.type, "warning");
  });
});

describe("an assignment inside an argument value", () => {
  const services = __test__createBrainServices();
  const count = new BrainTileVariableDef(
    mkVariableTileId("badges-assign.count"),
    "count",
    CoreTypeIds.Number,
    "badges-assign.count"
  );
  const seven = new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, services);
  const assign = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
  const callDef = mkCallDef(bag(optional(param("anon.number", { anonymous: true }))));
  const actuator = new BrainTileActuatorDef("badges-assign.act", {
    key: "badges-assign.act",
    kind: "actuator",
    callDef,
    isAsync: false,
  });

  /** The parse result of the side `tiles` and the badges computed from it. */
  function badgesOf(tiles: IBrainTileDef[]) {
    const parseResult = parseBrainTiles(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    return { parseResult, badges: computeTileBadges(parseResult, [], buildNodeMap(parseResult)) };
  }

  test("the operator tile alone carries a badge, from the diagnostic of its own code", () => {
    const { parseResult, badges } = badgesOf([actuator, count, assign, seven]);
    assert.deepEqual(
      parseResult.diags.toArray().map((d) => d.code),
      [ParseDiagCode.AssignmentInArgumentValue]
    );
    assert.deepEqual([...badges.keys()], [2]);
  });
});

describe("a problem below an argument or an operand", () => {
  // Type checking gives an error node, and an operator over one, the failed
  // type, which neither an operator nor a slot judges; so the type
  // diagnostics add no badge to those the parse diagnostics give.
  const services = __test__createBrainServices();
  const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
  const add = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
  const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const amount = new BrainTileParameterDef("badges-problem.amount", CoreTypeIds.Number);
  services.edit.tiles.registerTileDef(amount);
  const callDef = mkCallDef(
    bag(optional(param("anon.number", { anonymous: true })), optional(param("badges-problem.amount")))
  );
  const actuator = new BrainTileActuatorDef("badges-problem.act", {
    key: "badges-problem.act",
    kind: "actuator",
    callDef,
    isAsync: false,
  });

  /** The DO side `tiles` type-checked, its badges with the rule's type diagnostics and with none. */
  function badgesOf(tiles: IBrainTileDef[]) {
    const result = parseRule(
      List.empty<IBrainTileDef>(),
      List.from(tiles),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const side = result.doParseResult;
    const nodeMap = buildNodeMap(side);
    return {
      typeDiags: result.typeInfo.diags.toArray(),
      badges: computeTileBadges(side, result.typeInfo.diags.toArray(), nodeMap),
      parseOnly: computeTileBadges(side, [], nodeMap),
    };
  }

  test("an argument whose value is an empty group: the group carries the parse badges alone", () => {
    // `amount (`: the group holds no expression and does not close. The group
    // is the word's value, so the word carries no badge of a missing value;
    // both parse diagnostics badge the opening parenthesis.
    const { typeDiags, badges, parseOnly } = badgesOf([actuator, amount, openParen]);
    assert.deepEqual(typeDiags, []);
    assert.deepEqual([...badges.entries()], [...parseOnly.entries()]);
    assert.deepEqual([...badges.keys()].sort(), [2]);
  });

  test("an operand that is an error node: one badge, the parse diagnostic's, on the operator", () => {
    // `1 +` as the actuator's bare value: the right operand is missing.
    const { typeDiags, badges, parseOnly } = badgesOf([actuator, one, add]);
    assert.deepEqual(typeDiags, []);
    assert.deepEqual([...badges.entries()], [...parseOnly.entries()]);
    assert.deepEqual([...badges.keys()], [2]);
  });
});

describe("an empty group and a stray tile each carry one badge", () => {
  // `( )`: the group holds no expression and closes at its parenthesis; the
  // missing expression is a zero-width error node, and the badge of an empty
  // span goes on the tile before it, the opening parenthesis. `1 )`: the
  // closing parenthesis after the side's first expression is a stray tile, an
  // error node holding no expression that no group holds, so it stands alone
  // as its own one diagnostic, on its own tile.
  const services = __test__createBrainServices();
  const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
  const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;

  /** The parse diagnostic codes of the side `tiles` and the badges computed from its parse. */
  function badgesOf(tiles: IBrainTileDef[]) {
    const parseResult = parseBrainTiles(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const codes = parseResult.diags.toArray().map((d) => d.code);
    return { codes, badges: computeTileBadges(parseResult, [], buildNodeMap(parseResult)) };
  }

  test("( ): one diagnostic and one badge, on the opening parenthesis", () => {
    const { codes, badges } = badgesOf([openParen, closeParen]);
    assert.deepEqual(codes, [ParseDiagCode.ExpectedExpressionInSubExpr]);
    assert.deepEqual([...badges.keys()], [0]);
  });

  test("1 ): one diagnostic and one warning badge, on the closing parenthesis", () => {
    const { codes, badges } = badgesOf([one, closeParen]);
    assert.deepEqual(codes, [ParseDiagCode.UnexpectedControlFlowInExpression]);
    assert.deepEqual([...badges.keys()], [1]);
    assert.equal(badges.get(1)?.type, "warning");
  });
});

describe("an error node that holds a healthy expression", () => {
  // A stray tile holds the operand after it, and a group's surplus holds the
  // group's expression: the error node badges its own span, and the healthy
  // expression it holds is visited as any expression is, so only its own
  // incomplete parts are badged. A missing operand is a zero-width error node;
  // its badge goes on the tile before it.
  const services = __test__createBrainServices();
  const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
  const add = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
  const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const fast = new BrainTileModifierDef("badges-healthy.fast");
  services.edit.tiles.registerTileDef(fast);
  const actuator = new BrainTileActuatorDef("badges-healthy.act", {
    key: "badges-healthy.act",
    kind: "actuator",
    callDef: mkCallDef(bag(optional(param("anon.number", { anonymous: true })), optional(mod("badges-healthy.fast")))),
    isAsync: false,
  });

  /** The badges of the DO side `tiles`, by tile index, with their type. */
  function badgesOf(tiles: IBrainTileDef[]): [number, TileBadge["type"]][] {
    const result = parseRule(
      List.empty<IBrainTileDef>(),
      List.from(tiles),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const side = result.doParseResult;
    const badges = computeTileBadges(side, result.typeInfo.diags.toArray(), buildNodeMap(side));
    return [...badges.entries()].map(([index, badge]): [number, TileBadge["type"]] => [index, badge.type]).sort();
  }

  test("1 + ) 1: the stray tile alone carries a badge; the operand it holds and the operator are clean", () => {
    assert.deepEqual(badgesOf([one, add, closeParen, one]), [[2, "warning"]]);
  });

  test("( 1 + 1 1 ): the group's surplus alone carries a badge; the sum it holds is clean", () => {
    assert.deepEqual(badgesOf([openParen, one, add, one, one, closeParen]), [[4, "warning"]]);
    assert.deepEqual(badgesOf([actuator, openParen, one, add, one, one, closeParen]), [[5, "warning"]]);
  });

  test("1 + ( ): an empty group is the operator's operand; its missing expression badges the opening parenthesis alone", () => {
    assert.deepEqual(badgesOf([one, add, openParen, closeParen]), [[2, "warning"]]);
  });

  test("act 1 + fast: the missing operand's badge is on the operator, and the modifier is clean", () => {
    assert.deepEqual(badgesOf([actuator, one, add, fast]), [[2, "warning"]]);
  });
});

describe("a trailing chain", () => {
  // A shaper's arguments are checked as a sensor's are; the editor finds the
  // node a type diagnostic names inside the chain, so its tile is badged.
  const services = __test__createBrainServices();
  const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
  const spotType = services.runtime.types.addStructType("BadgesChainSpot", { atomId: 2321, fields: List.empty() });
  const spot = new BrainTileVariableDef("badges-chain.spot", "spot", spotType, "badges-chain-spot");
  const gate = __test__mkShaperTileDef(
    "badges-chain.gate",
    { reads: "bit", produces: "bit" },
    bag(optional(param("anon.number", { anonymous: true })))
  );
  services.edit.tiles.registerTileDef(gate);

  test("1 gate $spot: the bare value the shaper's slot does not take is badged", () => {
    const result = parseRule(
      List.from<IBrainTileDef>([one, gate, spot]),
      List.empty<IBrainTileDef>(),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const side = result.whenParseResult;
    assert.deepEqual(
      result.typeInfo.diags.toArray().map((diag) => diag.code),
      [TypeDiagCode.DataTypeMismatch]
    );
    const badges = computeTileBadges(side, result.typeInfo.diags.toArray(), buildNodeMap(side));
    assert.deepEqual(
      [...badges.entries()].map(([index, badge]) => [index, badge.type]),
      [[2, "warning"]]
    );
  });
});

describe("a value shaper over an operand it cannot read", () => {
  // The shaper's node spans its operand and its own call; type checking
  // reports the operand it cannot read on the shaper, so the badge goes on the
  // shaper's own tile, never on the first tile of the operand.
  const services = __test__createBrainServices();
  const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
  const add = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
  const openParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const spotType = services.runtime.types.addStructType("BadgesShaperSpot", { atomId: 2322, fields: List.empty() });
  const spot = new BrainTileVariableDef("badges-shaper.spot", "spot", spotType, "badges-shaper-spot");
  const smooth = __test__mkShaperTileDef(
    "badges-shaper.smooth",
    { reads: "value", inputType: CoreTypeIds.Number, produces: "value", outputType: CoreTypeIds.Number },
    bag(optional(param("anon.number", { anonymous: true })))
  );
  services.edit.tiles.registerTileDef(smooth);

  /** The type diagnostic codes of the WHEN side `tiles` and its badges by tile index, with their type. */
  function badgesOf(tiles: IBrainTileDef[]) {
    const result = parseRule(
      List.from(tiles),
      List.empty<IBrainTileDef>(),
      List.from([services.edit.tiles]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const side = result.whenParseResult;
    const badges = computeTileBadges(side, result.typeInfo.diags.toArray(), buildNodeMap(side));
    return {
      codes: result.typeInfo.diags.toArray().map((diag) => diag.code),
      badges: [...badges.entries()].map(([index, badge]) => [index, badge.type]),
    };
  }

  test("$spot smooth: the shaper's tile is badged", () => {
    assert.deepEqual(badgesOf([spot, smooth]), { codes: [TypeDiagCode.DataTypeMismatch], badges: [[1, "warning"]] });
  });

  test("1 + ( $spot ) smooth 1: the shaper's tile is badged, not the group's or the sum's", () => {
    assert.deepEqual(badgesOf([one, add, openParen, spot, closeParen, smooth, one]), {
      codes: [TypeDiagCode.DataTypeMismatch],
      badges: [[5, "warning"]],
    });
  });
});

describe("the side's surplus", () => {
  // After the side's expression, the tiles to the end of the side are one
  // error node: each of them is painted with the kind of its code, a warning
  // (a problem the brain still builds with), and the first carries the one
  // diagnostic's badge.
  const services = __test__createBrainServices();
  const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
  const closeParen = services.edit.tiles.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;

  /** The diagnostic count of the side `tiles` and its badges by tile index, with their type. */
  function badgesOf(tiles: IBrainTileDef[]) {
    const parseResult = parseBrainTiles(
      List.from(tiles),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer
    );
    const badges = computeTileBadges(parseResult, [], buildNodeMap(parseResult));
    return {
      count: parseResult.diags.size(),
      badges: [...badges.entries()].map(([index, badge]): [number, TileBadge["type"]] => [index, badge.type]).sort(),
    };
  }

  test("1 1 1: one diagnostic; both surplus tiles carry a warning badge", () => {
    assert.deepEqual(badgesOf([one, one, one]), {
      count: 1,
      badges: [
        [1, "warning"],
        [2, "warning"],
      ],
    });
  });

  test("1 ) ): every tile of the surplus says what a surplus of one says", () => {
    // The messages are compared with each other, never with their wording.
    const messagesOf = (tiles: IBrainTileDef[]) => {
      const parseResult = parseBrainTiles(
        List.from(tiles),
        services.shared.conversions,
        services.runtime.types,
        services.app.localizer
      );
      return computeTileBadges(parseResult, [], buildNodeMap(parseResult));
    };
    const surplus = messagesOf([one, closeParen, closeParen]);
    const lone = messagesOf([one, closeParen]).get(1);
    assert.ok(lone);
    assert.deepEqual([surplus.get(1), surplus.get(2)], [lone, lone]);
  });

  test("1 ) 1: one diagnostic; the stray tile and the tile after it carry a warning badge", () => {
    assert.deepEqual(badgesOf([one, closeParen, one]), {
      count: 1,
      badges: [
        [1, "warning"],
        [2, "warning"],
      ],
    });
  });
});

describe("a badge's kind is the build severity of its diagnostic", () => {
  // The model under test: every badge `computeTileBadges` places reports a
  // diagnostic -- a parse diagnostic, a type diagnostic, or an error node,
  // whose code is its diagnostic's -- and its kind is what
  // `diagnosticSeverity` gives that code: "error" for a problem that stops the
  // brain from building (red), "warning" for a problem the brain still builds
  // with (yellow), and no badge for "info". Each diagnostic takes one tile by
  // the spans alone: the first of its span no diagnostic of an equal or
  // narrower span has reached, or the tile before an empty span. It badges
  // that tile with its own kind and message, except that a warning leaves an
  // error's badge standing. An error left with no tile takes the first tile of
  // its span showing a warning, so a problem that stops the brain from
  // building is never hidden behind one it builds with; a warning left with no
  // tile adds nothing. Painting an error node keeps an error badge over a
  // warning too.
  //
  // Messages are compared with the message a lone diagnostic of the same code
  // shows (`soleMessage`), never with their wording.
  const services = __test__createBrainServices();
  const reg = services.edit.tiles;
  const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
  const two = new BrainTileLiteralDef(CoreTypeIds.Number, 2, {}, services);
  const add = reg.get(mkOperatorTileId(CoreOpId.Add))!;
  const assign = reg.get(mkOperatorTileId(CoreOpId.Assign))!;
  const sub = reg.get(mkOperatorTileId(CoreOpId.Subtract))!;
  const openParen = reg.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
  const closeParen = reg.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;
  const amount = new BrainTileParameterDef("badges-kind.amount", CoreTypeIds.Number);
  reg.registerTileDef(amount);
  const count = new BrainTileVariableDef(
    mkVariableTileId("badges-kind.count"),
    "count",
    CoreTypeIds.Number,
    "badges-kind.count"
  );
  const actuator = new BrainTileActuatorDef("badges-kind.act", {
    key: "badges-kind.act",
    kind: "actuator",
    callDef: mkCallDef(bag(optional(param("anon.number", { anonymous: true })), optional(param("badges-kind.amount")))),
    isAsync: false,
  });
  const textActuator = new BrainTileActuatorDef("badges-kind.say", {
    key: "badges-kind.say",
    kind: "actuator",
    callDef: mkCallDef(bag(optional(param("anon.string", { anonymous: true })))),
    isAsync: false,
  });
  /** A head-only sensor tile, which stands on the WHEN side alone. */
  const sees = new BrainTileSensorDef(
    "badges-kind.sees",
    {
      key: "badges-kind.sees",
      kind: "sensor",
      callDef: mkCallDef(bag()),
      isAsync: false,
      outputType: CoreTypeIds.Boolean,
    },
    { headOnly: true }
  );
  const vecType = services.runtime.types.addStructType("BadgesKindVec", {
    atomId: 29101,
    fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
  });
  const accessorX = new BrainTileAccessorDef(vecType, "x", CoreTypeIds.Number);
  const vecReading = new BrainTileSensorDef("badges-kind.vec", {
    key: "badges-kind.vec",
    kind: "sensor",
    callDef: mkCallDef(bag()),
    isAsync: false,
    outputType: vecType,
  });
  /** An actuator reading a Number WHEN result. */
  const reply = new BrainTileActuatorDef(
    "badges-kind.reply",
    { key: "badges-kind.reply", kind: "actuator", callDef: mkCallDef(bag()), isAsync: false },
    { consumesWhenResult: CoreTypeIds.Number }
  );
  /** An actuator reading a Number WHEN result and requiring a bare Number. */
  const replyWithValue = new BrainTileActuatorDef(
    "badges-kind.replyValue",
    {
      key: "badges-kind.replyValue",
      kind: "actuator",
      callDef: mkCallDef(bag(param("anon.number", { anonymous: true }))),
      isAsync: false,
    },
    { consumesWhenResult: CoreTypeIds.Number }
  );
  /** A literal requiring a capability no tile in these sides provides. */
  const gated = new BrainTileLiteralDef(CoreTypeIds.Number, 42, { requirements: new BitSet().set(8) }, services);
  /** An output value no tile in these sides provides. */
  const signal = new BrainTileOutputDef(CoreTypeIds.Number, "badges-kind-signal");
  /** A sensor reporting on the rule above its own. */
  const siblingReader = new BrainTileSensorDef(
    "badges-kind.sibling",
    {
      key: "badges-kind.sibling",
      kind: "sensor",
      callDef: mkCallDef(bag()),
      isAsync: false,
      outputType: CoreTypeIds.Boolean,
    },
    { capabilities: new BitSet().set(CoreCapabilityBits.RequiresPrecedingSiblingRule) }
  );

  type Row = [index: number, type: TileBadge["type"], message: string];

  /** The badges of one side of the rule `when` / `do`, sorted by tile index, as the editor computes them. */
  function badgesOf(
    side: "when" | "do",
    tiles: IBrainTileDef[],
    opts: { hasPrecedingSibling?: boolean; trigger?: RuleTriggerMode } = {}
  ): { rows: Row[]; typeCodes: DiagCode[]; trigger: TileBadge | undefined } {
    const result = parseRule(
      List.from(side === "when" ? tiles : []),
      List.from(side === "do" ? tiles : []),
      List.from([reg]),
      services.shared.conversions,
      services.runtime.types,
      services.app.localizer,
      undefined,
      undefined,
      undefined,
      opts.hasPrecedingSibling ?? true,
      opts.trigger ?? RuleTriggerMode.When
    );
    const parsed = side === "when" ? result.whenParseResult : result.doParseResult;
    const nodeMap = buildNodeMap(parsed);
    const typeDiags = result.typeInfo.diags.toArray().filter((d) => nodeMap.has(d.nodeId));
    const badges = computeTileBadges(parsed, typeDiags, nodeMap);
    return {
      rows: [...badges.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([index, badge]): Row => [index, badge.type, badge.message]),
      typeCodes: typeDiags.map((d) => d.code),
      trigger: computeTriggerBadge(result.whenParseResult),
    };
  }

  /** A parse result holding one empty expression and the diagnostics `diags`, each a code and a span. */
  function fabricated(diags: [code: DiagCode, from: number, to: number][]): ParseResult {
    return {
      exprs: List.from([{ nodeId: 0, kind: "empty" }]),
      diags: List.from<ParseDiag>(diags.map(([code, from, to]) => ({ code, message: "", span: { from, to } }))),
      nextNodeId: 1,
    } as unknown as ParseResult;
  }

  /** A parse result holding the expressions `exprs`, the first the side's expression and any after it its surplus, and no diagnostics. */
  function painted(exprs: { code: DiagCode; from: number; to: number }[]): ParseResult {
    return {
      exprs: List.from(
        exprs.map(({ code, from, to }, nodeId) => ({
          nodeId,
          kind: "errorExpr",
          code,
          message: "",
          span: { from, to },
        }))
      ),
      diags: List.empty<ParseDiag>(),
      nextNodeId: exprs.length,
    } as unknown as ParseResult;
  }

  /** The message the badge of a lone diagnostic of `code` over one tile shows. */
  function soleMessage(code: DiagCode): string {
    const message = computeTileBadges(fabricated([[code, 0, 1]]), [], new Map()).get(0)?.message;
    assert.ok(message !== undefined, `a lone diagnostic of code ${code} badges its tile`);
    return message;
  }

  test("every parse and type code takes the kind of its severity, and an info code none", () => {
    const codes = [...Object.values(ParseDiagCode), ...Object.values(TypeDiagCode)].filter(
      (value): value is ParseDiagCode | TypeDiagCode => typeof value === "number"
    );
    const kinds = new Set<string | undefined>();
    for (const code of codes) {
      const severity = diagnosticSeverity(code);
      const kind = diagBadgeKind(code);
      kinds.add(kind);
      assert.equal(kind, severity === "info" ? undefined : severity, `code ${code}`);
    }
    assert.deepEqual([...kinds].sort(), ["error", "warning", undefined].sort(), "the codes span all three answers");
  });

  test("every code the editor can show has a message of its own", () => {
    // A code with no entry in the message tables shows the fallback, which a
    // number no code has (-1) shows. Excluded: the `Unused_` placeholders,
    // which no diagnostic carries, and `DataTypeConverted`, an "info" code,
    // which places no badge.
    const fallback = soleMessage(-1 as DiagCode);
    const members = [...Object.entries(ParseDiagCode), ...Object.entries(TypeDiagCode)].filter(
      ([, value]) => typeof value === "number"
    ) as [string, ParseDiagCode | TypeDiagCode][];
    let walked = 0;
    for (const [name, code] of members) {
      if (name.startsWith("Unused_") || code === TypeDiagCode.DataTypeConverted) continue;
      walked++;
      assert.notEqual(soleMessage(code), fallback, `${name} has a message of its own`);
    }
    assert.ok(walked > 20, `walked ${walked} codes`);
  });

  test("a painted warning does not replace a painted error on one tile", () => {
    // Two error nodes over tile 0: the side's expression, of an error code,
    // and its surplus, of a warning code, painted after it. The parser never
    // makes an error node of an error code, so this case is built by hand;
    // painting keeps an error badge over a warning, as placing a diagnostic
    // does.
    const error = { code: ParseDiagCode.TilePlacementSideMismatch, from: 0, to: 1 };
    const warning = { code: ParseDiagCode.UnexpectedExpressionAfterExpression, from: 0, to: 1 };
    const both = computeTileBadges(painted([error, warning]), [], new Map()).get(0);
    const errorAlone = computeTileBadges(painted([error]), [], new Map()).get(0);
    assert.equal(errorAlone?.type, "error");
    assert.deepEqual(both, errorAlone);
    assert.notEqual(errorAlone?.message, soleMessage(warning.code), "the two say different things");
  });

  describe("a missing operand after a group carries one badge, the diagnostic's, on the tile before the gap", () => {
    // The left operand or assignment target is a group; the zero-width
    // diagnostic badges the operator after it, and the group's closing
    // parenthesis carries nothing.
    const missing = () => soleMessage(ParseDiagCode.ExpectedExpressionInSubExpr);

    test("( 1 ) +", () => {
      assert.deepEqual(badgesOf("do", [openParen, one, closeParen, add]).rows, [[3, "warning", missing()]]);
    });

    test("act ( 1 ) +", () => {
      assert.deepEqual(badgesOf("do", [actuator, openParen, one, closeParen, add]).rows, [[4, "warning", missing()]]);
    });

    test("( 1 + 2 ) -", () => {
      assert.deepEqual(badgesOf("do", [openParen, one, add, two, closeParen, sub]).rows, [[5, "warning", missing()]]);
    });

    test("act amount ( 1 ) +", () => {
      assert.deepEqual(badgesOf("do", [actuator, amount, openParen, one, closeParen, add]).rows, [
        [5, "warning", missing()],
      ]);
    });

    test("( sees ) + on a DO side: the operand's own placement badge, and one for the missing operand", () => {
      assert.deepEqual(badgesOf("do", [openParen, sees, closeParen, add]).rows, [
        [1, "error", soleMessage(ParseDiagCode.TilePlacementSideMismatch)],
        [3, "warning", missing()],
      ]);
    });

    test("( count ) =", () => {
      assert.deepEqual(badgesOf("do", [openParen, count, closeParen, assign]).rows, [[3, "warning", missing()]]);
    });
  });

  describe("a code that stops the brain from building gives an error badge", () => {
    test("a sensor on a DO side", () => {
      assert.deepEqual(badgesOf("do", [sees]).rows, [
        [0, "error", soleMessage(ParseDiagCode.TilePlacementSideMismatch)],
      ]);
    });

    test("an actuator on a WHEN side", () => {
      assert.deepEqual(badgesOf("when", [actuator, one]).rows, [
        [0, "error", soleMessage(ParseDiagCode.TilePlacementSideMismatch)],
      ]);
    });

    test("a tile reading a WHEN result where none is available", () => {
      assert.deepEqual(badgesOf("do", [reply]).rows, [
        [0, "error", soleMessage(ParseDiagCode.TileWhenResultUnavailable)],
      ]);
    });

    test("a tile gated on a capability no tile provides", () => {
      assert.deepEqual(badgesOf("do", [actuator, gated]).rows, [
        [1, "error", soleMessage(ParseDiagCode.TileRequirementsNotProvided)],
      ]);
    });

    test("an output value with no tile providing it", () => {
      assert.deepEqual(badgesOf("do", [actuator, signal]).rows, [
        [1, "error", soleMessage(ParseDiagCode.OutputTileMissingProvider)],
      ]);
    });

    test("a consumer standing before its only provider on the side", () => {
      // A gated tile sees a provider earlier on its own side once the
      // provider's call has ended, never one after it.
      const beacon = new BrainTileSensorDef(
        "badges-kind.beacon",
        {
          key: "badges-kind.beacon",
          kind: "sensor",
          callDef: mkCallDef(bag()),
          isAsync: false,
          outputType: CoreTypeIds.Number,
        },
        {
          capabilities: new BitSet().set(8),
          providedOutputs: List.from([signal.outputKey]),
        }
      );
      const greaterThan = reg.get(mkOperatorTileId(CoreOpId.GreaterThan))!;
      assert.deepEqual(badgesOf("when", [signal, greaterThan, beacon]).rows, [
        [0, "error", soleMessage(ParseDiagCode.OutputTileMissingProvider)],
      ]);
      assert.deepEqual(badgesOf("when", [gated, greaterThan, beacon]).rows, [
        [0, "error", soleMessage(ParseDiagCode.TileRequirementsNotProvided)],
      ]);
      assert.deepEqual(badgesOf("when", [beacon, greaterThan, signal]).rows, [], "after the provider's call");
    });

    test("a tile needing a rule above it, in the first rule at its level", () => {
      assert.deepEqual(badgesOf("when", [siblingReader], { hasPrecedingSibling: false }).rows, [
        [0, "error", soleMessage(ParseDiagCode.NoPrecedingSiblingRule)],
      ]);
    });

    test("a field read from a value of another type", () => {
      const { rows, typeCodes } = badgesOf("do", [actuator, one, accessorX]);
      assert.deepEqual(typeCodes, [TypeDiagCode.AccessorBaseTypeMismatch]);
      assert.deepEqual(rows, [[1, "error", soleMessage(TypeDiagCode.AccessorBaseTypeMismatch)]]);
    });

    test("a trigger mode with no rule above it badges the switch, and no tile", () => {
      const { rows, trigger } = badgesOf("when", [one], {
        hasPrecedingSibling: false,
        trigger: RuleTriggerMode.Then,
      });
      assert.deepEqual(rows, []);
      assert.equal(trigger?.type, "error");
    });
  });

  describe("an error node's code is a problem the brain still builds with, so its tiles carry warning badges", () => {
    test("1 ): a stray tile", () => {
      assert.deepEqual(badgesOf("do", [one, closeParen]).rows, [
        [1, "warning", soleMessage(ParseDiagCode.UnexpectedControlFlowInExpression)],
      ]);
    });

    test("1 2 1: a side's surplus, every tile a warning showing the diagnostic", () => {
      const { rows } = badgesOf("when", [one, two, one]);
      assert.deepEqual(
        rows.map(([index, type]) => [index, type]),
        [
          [1, "warning"],
          [2, "warning"],
        ]
      );
      const message = soleMessage(ParseDiagCode.UnexpectedExpressionAfterExpression);
      assert.ok(rows.every((row) => row[2] === message));
    });

    test("1 = 2: an invalid assignment target, painted over the whole assignment", () => {
      const { rows } = badgesOf("do", [one, assign, two]);
      assert.deepEqual(
        rows.map(([index, type]) => [index, type]),
        [
          [0, "warning"],
          [1, "warning"],
          [2, "warning"],
        ]
      );
      const message = soleMessage(ParseDiagCode.InvalidAssignmentTarget);
      assert.ok(rows.every((row) => row[2] === message));
    });

    test("act 1 = 2: an assignment as an argument value, its target taking none", () => {
      const { rows } = badgesOf("do", [actuator, one, assign, two]);
      assert.deepEqual(rows[0], [1, "warning", soleMessage(ParseDiagCode.AssignmentInArgumentValue)]);
      assert.deepEqual(
        rows.map(([, type]) => type),
        ["warning", "warning", "warning"]
      );
    });
  });

  describe("a warning code keeps its warning badge", () => {
    test("1 +: a missing operand", () => {
      assert.deepEqual(badgesOf("do", [one, add]).rows, [
        [1, "warning", soleMessage(ParseDiagCode.ExpectedExpressionInSubExpr)],
      ]);
    });

    test("a value of a type its slot does not take", () => {
      const { rows, typeCodes } = badgesOf("do", [actuator, vecReading]);
      assert.deepEqual(typeCodes, [TypeDiagCode.DataTypeMismatch]);
      assert.deepEqual(rows, [[1, "warning", soleMessage(TypeDiagCode.DataTypeMismatch)]]);
    });

    test("a converted value places no badge", () => {
      const { rows, typeCodes } = badgesOf("do", [textActuator, one]);
      assert.deepEqual(typeCodes, [TypeDiagCode.DataTypeConverted]);
      assert.deepEqual(rows, []);
    });
  });

  describe("an error badge and a warning badge on one tile", () => {
    test("an error diagnostic after an equally narrow warning one takes the tile", () => {
      // The call misses its bare value (a warning) and reads a WHEN result no
      // rule gives (an error); both span the call's one tile.
      assert.deepEqual(badgesOf("do", [replyWithValue]).rows, [
        [0, "error", soleMessage(ParseDiagCode.TileWhenResultUnavailable)],
      ]);
    });

    test("an error diagnostic takes a tile an error node painted as a warning", () => {
      // The sensor is the side's surplus (a warning) and stands on a DO side (an error).
      assert.deepEqual(badgesOf("do", [actuator, one, sees]).rows, [
        [2, "error", soleMessage(ParseDiagCode.TilePlacementSideMismatch)],
      ]);
    });

    /** Every badge `diags` give, each a code and a span, sorted by tile index. */
    function rowsOf(diags: [code: DiagCode, from: number, to: number][]): Row[] {
      return [...computeTileBadges(fabricated(diags), [], new Map()).entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([index, badge]): Row => [index, badge.type, badge.message]);
    }
    const error = ParseDiagCode.TilePlacementSideMismatch;
    const warning = ParseDiagCode.UnexpectedControlFlowInExpression;

    test("a narrow warning then a wide error: two tiles, each badge its own", () => {
      // The warning takes tile 0; the error is no narrower there, so it takes
      // tile 1, the next of its span.
      assert.deepEqual(
        rowsOf([
          [warning, 0, 1],
          [error, 0, 2],
        ]),
        [
          [0, "warning", soleMessage(warning)],
          [1, "error", soleMessage(error)],
        ]
      );
    });

    test("a wide error then a narrow warning: one tile, the error's", () => {
      // The error takes tile 0; the warning is narrower and reaches tile 0 too,
      // where it leaves the error's badge standing. Tile 1 carries nothing.
      assert.deepEqual(
        rowsOf([
          [error, 0, 2],
          [warning, 0, 1],
        ]),
        [[0, "error", soleMessage(error)]]
      );
    });

    test("an error left with no tile takes the first tile of its span showing a warning", () => {
      assert.deepEqual(
        rowsOf([
          [warning, 0, 1],
          [error, 0, 1],
        ]),
        [[0, "error", soleMessage(error)]]
      );
    });

    test("a warning left with no tile adds nothing", () => {
      const other = ParseDiagCode.UnexpectedExpressionAfterExpression;
      assert.deepEqual(
        rowsOf([
          [error, 0, 1],
          [warning, 0, 1],
        ]),
        [[0, "error", soleMessage(error)]]
      );
      assert.deepEqual(
        rowsOf([
          [warning, 0, 1],
          [other, 0, 1],
        ]),
        [[0, "warning", soleMessage(warning)]]
      );
    });

    test("between two warnings the narrower gives the message", () => {
      const wide = ParseDiagCode.UnexpectedExpressionAfterExpression;
      const narrow = ParseDiagCode.UnexpectedControlFlowInExpression;
      const badges = computeTileBadges(
        fabricated([
          [wide, 0, 2],
          [narrow, 0, 1],
        ]),
        [],
        new Map()
      );
      assert.deepEqual(badges.get(0), { type: "warning", message: soleMessage(narrow) });
    });
  });
});
