import fs from "fs";
import path from "path";
import { coreConceptDocs, coreTileDocs } from "../../../packages/core/src/docs/manifest.ts";
import { docsSitemap } from "../../../packages/docs/src/sitemap.ts";
import { appPatternDocs, appTileDocs } from "../src/docs/manifest.ts";
import { SITE_URL } from "../src/site.ts";

const conceptDir = path.resolve(__dirname, "../src/docs/content/en/concepts");

/** Ids of the app's own concept pages, the filename stems of their markdown. */
const appConceptIds = fs
  .readdirSync(conceptDir)
  .filter((file) => file.endsWith(".md"))
  .map((file) => file.slice(0, -".md".length))
  .sort();

/** Writes the sitemap of the app and its standalone docs pages. */
export function sitemap() {
  return docsSitemap({
    siteUrl: SITE_URL,
    docs: {
      tiles: [...coreTileDocs, ...appTileDocs].map((tile) => tile.tileId),
      patterns: appPatternDocs.map((pattern) => pattern.id),
      concepts: [...appConceptIds, ...coreConceptDocs.map((concept) => concept.id)],
    },
  });
}
