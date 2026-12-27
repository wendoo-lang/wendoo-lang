import type { WendooModule } from "@wendoo/core/app";

/** Facts about a target world that a session states to the model before it plans. */
export interface TargetManifest {
  /** Target platform name, as the model should read it. */
  readonly target: string;
  /**
   * What the person is programming, as a noun phrase the prompt reads inline,
   * for example "their creature".
   */
  readonly thing: string;
  /** What the target's body provides, one plain sentence per entry. */
  readonly provides: readonly string[];
}

/**
 * What an assistant has to know of a target to author brains for it: what to
 * tell the model about the world, which modules carry the world's tiles, and
 * the documentation of those tiles.
 */
export interface TargetFacts {
  /** Facts about this world, stated to the model before it plans. */
  manifest(): TargetManifest;
  /** Wendoo modules this target installs into an authoring environment, beyond core's own. */
  modules(): readonly WendooModule[];
  /** The documentation markdown this target ships for its own tiles, keyed by tile id. */
  tileDocs(): ReadonlyMap<string, string>;
}
