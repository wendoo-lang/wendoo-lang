import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DocsRegistry } from "./DocsRegistry";
import { docsPageSummary } from "./page-head";

const TILE_ID = "tile.sensor->sensor.example";

function registry(content: string): DocsRegistry {
  const result = new DocsRegistry();
  result.register({
    tiles: [{ tileId: TILE_ID, tags: [], category: "Sensors", content }],
    concepts: [{ id: "pages", title: "Pages", tags: [], content: "" }],
  });
  return result;
}

function summary(content: string) {
  return docsPageSummary(registry(content), "tiles", TILE_ID, (tileId) => `label of ${tileId}`);
}

describe("the summary of a docs page", () => {
  test("is its heading and first paragraph, past a leading fence", () => {
    const content = '```brain noframe\n{ "tile": "x" }\n```\n\n# Example\n\nFirst\nparagraph.\n\nSecond.';
    assert.deepEqual(summary(content), { title: "Example", description: "First paragraph." });
  });

  test("names the page a reference leads to, and drops markdown marks", () => {
    const content = `# Example\n\nUse \`concept:pages\` with \`tile:${TILE_ID}\`, **now**, in [this](https://example.com).`;
    assert.equal(summary(content).description, "Use Pages with Example, now, in this.");
  });

  test("names a tile that has no page by its label", () => {
    assert.equal(summary("# Example\n\nSee `tile:tile.lit->nil`.").description, "See label of tile.lit->nil.");
  });

  test("falls back to the tile's label, with no description, for an entry with no content", () => {
    assert.deepEqual(summary(""), { title: `label of ${TILE_ID}`, description: undefined });
  });
});
