import type { BrainActionCallSpec, TileActionKind, WendooEnvironment } from "@wendoo/core/app";
import { BitSet, List, logger, mkActionTileId } from "@wendoo/core/app";
import type { IBrainTileDef } from "@wendoo/core/brain";
import type { ActionKey } from "@wendoo/core/runtime";
import type {
  CompileDiagnostic,
  ExtractedArgSpec,
  ExtractedOutput,
  UserAuthoredProgram,
  UserTileDefinition,
  WorkspaceCompileResult,
} from "@wendoo/ts-compiler";

/** Metadata describing a user-authored sensor, actuator or shaper tile. */
export interface UserTileMetadata {
  /** Stable key used to identify the tile across compiles. */
  key: string;
  /**
   * Namespace of the project that compiled this tile: a host project's store id
   * or an installed extension's `<owner>/<repo>` coordinate.
   */
  namespace: string;
  /** Opaque stable id from the source declaration. */
  id: string;
  /** The tile-bearing user action kind; conversions surface no tile and are excluded. */
  kind: TileActionKind;
  /** Display name of the user's action. */
  name: string;
  /** Brain-action call signature derived from the source. */
  callSpec: BrainActionCallSpec;
  /** Argument descriptors derived from the source. */
  args: ExtractedArgSpec[];
  /** For a sensor or a shaper, the typeId of the value the tile produces. */
  outputType?: string;
  /** For sensors, the declared named outputs surfaced as inline output value-tiles. */
  outputs?: ExtractedOutput[];
  /** Whether the tile's call returns a `Promise`. */
  isAsync: boolean;
  /** Optional human-readable label for the tile. */
  label?: string;
  /** Optional icon URL for the tile. */
  iconUrl?: string;
  /** Optional Markdown documentation shown in the editor. */
  docsMarkdown?: string;
  /** Optional categorization tags. */
  tags?: string[];
  /** For sensors, when true the tile is head-only: it stands only at the head of a WHEN side. */
  headOnly?: boolean;
  /** For sensors, when true the tile carries the PresenceGated capability; a bare WHEN gates on value presence. */
  presenceGated?: boolean;
}

/** Result returned by {@link applyCompiledUserTiles}. */
export interface UserTileApplyResult {
  metadata: readonly UserTileMetadata[];
  /** Action keys whose call definition changed since the previous bundle. */
  changedActionKeys: readonly string[];
  /** Number of brains invalidated by the change. */
  invalidatedBrainCount: number;
}

function metadataFromProgram(program: UserAuthoredProgram | UserTileDefinition): UserTileMetadata {
  if (program.kind === "conversion") {
    throw new Error(`Conversion "${program.key}" has no tile metadata`);
  }
  return {
    key: program.key,
    namespace: program.projectNamespace,
    id: program.id,
    kind: program.kind,
    name: program.name,
    callSpec: program.callDef.callSpec as BrainActionCallSpec,
    args: program.args,
    outputType: program.outputType,
    outputs: program.outputs,
    isAsync: program.isAsync,
    label: program.label,
    iconUrl: program.iconUrl,
    docsMarkdown: program.docsMarkdown,
    tags: program.tags,
    headOnly: program.headOnly,
    presenceGated: program.presenceGated,
  };
}

/**
 * Extract user-tile metadata from a compile result, sorted by key. Includes a
 * metadata entry for every contributing file of every compilation root -- the
 * host project and each installed extension, each keyed under its own
 * namespace -- matching the files whose tiles enter the compiled bundle.
 */
export function collectMetadataFromCompile(result: WorkspaceCompileResult): UserTileMetadata[] {
  const metadata: UserTileMetadata[] = [];

  for (const rootResult of result.rootResults) {
    for (const compileResult of rootResult.results.values()) {
      const surface = compileResult.program ?? compileResult.definition;
      // Conversions compile to a program but surface no tiles, so they contribute no tile metadata.
      if (surface && surface.kind !== "conversion") {
        metadata.push(metadataFromProgram(surface));
      }
    }
  }

  metadata.sort((left, right) => left.key.localeCompare(right.key));
  return metadata;
}

/**
 * A user tile's error compile diagnostics together with the source file path
 * that produced them. `path` is the compilation-root path keyed by the tile's
 * {@link ActionKey}; a consumer composes a source location from `path` and each
 * diagnostic's `line`/`column`.
 */
export interface TileCompileDiagnostics {
  /** Compilation-root path of the source file that contributed the tile. */
  readonly path: string;
  /** The file's error compile diagnostics, verbatim and in emit order. */
  readonly diagnostics: readonly CompileDiagnostic[];
}

