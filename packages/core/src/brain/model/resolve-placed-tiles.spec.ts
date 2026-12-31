/**
 * What `BrainDef.resolvePlacedTiles` does to a brain that stands: which tiles it
 * replaces, what it leaves as it is, and what it answers. The catalog of a
 * library is stood in for by one the tests fill and clear.
 */

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { List } from "@wendoo/core";
import {
  type BrainServices,
  CoreLiteralFactoryId,
  CoreVariableFactoryId,
  type IBrainRuleDef,
  type IBrainTileDef,
  mkLiteralFactoryTileId,
  mkPageTileId,
  mkVariableFactoryTileId,
} from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef } from "@wendoo/core/brain/model";
import { type BrainTileFactoryDef, BrainTileParameterDef, TileCatalog } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";

const libraryTile = () => new BrainTileParameterDef("library.speed", CoreTypeIds.Number);

let services: BrainServices;
let library: TileCatalog;
let brain: BrainDef;
let rule: IBrainRuleDef;

beforeEach(() => {
  services = __test__createBrainServices();
  library = new TileCatalog();
  library.add(libraryTile());
  brain = BrainDef.emptyBrainDef(services, "Mover");
  rule = brain.pages().get(0).children().get(0);
});

const resolve = () => brain.resolvePlacedTiles(List.from([library]));
const placed = () => library.getAll().get(0);

/** Bring the library's tile in as another object, as a library installed anew does. */
function renewLibrary(): IBrainTileDef {
  library.clear();
  library.add(libraryTile());
  return placed();
}

/** A tile of the brain's own, made by the factory of the id `factoryId`. */
function ownTile(factoryId: string, options: { [key: string]: unknown }): IBrainTileDef {
  const factory = services.edit.tiles.get(factoryId) as BrainTileFactoryDef;
  const tile = factory.manufacture(factory, options);
  assert.ok(tile);
  brain.catalog().registerTileDef(tile);
  return tile;
}

describe("the placed tiles of a brain", () => {
  test("become those the catalogs hold now, on both sides and in nested rules, under the ids they had", () => {
    const child = brain.pages().get(0).appendNewRule()!;
    child.indent();
    const sides = [rule.when(), rule.do(), child.when(), child.do()];
    for (const side of sides) side.appendTile(placed());
    const json = brain.toJson();

    const renewed = renewLibrary();

    assert.equal(resolve(), true);
    for (const side of sides) assert.equal(side.tiles().get(0), renewed);
    assert.deepEqual(brain.toJson(), json);
    assert.ok(rule.isDirty());
  });

  test("become a placeholder where no catalog holds them, and whole again when one does", () => {
    rule.when().appendTile(placed());
    const { tileId } = placed();

    library.clear();
    assert.equal(resolve(), true);
    assert.equal(rule.when().tiles().get(0).kind, "missing");
    assert.equal(rule.when().tiles().get(0).tileId, tileId);
    assert.equal(resolve(), false, "a placeholder stands as it is");

    library.add(libraryTile());
    assert.equal(resolve(), true);
    assert.equal(rule.when().tiles().get(0), placed());
  });

  test("stay the same objects where they are built in or the brain's own, beside one that changes", () => {
    const literal = ownTile(mkLiteralFactoryTileId(CoreLiteralFactoryId.Number), { value: 7 });
    const variable = ownTile(mkVariableFactoryTileId(CoreVariableFactoryId.Number), { name: "n" });
    const page = brain.catalog().get(mkPageTileId(brain.pages().get(0).pageId()))!;
    const builtIn = services.edit.tiles.getAll().get(0);
    const kept = [literal, variable, page, builtIn];
    for (const tile of [...kept, placed()]) rule.do().appendTile(tile);

    const renewed = renewLibrary();
    resolve();

    const now = rule.do().tiles().toArray();
    [...kept, renewed].forEach((tile, index) => {
      assert.equal(now[index], tile);
    });
  });

  test("are not touched, nor their rule, where nothing changed", () => {
    rule.when().appendTile(placed());
    brain.typecheck();
    let marks = 0;
    rule
      .when()
      .events()
      .on("tileSet_dirtyChanged", () => {
        marks++;
      });

    assert.equal(resolve(), false);
    assert.equal(marks, 0);
  });

  test("resolve with the same catalogs in a copy made afterwards", () => {
    rule.when().appendTile(placed());
    resolve();
    const renewed = renewLibrary();

    const copy = brain.workingCopy();

    assert.equal(copy.pages().get(0).children().get(0).when().tiles().get(0), renewed);
  });
});
