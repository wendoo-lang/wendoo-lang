import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CoreVariableFactoryId, mkVariableFactoryTileId } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { getCatalogFallbackLabel } from "@wendoo/core/brain/tiles";
import { CoreTypeNames } from "@wendoo/core/runtime";

/**
 * Each built-in variable factory names what it makes, so its label is neither
 * the bare name of the type it produces -- which a search for that type would
 * otherwise lead with, ahead of the literal factory -- nor its raw id fallback.
 */
describe("built-in variable factory tiles", () => {
  const cases: ReadonlyArray<[CoreVariableFactoryId, string]> = [
    [CoreVariableFactoryId.Boolean, CoreTypeNames.Boolean],
    [CoreVariableFactoryId.Number, CoreTypeNames.Number],
    [CoreVariableFactoryId.String, CoreTypeNames.String],
  ];

  for (const [factoryId, typeName] of cases) {
    test(`the '${factoryId}' factory carries an authored label beyond its type name`, () => {
      const services = __test__createBrainServices();
      const tile = services.edit.tiles.get(mkVariableFactoryTileId(factoryId));
      assert.ok(tile, `expected the '${factoryId}' variable factory to be registered`);
      const label = tile.metadata?.label;
      assert.ok(label, "the factory carries a label");
      assert.notEqual(label, typeName, "the label is more than the produced type's name");
      assert.notEqual(label, getCatalogFallbackLabel(tile), "the label is not the raw tile-id fallback");
    });
  }

  test("no two built-in variable factories share a label", () => {
    const services = __test__createBrainServices();
    const labels = cases.map(
      ([factoryId]) => services.edit.tiles.get(mkVariableFactoryTileId(factoryId))?.metadata?.label
    );
    assert.equal(new Set(labels).size, cases.length);
  });
});
