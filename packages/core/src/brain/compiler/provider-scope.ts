import { Dict } from "../../platform/dict";
import { List, type ReadonlyList } from "../../platform/list";
import { UniqueSet } from "../../platform/uniqueset";
import { BitSet, type ReadonlyBitSet } from "../../util/bitset";
import { type IBrainRuleDef, type IBrainTileDef, RuleSide } from "../interfaces";
import type { BrainTileOutputDef } from "../tiles/outputs";
import { mapExprs } from "./expr-mapper";
import type { Expr } from "./types";

/**
 * What a set of provider tiles gives the tiles that see them: the OR of their
 * `capabilities()` and the output identity keys (see `mkOutputVarKey`) of their
 * `providedOutputs()`. Every function here returns a scope of its own, which
 * the caller may keep.
 */
export interface ProviderScope {
  readonly capabilities: ReadonlyBitSet;
  readonly outputKeys: UniqueSet<string>;
}

/** A scope no provider gives anything to. */
export function emptyProviderScope(): ProviderScope {
  return { capabilities: new BitSet(), outputKeys: new UniqueSet<string>() };
}

/** `scope` with the capabilities and output keys of each tile of `tiles` added, as a scope of its own. */
function withProviders(scope: ProviderScope, tiles: ReadonlyList<IBrainTileDef>): ProviderScope {
  let capabilities = new BitSet(scope.capabilities as BitSet);
  const outputKeys = new UniqueSet<string>(scope.outputKeys.toArray());
  for (let i = 0; i < tiles.size(); i++) {
    const tile = tiles.get(i);
    if (!tile.capabilities().isEmpty()) capabilities = capabilities.or(tile.capabilities() as BitSet);
    const provided = tile.providedOutputs();
    for (let k = 0; k < provided.size(); k++) outputKeys.add(provided.get(k));
  }
  return { capabilities, outputKeys };
}

/** What the tiles of both sides of every ancestor rule of `ruleDef` provide, whatever their parse. */
export function ancestorProviderScope(ruleDef: IBrainRuleDef): ProviderScope {
  let scope = emptyProviderScope();
  for (let ancestor = ruleDef.ancestor(); ancestor !== undefined; ancestor = ancestor.ancestor()) {
    scope = withProviders(withProviders(scope, ancestor.when().tiles()), ancestor.do().tiles());
  }
  return scope;
}

/**
 * The surroundings of `side` of a rule: what its tiles see from outside the
 * side. That is `ancestors` (see `ancestorProviderScope`), plus every tile of
 * the rule's own WHEN side, `whenTiles`, when `side` is DO; a WHEN side, and
 * `RuleSide.Either`, see the ancestors alone.
 */
export function sideSurroundings(
  side: RuleSide,
  whenTiles: ReadonlyList<IBrainTileDef>,
  ancestors: ProviderScope
): ProviderScope {
  return withProviders(ancestors, side === RuleSide.Do ? whenTiles : List.empty<IBrainTileDef>());
}

/** The surroundings (see `sideSurroundings`) of `side` of `ruleDef`; none without a rule. */
export function ruleSideSurroundings(ruleDef: IBrainRuleDef | undefined, side: RuleSide): ProviderScope {
  if (ruleDef === undefined) return emptyProviderScope();
  return sideSurroundings(side, ruleDef.when().tiles(), ancestorProviderScope(ruleDef));
}

/** The index after the last tile of each call in `exprs`, keyed by the index of the call's own tile. */
function callEnds(exprs: ReadonlyList<Expr>): Dict<number, number> {
  const ends = new Dict<number, number>();
  mapExprs(exprs).forEach((node) => {
    if (node.kind === "sensor" || node.kind === "actuator") ends.set(node.span.from, node.span.to);
  });
  return ends;
}

/**
 * What the tile at `index` of a side sees: `surroundings` (see
 * `sideSurroundings`), plus each tile before `index` on the side, except one
 * heading a call node of `exprs`, the parse of `tiles`, whose span holds
 * `index` (the tile at `index` stands inside that call's arguments). A tile
 * heading no call node (in the side's surplus, or a stray tile an error node
 * covers) ends right after itself, so every later tile sees it.
 */
export function providersSeenAt(
  tiles: ReadonlyList<IBrainTileDef>,
  exprs: ReadonlyList<Expr>,
  index: number,
  surroundings: ProviderScope
): ProviderScope {
  const ends = callEnds(exprs);
  const seen = List.empty<IBrainTileDef>();
  for (let i = 0; i < index && i < tiles.size(); i++) {
    if ((ends.get(i) ?? i + 1) <= index) seen.push(tiles.get(i));
  }
  return withProviders(surroundings, seen);
}

/** Whether `tileDef` needs a provider: it has `requirements()` bits, or it is an output tile. */
export function needsProvider(tileDef: IBrainTileDef): boolean {
  return !tileDef.requirements().isEmpty() || tileDef.kind === "output";
}

/** The `requirements()` bits of `tileDef` that `scope` does not provide, lowest first. */
export function missingCapabilities(tileDef: IBrainTileDef, scope: ProviderScope): List<number> {
  const missing = List.empty<number>();
  const requirements = tileDef.requirements();
  if (requirements.isEmpty()) return missing;
  const msb = requirements.msb();
  for (let b = 0; b <= msb; b++) {
    if (requirements.get(b) === 1 && scope.capabilities.get(b) === 0) missing.push(b);
  }
  return missing;
}

/** Whether `tileDef` is an output tile whose output key `scope` does not provide. */
export function missingOutput(tileDef: IBrainTileDef, scope: ProviderScope): boolean {
  return tileDef.kind === "output" && !scope.outputKeys.has((tileDef as BrainTileOutputDef).outputKey);
}

/** Whether `scope` provides everything `tileDef` needs (see `needsProvider`). */
export function providersMet(tileDef: IBrainTileDef, scope: ProviderScope): boolean {
  return missingCapabilities(tileDef, scope).isEmpty() && !missingOutput(tileDef, scope);
}
