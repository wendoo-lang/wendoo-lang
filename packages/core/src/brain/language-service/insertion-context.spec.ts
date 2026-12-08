/**
 * Characterization suite for buildInsertionContext, over the side's full tile
 * list and an optional position index: at the end of the side the expression
 * is parsed from the full list; at an index inside the side the context equals
 * the context for appending to the tiles before that index.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { type ReadonlyList, UniqueSet } from "@wendoo/core";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { CoreControlFlowId, mkControlFlowTileId, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { InsertionContext } from "@wendoo/core/brain/language-service";
import { buildInsertionContext, parseTilesForSuggestions } from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

function coreTile(tileId: string): IBrainTileDef {
  const tileDef = services.edit.tiles.get(tileId);
  assert.ok(tileDef, `core tile not registered: ${tileId}`);
  return tileDef;
}

function openParenTile(): IBrainTileDef {
  return coreTile(mkControlFlowTileId(CoreControlFlowId.OpenParen));
}

function closeParenTile(): IBrainTileDef {
  return coreTile(mkControlFlowTileId(CoreControlFlowId.CloseParen));
}

/** A rule whose WHEN side holds the given tiles, built through the real model API. */
function ruleWithWhenTiles(brain: BrainDef, tiles: readonly IBrainTileDef[]): BrainRuleDef {
  const rule = brain.pages().get(0).children().get(0) as BrainRuleDef;
  for (const tileDef of tiles) {
    rule.when().appendTile(tileDef);
  }
  return rule;
}

function numberLiteralTile(brain: BrainDef, value: number): IBrainTileDef {
  const tileDef = new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, services);
  const existing = brain.catalog().get(tileDef.tileId);
  if (existing) return existing;
  brain.catalog().registerTileDef(tileDef);
  return tileDef;
}

describe("buildInsertionContext -- appending to the whole side", () => {
  test("parses the expression from the full existing tile list", () => {
    const brain = BrainDef.emptyBrainDef(services);
    const rule = ruleWithWhenTiles(brain, [numberLiteralTile(brain, 5)]);
    const tiles = rule.when().tiles();

    const context = buildInsertionContext({
      conversions: services.shared.conversions,
      typeRegistry: services.runtime.types,
      side: RuleSide.When,
      existingTiles: tiles,
    });

    assert.equal(context.ruleSide, RuleSide.When);
    assert.equal(
      context.expr?.kind,
      parseTilesForSuggestions(tiles, services.shared.conversions, services.runtime.types).kind
    );
    assert.equal(context.expr?.kind, "literal");
    assert.equal(context.unclosedParenDepth, 0);
  });

  test("an empty tile list parses to an empty expression with zero paren depth", () => {
    const brain = BrainDef.emptyBrainDef(services);
    const rule = ruleWithWhenTiles(brain, []);

    const context = buildInsertionContext({
      conversions: services.shared.conversions,
      typeRegistry: services.runtime.types,
      side: RuleSide.Do,
      existingTiles: rule.do().tiles(),
    });

    assert.equal(context.ruleSide, RuleSide.Do);
    assert.equal(context.expr?.kind, "empty");
    assert.equal(context.unclosedParenDepth, 0);
  });

  test("counts unclosed parens across the existing tiles", () => {
    const brain = BrainDef.emptyBrainDef(services);
    const rule = ruleWithWhenTiles(brain, [openParenTile(), openParenTile(), numberLiteralTile(brain, 1)]);

    const context = buildInsertionContext({
      conversions: services.shared.conversions,
      typeRegistry: services.runtime.types,
      side: RuleSide.When,
      existingTiles: rule.when().tiles(),
    });

    assert.equal(context.unclosedParenDepth, 2);
  });

  test("passes capability, output-key, rule, and expected-type inputs through unchanged", () => {
    const brain = BrainDef.emptyBrainDef(services);
    const rule = ruleWithWhenTiles(brain, []);
    const capabilities = new BitSet();
    const outputKeys = new UniqueSet<string>();

    const context = buildInsertionContext({
      conversions: services.shared.conversions,
      typeRegistry: services.runtime.types,
      side: RuleSide.When,
      expectedType: CoreTypeIds.Number,
      availableCapabilities: capabilities,
      availableOutputKeys: outputKeys,
      ruleDef: rule,
      existingTiles: rule.when().tiles(),
    });

    assert.equal(context.expectedType, CoreTypeIds.Number);
    assert.equal(context.availableCapabilities, capabilities);
    assert.equal(context.availableOutputKeys, outputKeys);
    assert.equal(context.ruleDef, rule);
  });
});

