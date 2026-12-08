import type { ReadonlyList } from "../../platform/list";
import type { UniqueSet } from "../../platform/uniqueset";
import type { IConversionRegistry, ITypeRegistry, TypeId } from "../../runtime";
import type { ReadonlyBitSet } from "../../util/bitset";
import type { IBrainRuleDef, IBrainTileDef, RuleSide } from "../interfaces";
import { countUnclosedParens, type InsertionContext, parseSideForSuggestions } from "./tile-suggestions";

/**
 * Inputs resolved into an {@link InsertionContext}: the whole tile list of the
 * target side, the position in it (`positionIndex`), the registries the tiles
 * are parsed with, and the gates of the rule hierarchy.
 */
export interface InsertionContextInputs {
  side: RuleSide;
  /** The conversion registry the tiles before the position are parsed with (see `parseBrainTiles`). */
  conversions: IConversionRegistry;
  /** The type registry the tiles before the position are parsed with (see `parseBrainTiles`). */
  typeRegistry: ITypeRegistry;
  expectedType?: TypeId;
  /** The whole tile list of the target side. */
  existingTiles: ReadonlyList<IBrainTileDef>;
  /**
   * The position in `existingTiles`: the index of the tile a placed tile
   * replaces or goes before, an integer from 0 to the tile count. Replacing
   * the tile at an index and inserting before it are the same position, so
   * both pass that tile's index. Omitted, or at or above the tile count, it
   * means the end of the side; below 0 it means 0.
   */
  positionIndex?: number;
  availableCapabilities?: ReadonlyBitSet;
  availableOutputKeys?: UniqueSet<string>;
  /** The rule being edited; supplies the WHEN-result type that gates WHEN-result-consuming tiles. */
  ruleDef?: IBrainRuleDef;
}

/**
 * Build the {@link InsertionContext} passed to `suggestTiles`. The parse
 * (`expr`, `holdsSecondExpr`, see `parseSideForSuggestions`) and the
 * unclosed-paren depth are read over the tiles before `positionIndex`: the
 * whole side at its end. Nothing at or behind the position is read, so the
 * context at index `i` equals the context for appending to the first `i`
 * tiles.
 */
export function buildInsertionContext(inputs: InsertionContextInputs): InsertionContext {
  const {
    side,
    conversions,
    typeRegistry,
    expectedType,
    existingTiles,
    positionIndex,
    availableCapabilities,
    availableOutputKeys,
    ruleDef,
  } = inputs;
  const count = existingTiles.size();
  const before =
    positionIndex === undefined || positionIndex >= count
      ? existingTiles
      : existingTiles.slice(0, positionIndex < 0 ? 0 : positionIndex);
  const parsed = parseSideForSuggestions(before, conversions, typeRegistry);
  return {
    ruleSide: side,
    expectedType,
    expr: parsed.expr,
    holdsSecondExpr: parsed.holdsSecondExpr,
    availableCapabilities,
    availableOutputKeys,
    ruleDef,
    unclosedParenDepth: countUnclosedParens(before),
  };
}
