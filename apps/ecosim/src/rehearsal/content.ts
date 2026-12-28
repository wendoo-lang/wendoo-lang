import type { TileDocContent } from "@wendoo/assistant-bridge";

/** The persisted brain JSON of the starter project, keyed by archetype name. */
export type ShippedBrainDefs = Readonly<Record<string, unknown>>;

/** The app's own assets a rehearsal reads, carried with the module graph. */
export interface RehearsalContent {
  /** Wendoo identity the adapter built over this content reports. */
  readonly targetIdentity: string;
  /** The app's tile documentation as raw markdown keyed by content key. */
  readonly tileDocs: TileDocContent;
  readonly shippedBrains: ShippedBrainDefs;
}

/**
 * The content this module graph was built with, from its build-time
 * replacements. Throws when the graph was built without them.
 */
export function injectedContent(): RehearsalContent {
  if (
    typeof TARGET_IDENTITY !== "string" ||
    typeof TILE_DOC_CONTENT !== "object" ||
    typeof SHIPPED_BRAIN_DEFS !== "object"
  ) {
    throw new Error(
      "this build defines none of TARGET_IDENTITY, TILE_DOC_CONTENT and SHIPPED_BRAIN_DEFS, so the rehearsal carries no content"
    );
  }
  return { targetIdentity: TARGET_IDENTITY, tileDocs: TILE_DOC_CONTENT, shippedBrains: SHIPPED_BRAIN_DEFS };
}
