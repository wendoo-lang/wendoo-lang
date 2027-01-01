import { type CompiledActionBundle, type CompiledRoot, Dict } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import type { CompileResult, ProjectCompileResult } from "../compiler/compile.js";
import type { UserAuthoredProgram, UserTileDefinition } from "../compiler/types.js";
import {
  declareStructTiles,
  declareUserTile,
  mergeTileDeclarations,
  type TileDeclaration,
  tileDeclarationsOf,
  type UserTileTypeResolver,
} from "./user-tile-metadata.js";

/** Options for {@link buildCompiledActionBundle}. */
export interface BuildCompiledActionBundleOptions {
  /** Resolve a parameter type name to its `TypeId`. Defaults to `services.runtime.types.resolveByName`. */
  resolveTypeId?: UserTileTypeResolver;
  /**
   * Override the bundle revision: a per-compile cache token derived from the
   * included surfaces' revision ids, which change on every compile.
   */
  revision?: string;
  services: BrainServices;
}

function hashText(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * True when a single file's compile result contributes to a bundle: the file
 * carries a program (fresh or last-good) or a tile surface definition.
 */
export function compileResultContributes(result: CompileResult): boolean {
  return result.program !== undefined || result.definition !== undefined;
}

/**
 * True when one compilation root still holds a tile-bearing source file that
 * contributed nothing this compile: a per-file compile result carrying an
 * error-severity diagnostic with neither a program nor a surface definition.
 * A file that merely fails to typecheck without bearing a tile does not count,
 * and a file deleted since the previous compile leaves no result at all.
 */
function rootHasBlockedTileFile(result: ProjectCompileResult): boolean {
  for (const compileResult of result.results.values()) {
    if (compileResultContributes(compileResult)) {
      continue;
    }
    if (compileResult.diagnostics.some((diag) => diag.severity === "error")) {
      return true;
    }
  }

  return false;
}

/** What the files of every root contribute, each list sorted by action key. */
interface BundleContributions {
  /** Each program, and whether its file failed and kept it from an earlier compile. */
  programs: readonly { program: UserAuthoredProgram; lastGood: boolean }[];
  definitions: readonly UserTileDefinition[];
}

function collectContributions(results: readonly ProjectCompileResult[]): BundleContributions {
  const programs: { program: UserAuthoredProgram; lastGood: boolean }[] = [];
  const definitions: UserTileDefinition[] = [];

  for (const result of results) {
    for (const { program, definition, lastGood = false } of result.results.values()) {
      if (program) {
        programs.push({ program, lastGood });
      } else if (definition) {
        definitions.push(definition);
      }
    }
  }

  programs.sort((left, right) => left.program.key.localeCompare(right.program.key));
  definitions.sort((left, right) => left.key.localeCompare(right.key));
  return { programs, definitions };
}

function buildRevision(contributions: BundleContributions): string {
  const surfaces = [...contributions.programs.map(({ program }) => program), ...contributions.definitions];
  if (surfaces.length === 0) {
    return "bundle-empty";
  }

  const signature = surfaces.map((surface) => `${surface.key}:${surface.revisionId}`).join("|");
  return `bundle-${hashText(signature)}`;
}

/** The namespaces that declare each tile id of `declarations`. */
function ownersByTile(declarations: readonly TileDeclaration[]): Map<string, Set<string>> {
  const owners = new Map<string, Set<string>>();
  for (const { tileId, namespace } of declarations) {
    owners.set(tileId, (owners.get(tileId) ?? new Set()).add(namespace));
  }
  return owners;
}

/**
 * One entry per input root, sorted by namespace, each with its transitive
 * dependency closure restricted to the input namespaces.
 */
function buildRoots(results: readonly ProjectCompileResult[]): CompiledRoot[] {
  const dependenciesByNamespace = new Map<string, readonly string[]>();
  for (const result of results) {
    dependenciesByNamespace.set(result.namespace, result.dependencies);
  }

  const roots: CompiledRoot[] = [];
  for (const namespace of dependenciesByNamespace.keys()) {
    roots.push({ namespace, closure: transitiveClosure(namespace, dependenciesByNamespace) });
  }

  roots.sort((left, right) => left.namespace.localeCompare(right.namespace));
  return roots;
}

/**
 * The namespaces `namespace` depends on transitively, restricted to the keys of
 * `dependenciesByNamespace`, sorted and excluding `namespace` itself.
 */
function transitiveClosure(
  namespace: string,
  dependenciesByNamespace: ReadonlyMap<string, readonly string[]>
): string[] {
  const reached = new Set<string>();
  const pending = [...(dependenciesByNamespace.get(namespace) ?? [])];
  while (pending.length > 0) {
    const next = pending.pop()!;
    if (next === namespace || reached.has(next) || !dependenciesByNamespace.has(next)) {
      continue;
    }
    reached.add(next);
    pending.push(...dependenciesByNamespace.get(next)!);
  }
  return [...reached].sort();
}

/** Build a {@link CompiledActionBundle} from a {@link ProjectCompileResult}. Returns undefined when nothing contributes and a file failed. */
export function buildCompiledActionBundle(
  result: ProjectCompileResult,
  options: BuildCompiledActionBundleOptions
): CompiledActionBundle | undefined {
  return buildMultiRootActionBundle([result], options);
}

/**
 * Build one {@link CompiledActionBundle} from the per-root compile results of
 * a multi-root session, one tile for each tile id, built from the first
 * contribution across roots: fresh programs, then definitions, then last-good
 * programs, each in action-key order. A modifier, named parameter, accessor or
 * variable-factory tile shows the first label and the first resolved icon its
 * declarations give, those of last-good programs only where no other contribution
 * declares the tile.
 *
 * Contribution is definition presence, per file: a file carrying a program
 * (fresh or last-good) contributes its executable action and its tiles; a
 * file carrying only a tile surface definition contributes its tiles without
 * an action, so the tile is placeable and typechecks while a brain using it
 * reports a link failure. A tile whose surface types cannot be resolved is
 * withheld. Returns undefined only when no file anywhere contributes and every
 * root still holds a tile-bearing file blocked from contributing; a project
 * whose sole tile file is mid-edit then keeps its last good bundle. A project
 * whose tile files are all gone returns an empty bundle, so the host clears the
 * tiles they registered.
 *
 * Every registered tile is stamped with its `provenance`: the sorted
 * namespaces that contributed it, recorded before dedup. A tile built from a
 * surface is owned by the surface's project namespace; an accessor or
 * variable-factory tile is owned by the namespace declaring its struct. A
 * shared-id tile (`modifier.*`, `parameter.*`, anonymous `parameter.anon.*`)
 * therefore lists every root that declared it.
 *
 * `roots` carries one entry per input result, sorted by namespace, with its
 * dependency closure restricted to the input roots.
 */
export function buildMultiRootActionBundle(
  results: Iterable<ProjectCompileResult>,
  options: BuildCompiledActionBundleOptions
): CompiledActionBundle | undefined {
  const resultList = [...results];

  const resolveTypeId =
    options.resolveTypeId ?? ((typeName: string) => options.services.runtime.types.resolveByName(typeName));
  const contributions = collectContributions(resultList);
  const contributionCount = contributions.programs.length + contributions.definitions.length;
  if (contributionCount === 0 && resultList.length > 0 && resultList.every(rootHasBlockedTileFile)) {
    return undefined;
  }
  const actions = new Dict<string, UserAuthoredProgram>();
  const fresh: TileDeclaration[] = [];
  const kept: TileDeclaration[] = [];

  for (const { program, lastGood } of contributions.programs) {
    const tiles = lastGood ? kept : fresh;
    tiles.push(...declareStructTiles(program, options.services));
    // A conversion has no tile surface of its own; its artifact rides the
    // bundle's action table and registers via its conversion metadata.
    if (program.kind !== "conversion") {
      const declared = declareUserTile(program, resolveTypeId);
      if (!declared) continue;
      tiles.push(...tileDeclarationsOf(declared, program.projectNamespace));
    }
    actions.set(program.key, program);
  }
  for (const definition of contributions.definitions) {
    const declared = declareUserTile(definition, resolveTypeId);
    if (declared) fresh.push(...tileDeclarationsOf(declared, definition.projectNamespace));
  }

  // The fresh declarations of a tile id replace the kept ones.
  const merged = new Map([...mergeTileDeclarations(kept), ...mergeTileDeclarations(fresh)]);
  const owners = ownersByTile([...fresh, ...kept]);
  const tiles = Array.from(merged.values(), ({ tileId, shows, build }) => {
    const tile = build(shows);
    tile.provenance = { owners: [...(owners.get(tileId) ?? [])].sort() };
    return tile;
  }).sort((left, right) => left.tileId.localeCompare(right.tileId));

  return {
    revision: options.revision ?? buildRevision(contributions),
    actions,
    tiles,
    roots: buildRoots(resultList),
  };
}
