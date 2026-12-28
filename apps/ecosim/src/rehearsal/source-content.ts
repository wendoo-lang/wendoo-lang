import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readTargetIdentity } from "@wendoo/assistant-bridge/kit/node";
import { sourceTileDocContent } from "../docs/source-tile-docs";
import type { RehearsalContent, ShippedBrainDefs } from "./content";

/** The app directory, from this module's own location. */
const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The project a new project starts as. */
const STARTER_PROJECT = join(APP_DIR, "projects", "starter.wendoo");

/** The starter project's brains, read from the app tree. */
function shippedBrainDefs(): ShippedBrainDefs {
  const document = JSON.parse(readFileSync(STARTER_PROJECT, "utf8")) as { manifest: { brains: ShippedBrainDefs } };
  return document.manifest.brains;
}

/**
 * The rehearsal content of the app tree this module sits in, read from disk.
 * Throws when the app's manifest, tile documentation, or starter project cannot
 * be read.
 */
export function sourceRehearsalContent(): RehearsalContent {
  return {
    targetIdentity: readTargetIdentity(APP_DIR),
    tileDocs: sourceTileDocContent(),
    shippedBrains: shippedBrainDefs(),
  };
}

/**
 * The build-time replacements that carry {@link sourceRehearsalContent} into a
 * module graph, ready to hand to a bundler's `define`.
 */
export function rehearsalDefines(): Record<string, string> {
  const content = sourceRehearsalContent();
  return {
    TARGET_IDENTITY: JSON.stringify(content.targetIdentity),
    TILE_DOC_CONTENT: JSON.stringify(content.tileDocs),
    SHIPPED_BRAIN_DEFS: JSON.stringify(content.shippedBrains),
  };
}
