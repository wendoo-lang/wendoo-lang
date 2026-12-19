/**
 * Pins the page the editor's docs action opens for a tile. A tile whose id
 * the registry holds an entry for opens that entry, whatever its kind; a
 * variable or literal tile with no entry of its own opens its concept page,
 * because such tiles are made per variable or per value and most have no page.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DocsRegistry } from "./DocsRegistry";
import { docsPageForTile } from "./DocsSidebarContext";

const kDocumentedLiteralId = "tile.literal->struct:<ActorRef>->me";
const kDocumentedVariableId = "tile.variable->documented";
const kDocumentedSensorId = "tile.sensor->documented";

/** A registry holding a page for one literal, one variable and one sensor tile. */
function registryWithPages(): DocsRegistry {
  const registry = new DocsRegistry();
  registry.register({
    tiles: [
      { tileId: kDocumentedLiteralId, tags: [], category: "Literals", content: "literal" },
      { tileId: kDocumentedVariableId, tags: [], category: "Variables", content: "variable" },
      { tileId: kDocumentedSensorId, tags: [], category: "Sensors", content: "sensor" },
    ],
  });
  return registry;
}

describe("docsPageForTile", () => {
  test("opens a literal tile's own page when the registry holds one", () => {
    const page = docsPageForTile(registryWithPages(), { kind: "literal", tileId: kDocumentedLiteralId });
    assert.deepEqual(page, { tab: "tiles", key: kDocumentedLiteralId });
  });

  test("opens a variable tile's own page when the registry holds one", () => {
    const page = docsPageForTile(registryWithPages(), { kind: "variable", tileId: kDocumentedVariableId });
    assert.deepEqual(page, { tab: "tiles", key: kDocumentedVariableId });
  });

  test("opens the Literals concept page for a literal tile with no page of its own", () => {
    const page = docsPageForTile(registryWithPages(), { kind: "literal", tileId: "tile.literal->number->7" });
    assert.deepEqual(page, { tab: "concepts", key: "literals" });
  });

  test("opens the Variables concept page for a variable tile with no page of its own", () => {
    const page = docsPageForTile(registryWithPages(), { kind: "variable", tileId: "tile.variable->score" });
    assert.deepEqual(page, { tab: "concepts", key: "variables" });
  });

  test("opens any other tile at its own id on the tiles tab", () => {
    const registry = registryWithPages();
    assert.deepEqual(docsPageForTile(registry, { kind: "sensor", tileId: kDocumentedSensorId }), {
      tab: "tiles",
      key: kDocumentedSensorId,
    });
    assert.deepEqual(docsPageForTile(registry, { kind: "actuator", tileId: "tile.actuator->undocumented" }), {
      tab: "tiles",
      key: "tile.actuator->undocumented",
    });
  });
});
