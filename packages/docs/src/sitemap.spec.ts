import assert from "node:assert/strict";
import { test } from "node:test";
import { docsSitemapXml } from "./sitemap";

test("a sitemap lists the home page, every list and every entry, as absolute encoded addresses", () => {
  const xml = docsSitemapXml({
    siteUrl: "https://example.com",
    docs: { tiles: ["tile.lit->struct:<Image>->a&b"], patterns: [], concepts: ["pages"] },
  });
  assert.deepEqual(
    [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]),
    [
      "https://example.com/",
      "https://example.com/docs/tiles",
      "https://example.com/docs/tiles/tile.lit-%3Estruct%3A%3CImage%3E-%3Ea%26b",
      "https://example.com/docs/patterns",
      "https://example.com/docs/concepts",
      "https://example.com/docs/concepts/pages",
    ]
  );
});
