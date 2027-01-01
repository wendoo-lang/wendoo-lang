import type { ExtensionTarget } from "./project-content-manifest.js";

/** Persisted metadata describing a project (independent of its file contents). */
export interface ProjectManifest {
  /** Stable, opaque project identifier. */
  readonly id: string;
  /** Project collection that owns this project. */
  readonly projectCollectionId: string;
  /** Project display name. */
  readonly name: string;
  /** Semver version of the project's own content, in package.json semantics. */
  readonly version: string;
  /** The `<owner>/<repo>` coordinate the project publishes under. Absent when the project declares none. */
  readonly identity?: string;
  /** Free-form description. */
  readonly description: string;
  /** Optional URL or data URI for a thumbnail image. */
  readonly thumbnailUrl?: string;
  /** Extension dependencies keyed by their `<owner>/<repo>` coordinate; each value is an extension reference string. */
  readonly extensions?: Readonly<Record<string, string>>;
  /**
   * Platform-compatibility targets keyed by target package `<owner>/<repo>`
   * coordinate; each value declares the semver range that package's version
   * must satisfy. A declared target drives materialization of its platform
   * stack. Present only when the project declares a non-empty targets map.
   */
  readonly targets?: Readonly<Record<string, ExtensionTarget>>;
  /** Present when the project has been tombstoned and hidden from public APIs. */
  readonly deleted?: true;
  /** Creation timestamp, milliseconds since the Unix epoch. */
  readonly createdAt: number;
  /**
   * When the project was last written, in milliseconds since the Unix epoch.
   * Closing it writes its files, so this is also when it was last used.
   */
  readonly updatedAt: number;
}