describe("buildInsertionContext -- the position index", () => {
  /** The WHEN tiles `[(] [3] [4]`: an unclosed group holding a second expression. */
  function threeTiles(): ReadonlyList<IBrainTileDef> {
    const brain = BrainDef.emptyBrainDef(services);
    return ruleWithWhenTiles(brain, [openParenTile(), numberLiteralTile(brain, 3), numberLiteralTile(brain, 4)])
      .when()
      .tiles();
  }

  /** The context fields at `positionIndex` of `tiles`. */
  function at(tiles: ReadonlyList<IBrainTileDef>, positionIndex: number | undefined) {
    return contextFields(
      buildInsertionContext({
        conversions: services.shared.conversions,
        typeRegistry: services.runtime.types,
        side: RuleSide.When,
        positionIndex,
        existingTiles: tiles,
      })
    );
  }

  test("index 0 is the start of the side", () => {
    const fields = at(threeTiles(), 0);
    assert.equal(fields.expr?.kind, "empty");
    assert.equal(fields.unclosedParenDepth, 0);
  });

  test("an index inside the side reads the tiles before it", () => {
    const tiles = threeTiles();
    const appended = buildInsertionContext({
      conversions: services.shared.conversions,
      typeRegistry: services.runtime.types,
      side: RuleSide.When,
      existingTiles: tiles.slice(0, 2),
    });
    assert.deepEqual(at(tiles, 2), contextFields(appended));
    assert.equal(at(tiles, 2).unclosedParenDepth, 1);
  });

  test("an index equal to the tile count is the end of the side", () => {
    const tiles = threeTiles();
    assert.deepEqual(at(tiles, 3), at(tiles, undefined));
  });

  test("an index above the tile count is the end of the side", () => {
    const tiles = threeTiles();
    assert.deepEqual(at(tiles, 7), at(tiles, undefined));
  });

  test("an index below 0 is index 0", () => {
    const tiles = threeTiles();
    assert.deepEqual(at(tiles, -1), at(tiles, 0));
    assert.equal(at(tiles, -1).expr?.kind, "empty");
  });
});

/** The fields of `context` that describe the tiles before the position. */
function contextFields(context: InsertionContext) {
  return {
    expr: context.expr,
    holdsSecondExpr: context.holdsSecondExpr,
    unclosedParenDepth: context.unclosedParenDepth,
  };
}

describe("buildInsertionContext -- a position inside the side", () => {
  /** The context at `positionIndex` of `tiles` and the context for appending to the tiles before it. */
  function atAndAppended(tiles: ReadonlyList<IBrainTileDef>, positionIndex: number) {
    return {
      at: contextFields(
        buildInsertionContext({
          conversions: services.shared.conversions,
          typeRegistry: services.runtime.types,
          side: RuleSide.When,
          positionIndex,
          existingTiles: tiles,
        })
      ),
      appended: contextFields(
        buildInsertionContext({
          conversions: services.shared.conversions,
          typeRegistry: services.runtime.types,
          side: RuleSide.When,
          existingTiles: tiles.slice(0, positionIndex),
        })
      ),
    };
  }

  test("in place of a tile, the context equals appending to the tiles before it", () => {
    const brain = BrainDef.emptyBrainDef(services);
    const rule = ruleWithWhenTiles(brain, [numberLiteralTile(brain, 5), numberLiteralTile(brain, 6)]);
    const tiles = rule.when().tiles();

    const { at, appended } = atAndAppended(tiles, 1);
    assert.deepEqual(at, appended);
    assert.equal(at.expr?.kind === "literal" ? at.expr.span.to : undefined, 1, "the replaced tile is not read");
  });

  test("before a tile, the context equals appending to the tiles before it", () => {
    const brain = BrainDef.emptyBrainDef(services);
    const rule = ruleWithWhenTiles(brain, [openParenTile(), numberLiteralTile(brain, 3), closeParenTile()]);
    const tiles = rule.when().tiles();

    const { at, appended } = atAndAppended(tiles, 2);
    assert.deepEqual(at, appended);
    assert.equal(at.unclosedParenDepth, 1, "the close paren behind the position is not counted");
  });

  test("in place of a balanced open paren, the context is that of an empty side", () => {
    const brain = BrainDef.emptyBrainDef(services);
    const rule = ruleWithWhenTiles(brain, [openParenTile(), numberLiteralTile(brain, 1), closeParenTile()]);

    const { at, appended } = atAndAppended(rule.when().tiles(), 0);
    assert.deepEqual(at, appended);
    assert.equal(at.expr?.kind, "empty");
    assert.equal(at.unclosedParenDepth, 0);
  });

  test("a second expression among the tiles before the position is carried", () => {
    const brain = BrainDef.emptyBrainDef(services);
    const rule = ruleWithWhenTiles(brain, [
      numberLiteralTile(brain, 5),
      numberLiteralTile(brain, 6),
      numberLiteralTile(brain, 7),
    ]);

    const { at, appended } = atAndAppended(rule.when().tiles(), 2);
    assert.deepEqual(at, appended);
    assert.equal(at.holdsSecondExpr, true);
  });
});