/**
 * Map each user tile's {@link ActionKey} to the error compile diagnostics of the
 * source file that contributed it and that source's path, built from a single
 * workspace compile. Iterates every compilation root's per-file results, keying
 * by `(program ?? definition).key` and collecting that file's compile errors:
 * the TypeScript pre-emit diagnostics (`tsErrors` for the file's path) together
 * with the result's own descriptor, lowering, and emit diagnostics, filtered to
 * `severity === "error"`. Conversions surface no tile and are excluded. A file
 * that compiled cleanly, or produced only warnings and infos, is absent from the
 * map.
 *
 * The stored diagnostics are the compiler's verbatim {@link CompileDiagnostic}
 * objects, so a consumer reads `message`, `severity`, and `line`/`column` directly.
 */
export function collectTileSourceCompileErrors(result: WorkspaceCompileResult): Map<ActionKey, TileCompileDiagnostics> {
  const byKey = new Map<ActionKey, TileCompileDiagnostics>();

  for (const rootResult of result.rootResults) {
    for (const [path, compileResult] of rootResult.results) {
      const surface = compileResult.program ?? compileResult.definition;
      // Conversions compile to a program but surface no tile, so they contribute no tile diagnostics.
      if (!surface || surface.kind === "conversion") {
        continue;
      }
      const tsErrors = rootResult.tsErrors.get(path) ?? [];
      const diagnostics = [...tsErrors, ...compileResult.diagnostics].filter(
        (diagnostic) => diagnostic.severity === "error"
      );
      if (diagnostics.length > 0) {
        byKey.set(surface.key, { path, diagnostics });
      }
    }
  }

  return byKey;
}

/** What a tile holds is made of these, and of primitive values. */
const COMPARED_PROTOTYPES: ReadonlySet<unknown> = new Set([
  Object.prototype,
  Array.prototype,
  List.prototype,
  BitSet.prototype,
]);

/** Whether two values a tile holds are the same. An object of any other kind is the same as itself alone. */
function isSameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const prototype = Object.getPrototypeOf(a);
  return prototype === Object.getPrototypeOf(b) && COMPARED_PROTOTYPES.has(prototype) && holdSameValues(a, b);
}

function holdSameValues(a: object, b: object): boolean {
  const keys = Reflect.ownKeys(a);
  return (
    keys.length === Reflect.ownKeys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && isSameValue(Reflect.get(a, key), Reflect.get(b, key)))
  );
}

/** Whether two tiles are the same in everything they hold. A tile that holds a function of its own never is. */
function isSameTile(a: IBrainTileDef, b: IBrainTileDef): boolean {
  return Object.getPrototypeOf(a) === Object.getPrototypeOf(b) && holdSameValues(a, b);
}

/** `tiles`, with the object `env` has applied in place of each that is the same as before. */
function withKeptTiles(env: WendooEnvironment, tiles: readonly IBrainTileDef[]): readonly IBrainTileDef[] {
  const applied = new Map(env.appliedActionBundle()?.tiles.map((tile) => [tile.tileId, tile]));
  return tiles.map((tile) => {
    const before = applied.get(tile.tileId);
    return before && isSameTile(before, tile) ? before : tile;
  });
}

/**
 * Apply the user-tile bundle from a project compile result to the environment.
 * A tile the compile left as it was keeps the object it was registered with, so
 * a brain that places it holds the registered one still. Returns `undefined`
 * when the compile produced no bundle.
 */
export function applyCompiledUserTiles(
  env: WendooEnvironment,
  result: WorkspaceCompileResult
): UserTileApplyResult | undefined {
  const bundle = result.bundle;
  if (!bundle) {
    return undefined;
  }

  const metadata = collectMetadataFromCompile(result);

  const update = env.replaceActionBundle({ ...bundle, tiles: withKeptTiles(env, bundle.tiles) });
  if (metadata.length > 0 || update.changedActionKeys.length > 0) {
    logger.debug(
      `[user-tile-registration] applied bundle: ${metadata.length} tile(s), ${update.changedActionKeys.length} changed action(s), ${update.invalidatedBrains.length} invalidated brain(s)`
    );
    for (const entry of metadata) {
      const tileId = mkActionTileId(entry.kind, entry.key);
      logger.debug(`[user-tile-registration]   ${tileId}`);
    }
  }

  return {
    metadata,
    changedActionKeys: update.changedActionKeys,
    invalidatedBrainCount: update.invalidatedBrains.length,
  };
}
