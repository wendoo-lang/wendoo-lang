import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { IBrainActionTileDef, IBrainTileDef, ParseDiag, ParseResult } from "@wendoo/core/brain";
import { CoreControlFlowId, mkControlFlowTileId, mkOperatorTileId, mkVariableTileId } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { ParseDiagCode, parseBrainTiles, parseRule } from "@wendoo/core/brain/compiler";
import {
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileParameterDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import { bag, CoreOpId, CoreTypeIds, choice, mkCallDef, mod, optional, param, repeated } from "@wendoo/core/runtime";
import {
  applyBrokenTileBadges,
  BROKEN_TILE_BADGE_MESSAGE,
  buildNodeMap,
  computeTileBadges,
  computeTriggerBadge,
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
    assert.notEqual(badges[0]?.message, badges[1]?.message);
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

  test("a lone word in an expression stranded after the side's first marks its call's tiles as errors", () => {
    const { badges } = badgesOf([actuator, actuator, speed]);
    assert.deepEqual([...badges.keys()].sort(), [1, 2]);
    assert.equal(badges.get(1)?.type, "error");
    assert.equal(badges.get(2)?.type, "error");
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

  test("each modifier of the choice's other branch carries an error badge", () => {
    const badges = badgesOf([actuator, slowly, quickly, quickly]);
    assert.deepEqual([...badges.keys()].sort(), [2, 3]);
    assert.equal(badges.get(2)?.type, "error");
    assert.equal(badges.get(3)?.type, "error");
  });

  test("a modifier past its repeat's max carries an error badge", () => {
    const badges = badgesOf([actuator, quickly, quickly, quickly, quickly]);
    assert.deepEqual([...badges.keys()], [4]);
    assert.equal(badges.get(4)?.type, "error");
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

  test("1 ): one diagnostic and one error badge, on the closing parenthesis", () => {
    const { codes, badges } = badgesOf([one, closeParen]);
    assert.deepEqual(codes, [ParseDiagCode.UnexpectedControlFlowInExpression]);
    assert.deepEqual([...badges.keys()], [1]);
    assert.equal(badges.get(1)?.type, "error");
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
    assert.deepEqual(badgesOf([one, add, closeParen, one]), [[2, "error"]]);
  });

  test("( 1 + 1 1 ): the group's surplus alone carries a badge; the sum it holds is clean", () => {
    assert.deepEqual(badgesOf([openParen, one, add, one, one, closeParen]), [[4, "error"]]);
    assert.deepEqual(badgesOf([actuator, openParen, one, add, one, one, closeParen]), [[5, "error"]]);
  });

  test("1 + ( ): an empty group is the operator's operand; its missing expression badges the opening parenthesis alone", () => {
    assert.deepEqual(badgesOf([one, add, openParen, closeParen]), [[2, "warning"]]);
  });

  test("act 1 + fast: the missing operand's badge is on the operator, and the modifier is clean", () => {
    assert.deepEqual(badgesOf([actuator, one, add, fast]), [[2, "warning"]]);
  });
});

describe("the side's surplus", () => {
  // After the side's expression, the tiles to the end of the side are one
  // error node: each of them is painted as an error, and the first carries
  // the one diagnostic's badge.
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

  test("1 1 1: one diagnostic; both surplus tiles carry an error badge", () => {
    assert.deepEqual(badgesOf([one, one, one]), {
      count: 1,
      badges: [
        [1, "error"],
        [2, "error"],
      ],
    });
  });

  test("1 ) ): the first surplus tile shows the diagnostic's message, a later one the painting's", () => {
    // The messages are compared with each other and with a one-tile surplus,
    // never with their wording: the first `)` shows what the lone stray
    // parenthesis of `1 )` shows, and the second `)` shows something else.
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
    const lone = messagesOf([one, closeParen]);
    assert.equal(surplus.get(1)?.message, lone.get(1)?.message, "the first surplus tile carries the diagnostic");
    assert.notEqual(surplus.get(2)?.message, surplus.get(1)?.message, "a later surplus tile carries the painting");
    assert.equal(surplus.get(2)?.type, "error");
  });

  test("1 ) 1: one diagnostic; the stray tile and the tile after it carry an error badge", () => {
    assert.deepEqual(badgesOf([one, closeParen, one]), {
      count: 1,
      badges: [
        [1, "error"],
        [2, "error"],
      ],
    });
  });
});
