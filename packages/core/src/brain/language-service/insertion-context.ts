import type { ReadonlyList } from "../../platform/list";
import type { TypeId } from "../../runtime";
import type { IBrainRuleDef, IBrainTileDef, RuleSide } from "../interfaces";
import type { InsertionContext } from "./tile-suggestions";

/**
 * Inputs resolved into an {@link InsertionContext}: the whole tile list of the
 * target side, the position in it (`positionIndex`), and the rule being edited.
 */
export interface InsertionContextInputs {
  side: RuleSide;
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
  /**
   * The rule being edited; supplies the WHEN-result type that gates
   * WHEN-result-consuming tiles, and the surroundings of the side that gate
   * the tiles needing a provider (see `InsertionContext.tilesBefore`).
   */
  ruleDef?: IBrainRuleDef;
}

/**
 * Build the {@link InsertionContext} passed to `suggestTiles`: the tiles before
 * `positionIndex` (`tilesBefore`: the whole side at its end). Nothing at or
 * behind the position is read, so the context at index `i` equals the context
 * for appending to the first `i` tiles.
 */
export function buildInsertionContext(inputs: InsertionContextInputs): InsertionContext {
  const { side, expectedType, existingTiles, positionIndex, ruleDef } = inputs;
  const count = existingTiles.size();
  const before =
    positionIndex === undefined || positionIndex >= count
      ? existingTiles
      : existingTiles.slice(0, positionIndex < 0 ? 0 : positionIndex);
  return { ruleSide: side, expectedType, tilesBefore: before, ruleDef };
}
