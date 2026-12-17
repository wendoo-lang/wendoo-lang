/**
 * The tile picker around a trailing chain. A side whose tiles before the
 * position end in a chain is offered nothing: one guard in `suggestTiles`
 * skips every live reading whose root is a shaper. A shaper is never offered where a value
 * starts, as it begins no value. The tiles are those of the shaper-chain
 * fixture (`../__fixtures__/shaper-chain.ts`, whose header lists them).
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import { type IBrainTileDef, mkOperatorTileId, RuleSide } from "@wendoo/core/brain";
import { buildInsertionContext, suggestTiles, type TileSuggestionResult } from "@wendoo/core/brain/language-service";
import { BrainTileLiteralDef } from "@wendoo/core/brain/tiles";
import { CoreOpId, CoreTypeIds } from "@wendoo/core/runtime";
import { createShaperChainFixture, type ShaperChainFixture } from "../__fixtures__/shaper-chain";

let fixture: ShaperChainFixture;
let one: IBrainTileDef;
let plus: IBrainTileDef;

before(() => {
  fixture = createShaperChainFixture();
  one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, fixture.services);
  const add = fixture.services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add));
  assert.ok(add);
  plus = add;
});

/** The offer after `tiles` on `side`. */
function offerAfter(side: RuleSide, tiles: IBrainTileDef[]): TileSuggestionResult {
  return suggestTiles(
    buildInsertionContext({ side, existingTiles: List.from(tiles) }),
    fixture.catalogs,
    fixture.services
  );
}

/** The tile ids of an offer, exact and with a conversion. */
function offered(offer: TileSuggestionResult): string[] {
  return [...offer.exact.toArray(), ...offer.withConversion.toArray()].map((s) => s.tileDef.tileId);
}

describe("a side that ends in a trailing chain is offered nothing", () => {
  test("after a shaper, a shaper's argument or a hole in it", () => {
    const { src, once, gate, inv } = fixture.tiles;
    assert.deepEqual(offered(offerAfter(RuleSide.When, [src, once])), []);
    assert.deepEqual(offered(offerAfter(RuleSide.When, [src, once, inv])), []);
    assert.deepEqual(offered(offerAfter(RuleSide.When, [src, gate])), []);
    assert.deepEqual(offered(offerAfter(RuleSide.When, [src, gate, one])), []);
    assert.deepEqual(offered(offerAfter(RuleSide.When, [src, gate, one, plus])), []);
  });

  test("on a DO side too", () => {
    const { rec, once } = fixture.tiles;
    assert.deepEqual(offered(offerAfter(RuleSide.Do, [rec, once])), []);
  });

  test("before the chain the offer stands", () => {
    const { src } = fixture.tiles;
    assert.ok(offered(offerAfter(RuleSide.When, [src])).length > 0, "the operators after `src` are offered");
  });
});

describe("a shaper is not offered where a value starts", () => {
  test("at the start of a side and after an operator", () => {
    const shaperIds = new Set(
      fixture.services.edit.tiles
        .getAll()
        .toArray()
        .filter((tile) => tile.kind === "shaper")
        .map((tile) => tile.tileId)
    );
    assert.ok(shaperIds.size > 0);
    const { src } = fixture.tiles;
    for (const [side, tiles] of [
      [RuleSide.When, []],
      [RuleSide.Do, []],
      [RuleSide.When, [src, plus]],
    ] as const) {
      const offer = offered(offerAfter(side, [...tiles]));
      assert.ok(offer.length > 0, "values are offered");
      assert.deepEqual(
        offer.filter((id) => shaperIds.has(id)),
        [],
        `no shaper after ${tiles.length} tiles`
      );
    }
  });
});
