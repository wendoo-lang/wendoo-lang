/**
 * Pins which names the variable dialogs refuse. One name is never shared by
 * two variables of different types, since the compiled brain keeps one value
 * per name: creating a variable under a name a variable of another type holds
 * is refused, while a name a variable of the same type holds is accepted and
 * places that variable. Renaming a variable to a name any other variable holds
 * is refused, whatever its type.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import {
  type BrainServices,
  CoreVariableFactoryId,
  type ITileCatalog,
  mkVariableFactoryTileId,
} from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef } from "@wendoo/core/brain/model";
import type { BrainTileFactoryDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import { manufactureVariableTile } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";
import { createdVariableNameClash, renamedVariableNameClash } from "./variable-naming";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

/** The variable named `varName` the core factory `factoryId` mints into `catalog`. */
function mintVariable(catalog: ITileCatalog, factoryId: string, varName: string): BrainTileVariableDef {
  const factory = services.edit.tiles.get(mkVariableFactoryTileId(factoryId)) as BrainTileFactoryDef;
  const variable = manufactureVariableTile(factory, catalog, varName);
  assert.ok(variable, varName);
  return variable;
}

/** A brain catalog holding a number variable `score` and a text variable `title`. */
function scoreAndTitleCatalog(): { catalog: ITileCatalog; score: BrainTileVariableDef; title: BrainTileVariableDef } {
  const catalog = BrainDef.emptyBrainDef(services, "variable naming").catalog();
  const score = mintVariable(catalog, CoreVariableFactoryId.Number, "score");
  const title = mintVariable(catalog, CoreVariableFactoryId.String, "title");
  return { catalog, score, title };
}

describe("createdVariableNameClash", () => {
  test("refuses a name a variable of another type holds", () => {
    const { catalog, score } = scoreAndTitleCatalog();

    assert.equal(createdVariableNameClash(catalog, "score", CoreTypeIds.String), score);
    assert.equal(createdVariableNameClash(catalog, "score", CoreTypeIds.Boolean), score);
  });

  test("accepts a name a variable of the same type holds", () => {
    const { catalog } = scoreAndTitleCatalog();

    assert.equal(createdVariableNameClash(catalog, "score", CoreTypeIds.Number), undefined);
  });

  test("accepts a name no variable holds", () => {
    const { catalog } = scoreAndTitleCatalog();

    assert.equal(createdVariableNameClash(catalog, "lives", CoreTypeIds.String), undefined);
  });

  test("matches the name with the blanks around it dropped", () => {
    const { catalog, score } = scoreAndTitleCatalog();

    assert.equal(createdVariableNameClash(catalog, "  score ", CoreTypeIds.String), score);
  });

  test("accepts a name differing in letter case, which names another variable", () => {
    const { catalog } = scoreAndTitleCatalog();

    assert.equal(createdVariableNameClash(catalog, "Score", CoreTypeIds.String), undefined);
  });

  test("refuses nothing where there is no catalog", () => {
    assert.equal(createdVariableNameClash(undefined, "score", CoreTypeIds.String), undefined);
  });
});

describe("renamedVariableNameClash", () => {
  test("refuses a name a variable of another type holds", () => {
    const { catalog, score, title } = scoreAndTitleCatalog();

    assert.equal(renamedVariableNameClash(catalog, title, "score"), score);
    assert.equal(renamedVariableNameClash(catalog, score, " title "), title);
  });

  test("refuses a name another variable of the same type holds", () => {
    const { catalog, score } = scoreAndTitleCatalog();
    const lives = mintVariable(catalog, CoreVariableFactoryId.Number, "lives");

    assert.equal(renamedVariableNameClash(catalog, lives, "score"), score);
  });

  test("accepts the variable's own name and a name no variable holds", () => {
    const { catalog, score } = scoreAndTitleCatalog();

    assert.equal(renamedVariableNameClash(catalog, score, "score"), undefined);
    assert.equal(renamedVariableNameClash(catalog, score, "points"), undefined);
    assert.equal(renamedVariableNameClash(catalog, score, "Title"), undefined);
  });
});
