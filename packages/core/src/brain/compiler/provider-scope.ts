import { Dict } from "../../platform/dict";
import { List, type ReadonlyList } from "../../platform/list";
import { UniqueSet } from "../../platform/uniqueset";
import { BitSet, type ReadonlyBitSet } from "../../util/bitset";
import { type IBrainRuleDef, type IBrainTileDef, RuleSide } from "../interfaces";
import type { BrainTileOutputDef } from "../tiles/outputs";
import { argumentEvaluationOrder } from "./evaluation-order";
import { mapExprs } from "./expr-mapper";
import { type CallExpr, callSpanOf, type Expr, type SlotExpr, type Span } from "./types";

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

/** The tile index each argument of `call` starts at (its `at`): bare values, parameters and modifiers. */
function argumentStarts(call: CallExpr): List<number> {
  const starts = List.empty<number>();
  for (const args of [call.anons, call.parameters, call.modifiers]) {
    for (let i = 0; i < args.size(); i++) starts.push(args.get(i).at);
  }
  return starts;
}

/**
 * The tiles of the argument of `call` that the tile at `index` stands in: from
 * the argument's start, the greatest of `starts` not after `index`, to the
 * next start or the end of the call. Undefined when `index` stands before
 * every argument.
 */
function argumentSpanAt(call: CallExpr, starts: ReadonlyList<number>, index: number): Span | undefined {
  let from = -1;
  let to = call.span.to;
  for (let i = 0; i < starts.size(); i++) {
    const start = starts.get(i);
    if (start <= index && start > from) from = start;
  }
  if (from < 0) return undefined;
  for (let i = 0; i < starts.size(); i++) {
    const start = starts.get(i);
    if (start > from && start < to) to = start;
  }
  return { from, to };
}

/**
 * Marks in `hidden` the tiles that stand in a value of `call` that evaluates
 * (see `argumentEvaluationOrder`) after the value holding the tile at `index`.
 */
function hideLaterValues(call: CallExpr, index: number, hidden: Dict<number, boolean>): void {
  const starts = argumentStarts(call);
  const own = argumentSpanAt(call, starts, index);
  if (own === undefined) return;
  const steps = argumentEvaluationOrder(call);
  let ownRank = -1;
  const ranks = List.empty<SlotExpr>();
  for (let s = 0; s < steps.size(); s++) {
    const values = steps.get(s).values;
    for (let v = 0; v < values.size(); v++) {
      if (values.get(v).at === own.from) ownRank = ranks.size();
      ranks.push(values.get(v));
    }
  }
  if (ownRank < 0) return;
  for (let r = ownRank + 1; r < ranks.size(); r++) {
    const span = argumentSpanAt(call, starts, ranks.get(r).at);
    if (span === undefined) continue;
    for (let i = span.from; i < span.to; i++) hidden.set(i, true);
  }
}

/**
 * What the tile at `index` of a side sees: `surroundings` (see
 * `sideSurroundings`), plus each tile before `index` on the side, except
 *
 * - one heading a call node of `exprs`, the parse of `tiles`, whose own call
 *   (`callSpanOf`, a shaper's signal left out) holds `index` (the tile at
 *   `index` stands inside that call's arguments);
 * - one standing in a value of a call holding `index` that evaluates (see
 *   `argumentEvaluationOrder`) after the value of that call `index` stands in.
 *
 * A tile heading no call node (in the side's surplus, or a stray tile an
 * error node covers) ends right after itself, so every later tile sees it.
 */
export function providersSeenAt(
  tiles: ReadonlyList<IBrainTileDef>,
  exprs: ReadonlyList<Expr>,
  index: number,
  surroundings: ProviderScope
): ProviderScope {
  const ends = new Dict<number, number>();
  const hidden = new Dict<number, boolean>();
  mapExprs(exprs).forEach((node) => {
    if (node.kind !== "sensor" && node.kind !== "actuator" && node.kind !== "shaper") return;
    const call = callSpanOf(node);
    ends.set(call.from, call.to);
    if (call.from < index && index < call.to) hideLaterValues(node, index, hidden);
  });
  const seen = List.empty<IBrainTileDef>();
  for (let i = 0; i < index && i < tiles.size(); i++) {
    if ((ends.get(i) ?? i + 1) <= index && !hidden.get(i)) seen.push(tiles.get(i));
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
