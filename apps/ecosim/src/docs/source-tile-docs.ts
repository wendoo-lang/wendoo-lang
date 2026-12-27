import { fileURLToPath } from "node:url";
import type { TileDocContent } from "@wendoo/assistant-bridge";
import { readTileDocContent } from "@wendoo/assistant-bridge/kit/node";

/**
 * The app's English tile documentation, read from the source tree this module
 * sits in. Node only. Throws when it cannot be read.
 */
export function sourceTileDocContent(): TileDocContent {
  return readTileDocContent(fileURLToPath(new URL("./content/en/tiles", import.meta.url)));
}
