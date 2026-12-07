import { createDefaultLocalizer } from "../../localization/localizer";
import { List, type ReadonlyList } from "../../platform/list";
import { UniqueSet } from "../../platform/uniqueset";
import {
  type BrainActionArgSlot,
  type BrainActionCallArgSpec,
  type BrainActionCallSpec,
  type BrainActionDeclaredArgSlot,
  CoreOpId,
  CoreTypeIds,
  findPresenceSlotId,
  type IConversionRegistry,
  type IOperatorOverloads,
  type ITypeRegistry,
  isDeclaredArgSlot,
  MAX_COERCION_PATH_LENGTH,
  NativeType,
  type StructTypeDef,
  type TypeId,
} from "../../runtime";
import { BitSet, type ReadonlyBitSet } from "../../util/bitset";
import { isLValue, isLValueTile } from "../compiler/lvalue";
import {
  beginsOperand,
  collectProvidedCapabilities,
  collectProvidedOutputKeys,
  isArithmeticOperator,
  parseBrainTiles,
  whenResultConsumerEligible,
} from "../compiler/parser";
import type { ActuatorExpr, BinaryOpExpr, Expr, ParameterExpr, SensorExpr, SlotExpr, Span } from "../compiler/types";
import {
  CoreControlFlowId,
  type IBrainRuleDef,
  type IBrainTileDef,
  type ITileCatalog,
  isInlineTileDef,
  mkControlFlowTileId,
  mkLiteralTileId,
  precedingSiblingConsumerEligible,
  RuleSide,
  RuleTriggerMode,
  type TileId,
} from "../interfaces";
import type { BrainServices } from "../services";
import type { BrainTileAccessorDef } from "../tiles/accessors";
import { BrainTileActuatorDef } from "../tiles/actuators";
import type { BrainTileControlFlowDef } from "../tiles/controlflow";
import type { BrainTileFactoryDef } from "../tiles/factories";
import type { BrainTileLiteralDef } from "../tiles/literals";
import type { BrainTileOperatorDef } from "../tiles/operators";
import type { BrainTileOutputDef } from "../tiles/outputs";
import type { BrainTilePageDef } from "../tiles/pagetiles";
import type { BrainTileParameterDef } from "../tiles/parameters";
import type { BrainTileSensorDef } from "../tiles/sensors";
import type { BrainTileVariableDef } from "../tiles/variables";
import {
  type AppendSpine,
  buildAppendSpine,
  enclosingLevel,
  infixBinding,
  type OpenCall,
  type SpineLevelKind,
  segmentCalls,
} from "./append-spine";

// ---- Public Types ----

/**
 * Describes how a tile matches the expected type at an insertion point.
 */
export enum TileCompatibility {
  /** Tile's output type exactly matches the expected type */
  Exact = 0,
  /** Tile's output type can be converted to the expected type */
  Conversion = 1,
  /** Type could not be checked (e.g., operators whose result depends on operands, or no expected type constraint) */
  Unchecked = 2,
}

/**
 * A single tile suggestion with type compatibility information.
 */
export interface TileSuggestion {
  /** The suggested tile definition */
  tileDef: IBrainTileDef;
  /** How the tile is compatible with the insertion point */
  compatibility: TileCompatibility;
  /** Total conversion cost (0 for exact and unchecked matches) */
  conversionCost: number;
}

/**
 * Result of tile suggestion, with exact matches separated from conversion matches.
 *
 * The `exact` list contains tiles that either match the expected type exactly or
 * whose compatibility could not be checked (e.g., operators, control flow).
 * The `withConversion` list contains tiles that require a type conversion.
 */
export interface TileSuggestionResult {
  /** Tiles compatible by exact type match or type-unchecked */
  exact: List<TileSuggestion>;
  /** Tiles compatible only via type conversion */
  withConversion: List<TileSuggestion>;
}

/**
 * Describes the insertion point where the user wants to place a tile.
 */
export interface InsertionContext {
  /** Which side of the rule: When, Do, or Either */
  ruleSide: RuleSide;
  /**
   * The expected type at this position, if known. When set, tiles are
   * filtered and classified by type compatibility. When undefined or
   * CoreTypeIds.Unknown, all placement-compatible tiles are returned
   * as Unchecked.
   */
  expectedType?: TypeId;
  /**
   * The side's first parsed expression (see `parseTilesForSuggestions`);
   * omitted or `empty` for an empty side. Without `replaceTileIndex`, tiles
   * are suggested for the position after the tiles it covers.
   */
  expr?: Expr;
  /**
   * When replacing a tile, the index of the tile being replaced in the flat
   * tile list. When set (and expr is provided), the AST is walked using span
   * information to determine the structural role at that position, and
   * suggestions are constrained to what is valid there.
   */
  replaceTileIndex?: number;
  /**
   * True when the side's parse holds a further top-level expression after
   * `expr` (see `parseSideForSuggestions`), which the parser rejects whatever
   * tile is appended; without `replaceTileIndex` nothing is then suggested.
   * Undefined or false: `expr` is the side's only expression.
   */
  holdsSecondExpr?: boolean;
  /**
   * The OR'd capabilities of all tiles in the current rule hierarchy that
   * precede the insertion point. A tile with non-empty `requirements()` is
   * offered only when this is present and covers every required bit; when
   * undefined, no requirements-bearing tile is offered (fail closed). Tiles
   * with empty requirements are unaffected.
   */
  availableCapabilities?: ReadonlyBitSet;
  /**
   * The output identity keys (see `mkOutputVarKey`) provided by actions in the
   * current rule hierarchy. An output tile is offered only when this is present
   * and contains its `outputKey`; when undefined, no output tile is offered
   * (fail closed).
   */
  availableOutputKeys?: UniqueSet<string>;
  /**
   * Number of unmatched open parentheses preceding the insertion point (see
   * `countUnclosedParens`). When > 0, non-inline sensors and actuators are
   * not suggested at an expression start, and the close paren may be
   * suggested after a complete expression.
   */
  unclosedParenDepth?: number;
  /**
   * The parenthesis standing at `replaceTileIndex` when a partner parenthesis
   * in the same side balances it (see `matchedParenAt`). When set, it is the
   * only tile suggested at that position.
   */
  matchedParen?: IBrainTileDef;
  /**
   * The rule whose side is being edited. Supplies the WHEN-result type available
   * at this insertion point (see `getRuleWhenResultType`), which gates tiles that
   * declare `consumesWhenResult()`: on the DO side the rule's own WHEN result, on
   * the WHEN side the ancestor's. When undefined, no WHEN result is available and
   * WHEN-result-consuming tiles are not offered.
   */
  ruleDef?: IBrainRuleDef;
}

// ---- Helpers ----

/**
 * Extracts the output/value type of a tile, if determinable from the tile
 * definition alone. Returns undefined for tiles whose output type depends
 * on context (operators, control flow).
 */
export function getTileOutputType(tileDef: IBrainTileDef): TypeId | undefined {
  switch (tileDef.kind) {
    case "literal":
      return (tileDef as BrainTileLiteralDef).valueType;
    case "variable":
      return (tileDef as BrainTileVariableDef).varType;
    case "sensor":
      return (tileDef as BrainTileSensorDef).outputType;
    case "output":
      return (tileDef as BrainTileOutputDef).outputType;
    case "factory":
      return (tileDef as BrainTileFactoryDef).producedDataType;
    case "parameter":
      return (tileDef as BrainTileParameterDef).dataType;
    case "actuator":
      return CoreTypeIds.Void;
    case "accessor":
      return (tileDef as BrainTileAccessorDef).fieldTypeId;
    case "page":
      return (tileDef as BrainTilePageDef).valueType;
    default:
      return undefined;
  }
}

/**
 * Checks if a tile's placement flags allow it on the given rule side.
 */
function isPlacementValid(tileDef: IBrainTileDef, ruleSide: RuleSide): boolean {
  const placement = tileDef.placement;
  if (placement === undefined) return true;
  return (placement & ruleSide) !== 0;
}

/**
 * Checks if a tile is admissible given the rule hierarchy's available
 * capabilities and provided output identities. Requirements-bearing tiles are
 * fail-closed: a tile with non-empty `requirements()` passes only when
 * `availableCapabilities` is present and covers every required bit. Output
 * tiles are fail-closed: an output tile passes only when `availableOutputKeys`
 * is present and contains its `outputKey` (a declaring sensor is in scope).
 */
function areRequirementsMet(
  tileDef: IBrainTileDef,
  availableCapabilities: ReadonlyBitSet | undefined,
  availableOutputKeys: UniqueSet<string> | undefined
): boolean {
  const requirements = tileDef.requirements();
  if (!requirements.isEmpty()) {
    if (availableCapabilities === undefined) return false;
    const msb = requirements.msb();
    for (let i = 0; i <= msb; i++) {
      if (requirements.get(i) === 1 && availableCapabilities.get(i) === 0) return false;
    }
  }
  if (tileDef.kind === "output") {
    if (availableOutputKeys === undefined) return false;
    if (!availableOutputKeys.has((tileDef as BrainTileOutputDef).outputKey)) return false;
  }
  return true;
}

/**
 * Checks if a slot ID is in the filled list.
 */
function isSlotFilled(slotId: number, filledSlotIds: ReadonlyList<number>): boolean {
  for (let i = 0; i < filledSlotIds.size(); i++) {
    if (filledSlotIds.get(i) === slotId) return true;
  }
  return false;
}

/**
 * Looks up a tile definition across multiple catalogs.
 */
function findTileInCatalogs(tileId: TileId, catalogs: ReadonlyList<ITileCatalog>): IBrainTileDef | undefined {
  for (let ci = 0; ci < catalogs.size(); ci++) {
    const tileDef = catalogs.get(ci).get(tileId);
    if (tileDef) return tileDef;
  }
  return undefined;
}

/**
 * Whether the given expected type represents an actual type constraint.
 * CoreTypeIds.Unknown means "no constraint" -- all tiles should be included.
 */
function hasTypeConstraint(expectedType: TypeId | undefined): boolean {
  return expectedType !== undefined && expectedType !== CoreTypeIds.Unknown;
}

/**
 * Classifies a tile's type compatibility against an expected type.
 * Returns undefined if the tile is not compatible at all.
 *
 * A struct output is also compatible when an accessor tile in `catalogs` reads
 * a field of that struct which reaches the expected type; such a tile is
 * classified as Conversion, at the cost `accessorRefinementCost` reports.
 */
function classifyTypeCompatibility(
  outputType: TypeId | undefined,
  expectedType: TypeId | undefined,
  conversions: IConversionRegistry,
  catalogs: ReadonlyList<ITileCatalog>
): { compatibility: TileCompatibility; cost: number } | undefined {
  // If no constraint or unknown output type, compatibility is unchecked
  if (!hasTypeConstraint(expectedType) || !outputType || outputType === CoreTypeIds.Unknown) {
    return { compatibility: TileCompatibility.Unchecked, cost: 0 };
  }

  // Exact type match
  if (outputType === expectedType) {
    return { compatibility: TileCompatibility.Exact, cost: 0 };
  }

  // Conversion match
  const path = conversions.findBestPath(outputType, expectedType!, MAX_COERCION_PATH_LENGTH);
  if (path !== undefined && path.size() > 0) {
    let totalCost = 0;
    for (let i = 0; i < path.size(); i++) {
      totalCost += path.get(i).cost;
    }
    return { compatibility: TileCompatibility.Conversion, cost: totalCost };
  }

  const refinementCost = accessorRefinementCost(outputType, expectedType!, conversions, catalogs);
  if (refinementCost !== undefined) {
    return { compatibility: TileCompatibility.Conversion, cost: refinementCost };
  }

  // Not compatible
  return undefined;
}

/**
 * The cost of refining a value of `structTypeId` into `expectedType` with one
 * accessor tile from `catalogs`: 1 for the accessor step plus any conversion
 * from the accessor's field type. Returns undefined when no accessor tile reads
 * a field of that struct which reaches the expected type.
 */
function accessorRefinementCost(
  structTypeId: TypeId,
  expectedType: TypeId,
  conversions: IConversionRegistry,
  catalogs: ReadonlyList<ITileCatalog>
): number | undefined {
  let bestCost: number | undefined;

  for (let ci = 0; ci < catalogs.size(); ci++) {
    const allTiles = catalogs.get(ci).getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);
      if (tileDef.hidden || tileDef.deprecated) continue;
      if (tileDef.kind !== "accessor") continue;

      const accessorDef = tileDef as BrainTileAccessorDef;
      if (accessorDef.structTypeId !== structTypeId) continue;
      const fieldTypeId = accessorDef.fieldTypeId;
      if (fieldTypeId === expectedType) return 1; // Can't do better

      const path = conversions.findBestPath(fieldTypeId, expectedType, MAX_COERCION_PATH_LENGTH);
      if (path === undefined || path.size() === 0) continue;
      let cost = 1; // accessor step
      for (let j = 0; j < path.size(); j++) {
        cost += path.get(j).cost;
      }
      if (bestCost === undefined || cost < bestCost) bestCost = cost;
    }
  }

  return bestCost;
}

/**
 * Classifies a tile's output type against an expected type without consulting
 * the conversion registry. An exact match is Exact; a struct output an accessor
 * tile reads a field of exactly the expected type from is Conversion with cost
 * 1 (one accessor step refines the value); anything else is incompatible. No
 * constraint or an unknown output type is Unchecked.
 */
function classifyExactOrFieldCompatibility(
  outputType: TypeId | undefined,
  expectedType: TypeId | undefined,
  catalogs: ReadonlyList<ITileCatalog>
): { compatibility: TileCompatibility; cost: number } | undefined {
  if (!hasTypeConstraint(expectedType) || !outputType || outputType === CoreTypeIds.Unknown) {
    return { compatibility: TileCompatibility.Unchecked, cost: 0 };
  }
  if (outputType === expectedType) {
    return { compatibility: TileCompatibility.Exact, cost: 0 };
  }
  if (accessorReadsFieldType(outputType, expectedType!, catalogs)) {
    return { compatibility: TileCompatibility.Conversion, cost: 1 };
  }
  return undefined;
}

/** True when `catalogs` hold an accessor tile reading a field of exactly `fieldType` from `structTypeId`. */
function accessorReadsFieldType(
  structTypeId: TypeId,
  fieldType: TypeId,
  catalogs: ReadonlyList<ITileCatalog>
): boolean {
  for (let ci = 0; ci < catalogs.size(); ci++) {
    const allTiles = catalogs.get(ci).getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);
      if (tileDef.hidden || tileDef.deprecated) continue;
      if (tileDef.kind !== "accessor") continue;
      const accessorDef = tileDef as BrainTileAccessorDef;
      if (accessorDef.structTypeId === structTypeId && accessorDef.fieldTypeId === fieldType) return true;
    }
  }
  return false;
}

/**
 * Collects the slot IDs that have already been filled in an action expr.
 * Optionally excludes a single slot ID (used for replacement scenarios).
 */
function collectFilledSlotIds(expr: ActuatorExpr | SensorExpr, excludeSlotId?: number): ReadonlyList<number> {
  const ids = List.empty<number>();
  // When replacing a repeated slot, only exclude one instance of the slotId --
  // not all of them. Without this, replacing one [nearby] in [nearby][nearby]
  // would remove both fills, making the choice node think no option is selected
  // and incorrectly offering [far away] as an alternative.
  let excluded = false;
  for (let i = 0; i < expr.anons.size(); i++) {
    const id = expr.anons.get(i).slotId;
    if (!excluded && id === excludeSlotId) {
      excluded = true;
      continue;
    }
    ids.push(id);
  }
  for (let i = 0; i < expr.parameters.size(); i++) {
    const id = expr.parameters.get(i).slotId;
    if (!excluded && id === excludeSlotId) {
      excluded = true;
      continue;
    }
    ids.push(id);
  }
  for (let i = 0; i < expr.modifiers.size(); i++) {
    const id = expr.modifiers.get(i).slotId;
    if (!excluded && id === excludeSlotId) {
      excluded = true;
      continue;
    }
    ids.push(id);
  }
  return ids.asReadonly();
}

/**
 * Counts how many times a given slotId appears in the filled list.
 * Used for repeat cardinality checks where the same slot can be filled multiple times.
 */
function countSlotFills(slotId: number, filledSlotIds: ReadonlyList<number>): number {
  let count = 0;
  for (let i = 0; i < filledSlotIds.size(); i++) {
    if (filledSlotIds.get(i) === slotId) count++;
  }
  return count;
}

/**
 * Finds the BrainActionDeclaredArgSlot for an arg node of the call spec tree.
 * Slots are matched by spec-node identity: several arg nodes in one call spec
 * may reference the same arg tile (e.g. two anonymous Number params), and each
 * has its own slot.
 */
function findArgSlotBySpec(
  spec: BrainActionCallArgSpec,
  argSlots: ReadonlyList<BrainActionArgSlot>
): BrainActionDeclaredArgSlot | undefined {
  for (let i = 0; i < argSlots.size(); i++) {
    const slot = argSlots.get(i);
    if (isDeclaredArgSlot(slot) && slot.argSpec === spec) return slot;
  }
  return undefined;
}

/**
 * Checks whether any constituent arg in a call spec node has been filled.
 */
function specHasAnyFill(
  spec: BrainActionCallSpec,
  argSlots: ReadonlyList<BrainActionArgSlot>,
  filledSlotIds: ReadonlyList<number>
): boolean {
  switch (spec.type) {
    case "arg": {
      const slot = findArgSlotBySpec(spec, argSlots);
      return slot !== undefined && isSlotFilled(slot.slotId, filledSlotIds);
    }
    case "seq":
    case "bag":
      for (const item of spec.items) {
        if (specHasAnyFill(item, argSlots, filledSlotIds)) return true;
      }
      return false;
    case "choice":
      for (const option of spec.options) {
        if (specHasAnyFill(option, argSlots, filledSlotIds)) return true;
      }
      return false;
    case "optional":
    case "repeat":
      return specHasAnyFill(spec.item, argSlots, filledSlotIds);
    case "conditional":
      if (specHasAnyFill(spec.then, argSlots, filledSlotIds)) return true;
      return spec.else !== undefined && specHasAnyFill(spec.else, argSlots, filledSlotIds);
    default: {
      const _exhaustive: never = spec;
      return _exhaustive;
    }
  }
}

/**
 * Finds a named spec node within a call spec tree by its `name` property.
 * Used for evaluating `conditional` spec conditions.
 */
function findNamedSpec(spec: BrainActionCallSpec, name: string): BrainActionCallSpec | undefined {
  if (spec.name === name) return spec;
  switch (spec.type) {
    case "arg":
      return undefined;
    case "seq":
    case "bag":
      for (const item of spec.items) {
        const found = findNamedSpec(item, name);
        if (found !== undefined) return found;
      }
      return undefined;
    case "choice":
      for (const option of spec.options) {
        const found = findNamedSpec(option, name);
        if (found !== undefined) return found;
      }
      return undefined;
    case "optional":
    case "repeat":
      return findNamedSpec(spec.item, name);
    case "conditional": {
      const found = findNamedSpec(spec.then, name);
      if (found !== undefined) return found;
      return spec.else !== undefined ? findNamedSpec(spec.else, name) : undefined;
    }
    default: {
      const _exhaustive: never = spec;
      return _exhaustive;
    }
  }
}

/**
 * Whether the call spec still requires an argument that has no fill,
 * mirroring the parser's required-argument semantics: `optional` items are
 * never required, an `arg` with `required: false` may stay unfilled, a
 * `repeat` requires a fill only when its `min` is positive, a `choice`
 * requires a fill in one of its options (and its filled option must itself
 * be satisfied), and a `conditional` applies only to its active branch.
 *
 * @param rootSpec The root call spec, used for conditional condition lookup.
 * @param bagConditionalsOptional When true, a `conditional` standing directly
 *   as an item of a `bag` is never required, as the parser reads it.
 */
function hasUnfilledRequiredArg(
  spec: BrainActionCallSpec,
  argSlots: ReadonlyList<BrainActionArgSlot>,
  filledSlotIds: ReadonlyList<number>,
  rootSpec: BrainActionCallSpec,
  bagConditionalsOptional = false
): boolean {
  const unfilled = (inner: BrainActionCallSpec) =>
    hasUnfilledRequiredArg(inner, argSlots, filledSlotIds, rootSpec, bagConditionalsOptional);
  switch (spec.type) {
    case "arg": {
      if (spec.required === false) return false;
      const slot = findArgSlotBySpec(spec, argSlots);
      return slot !== undefined && !isSlotFilled(slot.slotId, filledSlotIds);
    }
    case "seq":
    case "bag":
      for (const item of spec.items) {
        if (spec.type === "bag" && bagConditionalsOptional && item.type === "conditional") continue;
        if (unfilled(item)) return true;
      }
      return false;
    case "optional":
      return false;
    case "repeat":
      return (spec.min ?? 0) > 0 && !specHasAnyFill(spec.item, argSlots, filledSlotIds);
    case "choice": {
      for (const option of spec.options) {
        if (specHasAnyFill(option, argSlots, filledSlotIds)) return unfilled(option);
      }
      return true;
    }
    case "conditional": {
      const condSpec = findNamedSpec(rootSpec, spec.condition);
      const conditionMet = condSpec !== undefined && specHasAnyFill(condSpec, argSlots, filledSlotIds);
      if (conditionMet) return unfilled(spec.then);
      return spec.else !== undefined && unfilled(spec.else);
    }
    default: {
      const _exhaustive: never = spec;
      return _exhaustive;
    }
  }
}

/**
 * Walks the call spec tree to collect arg slots that are currently
 * available for suggestion, respecting all grammar constraints:
 *
 * - **choice**: mutual exclusion -- if one option has a fill, others are excluded
 * - **repeat**: cardinality -- respects max bounds, allows multiple fills up to max
 * - **seq**: all items suggested (ordering is lenient for tile picker)
 * - **optional**: delegates to inner item
 * - **bag**: all items independently available
 * - **conditional**: evaluates named condition to pick the active branch
 *
 * @param repeatMax Max occurrences for args under this node.
 *   1 for normal single-use, N for repeat(max=N), undefined for unlimited.
 * @param rootSpec The root call spec, used for conditional condition lookup.
 */
function collectAvailableArgSlots(
  spec: BrainActionCallSpec,
  argSlots: ReadonlyList<BrainActionArgSlot>,
  filledSlotIds: ReadonlyList<number>,
  available: List<BrainActionDeclaredArgSlot>,
  repeatMax: number | undefined,
  rootSpec: BrainActionCallSpec
): void {
  switch (spec.type) {
    case "arg": {
      const slot = findArgSlotBySpec(spec, argSlots);
      if (slot === undefined) break;
      const fillCount = countSlotFills(slot.slotId, filledSlotIds);
      // Available if under the repeat max (undefined = no limit)
      if (repeatMax === undefined || fillCount < repeatMax) {
        available.push(slot);
      }
      break;
    }

    case "bag":
      for (const item of spec.items) {
        collectAvailableArgSlots(item, argSlots, filledSlotIds, available, repeatMax, rootSpec);
      }
      break;

    case "choice": {
      // Find which option (if any) has been selected
      let selectedOption: BrainActionCallSpec | undefined;
      for (const option of spec.options) {
        if (specHasAnyFill(option, argSlots, filledSlotIds)) {
          selectedOption = option;
          break;
        }
      }
      if (selectedOption !== undefined) {
        // Only the selected option's arg slots are available
        collectAvailableArgSlots(selectedOption, argSlots, filledSlotIds, available, repeatMax, rootSpec);
      } else {
        // No option selected yet -- all options are available
        for (const option of spec.options) {
          collectAvailableArgSlots(option, argSlots, filledSlotIds, available, repeatMax, rootSpec);
        }
      }
      break;
    }

    case "optional":
      collectAvailableArgSlots(spec.item, argSlots, filledSlotIds, available, repeatMax, rootSpec);
      break;

    case "repeat":
      // Override repeatMax with this repeat node's max bound
      collectAvailableArgSlots(spec.item, argSlots, filledSlotIds, available, spec.max, rootSpec);
      break;

    case "seq":
      // Suggest all items (ordering is lenient for the tile picker;
      // the parser enforces sequence constraints).
      for (const item of spec.items) {
        collectAvailableArgSlots(item, argSlots, filledSlotIds, available, repeatMax, rootSpec);
      }
      break;

    case "conditional": {
      // Check if the named condition spec has been matched (has any fills)
      const condSpec = findNamedSpec(rootSpec, spec.condition);
      const conditionMet = condSpec !== undefined && specHasAnyFill(condSpec, argSlots, filledSlotIds);
      if (conditionMet) {
        collectAvailableArgSlots(spec.then, argSlots, filledSlotIds, available, repeatMax, rootSpec);
      } else if (spec.else !== undefined) {
        collectAvailableArgSlots(spec.else, argSlots, filledSlotIds, available, repeatMax, rootSpec);
      }
      break;
    }
    default: {
      const _exhaustive: never = spec;
      break;
    }
  }
}

/**
 * Whether a placed parameter value is unfinished: `ErrorExpr` for a value the
 * parser could not read, `EmptyExpr` in synthetic / test contexts, or an
 * operator or assignment expression whose last operand or value is missing.
 */
function isUnfinishedValue(value: Expr): boolean {
  switch (value.kind) {
    case "empty":
    case "errorExpr":
      return true;
    case "binaryOp":
      return isUnfinishedValue(value.right);
    case "unaryOp":
      return isUnfinishedValue(value.operand);
    case "assignment":
      return isUnfinishedValue(value.value);
    default:
      return false;
  }
}

/**
 * Whether `value` is an open parenthesized group with nothing in it yet: an
 * `ErrorExpr` the parser marks as an unclosed group.
 */
function isEmptyOpenGroup(value: Expr): boolean {
  return value.kind === "errorExpr" && value.parenGroup === "unclosed";
}

/** Whether `expr` is a parameter whose placed value is unfinished (see `isUnfinishedValue`). */
function hasUnfinishedValue(expr: Expr): expr is ParameterExpr {
  return expr.kind === "parameter" && expr.value !== undefined && isUnfinishedValue(expr.value);
}

/** Whether `expr` is a lone parameter word: a parameter node with no value. */
function isLoneWord(expr: Expr): expr is ParameterExpr {
  return expr.kind === "parameter" && expr.value === undefined;
}

/** Whether the parameter filling slot `slotId` of `actionExpr`'s call declares `optionalValue`. */
function declaresOptionalValue(actionExpr: ActuatorExpr | SensorExpr, slotId: number): boolean {
  return findPresenceSlotId(actionExpr.tileDef.action.callDef.argSlots, slotId) !== undefined;
}

/**
 * The value of the parameter word of `actionExpr` standing at `tileIndex`.
 * Undefined when no parameter word stands there, or the word is lone.
 */
function valueOfWordAt(actionExpr: ActuatorExpr | SensorExpr, tileIndex: number): Expr | undefined {
  for (let i = 0; i < actionExpr.parameters.size(); i++) {
    const slot = actionExpr.parameters.get(i);
    if (slot.at === tileIndex && slot.expr.kind === "parameter") return slot.expr.value;
  }
  return undefined;
}

/** A filled parameter slot of an action call, with its parameter node. */
type ParameterSlotExpr = SlotExpr & { expr: ParameterExpr };

/**
 * The parameter of `actionExpr` whose word takes a tile placed at `tileIndex`
 * as the start of its value: the word stands directly before that index and
 * either is lone or has a value of the one tile standing there. Undefined when
 * no word takes the tile.
 */
function wordAwaitingValueAt(actionExpr: ActuatorExpr | SensorExpr, tileIndex: number): ParameterSlotExpr | undefined {
  for (let i = 0; i < actionExpr.parameters.size(); i++) {
    const slot = actionExpr.parameters.get(i);
    const word = slot.expr;
    if (word.kind !== "parameter" || slot.at + 1 !== tileIndex) continue;
    return word.value === undefined || word.span.to === tileIndex + 1 ? { ...slot, expr: word } : undefined;
  }
  return undefined;
}

/**
 * Whether a parameter of `actionExpr` must get a value before the call takes
 * any other tile: `awaitedWord`, the word awaiting its value at the position
 * (see `wordAwaitingValueAt`), does not declare `optionalValue`, or a placed
 * value is unfinished. `excludeSlotId` names a slot whose placed value is
 * ignored (used for replacement scenarios).
 */
function hasParametersNeedingValues(
  actionExpr: ActuatorExpr | SensorExpr,
  awaitedWord: ParameterSlotExpr | undefined,
  excludeSlotId?: number
): boolean {
  if (awaitedWord !== undefined && !declaresOptionalValue(actionExpr, awaitedWord.slotId)) return true;
  for (let i = 0; i < actionExpr.parameters.size(); i++) {
    if (actionExpr.parameters.get(i).slotId === excludeSlotId) continue;
    if (hasUnfinishedValue(actionExpr.parameters.get(i).expr)) return true;
  }
  return false;
}

/**
 * Whether `expr` holds, among its operands, assignment values, accessed objects
 * and argument values to any depth, a call that stays incomplete whatever tile
 * is placed: a call with a lone word of a parameter that does not declare
 * `optionalValue`, when the word is not the side's last tile and the placed
 * tile neither replaces nor directly follows it; or, when the tile is
 * appended, a call ending before `sideEnd` with a required argument unplaced
 * as the parser reads it (see `hasUnfilledRequiredArg`).
 *
 * @param sideEnd Index after the side's last tile; undefined when a tile
 *   outside `expr` ends the side.
 * @param replacedIndex Index of the tile the placed tile replaces; undefined
 *   when the tile is appended.
 */
function holdsStrandedIncompleteCall(
  expr: Expr,
  sideEnd: number | undefined,
  replacedIndex: number | undefined
): boolean {
  const holds = (inner: Expr) => holdsStrandedIncompleteCall(inner, sideEnd, replacedIndex);
  switch (expr.kind) {
    case "binaryOp":
      return holds(expr.left) || holds(expr.right);
    case "unaryOp":
      return holds(expr.operand);
    case "assignment":
      return holds(expr.value);
    case "fieldAccess":
      return holds(expr.object);
    case "sensor":
    case "actuator": {
      for (let i = 0; i < expr.parameters.size(); i++) {
        const slot = expr.parameters.get(i);
        const word = slot.expr;
        if (word.kind === "parameter" && word.value !== undefined && holds(word.value)) return true;
        if (!isLoneWord(word) || declaresOptionalValue(expr, slot.slotId)) continue;
        if (word.span.to !== sideEnd && word.span.to !== replacedIndex && slot.at !== replacedIndex) return true;
      }
      for (let i = 0; i < expr.anons.size(); i++) {
        if (holds(expr.anons.get(i).expr)) return true;
      }
      if (replacedIndex !== undefined || expr.span.to === sideEnd) return false;
      const callDef = expr.tileDef.action.callDef;
      const filled = collectFilledSlotIds(expr);
      return hasUnfilledRequiredArg(callDef.callSpec, callDef.argSlots, filled, callDef.callSpec, true);
    }
    default:
      return false;
  }
}

/**
 * Checks whether any filled anonymous slot in the action expr has an
 * incomplete value expression (e.g., a binary op with missing right operand).
 * This is the anonymous-slot counterpart of hasParametersNeedingValues.
 *
 * Anonymous slots that are empty or error-only are handled by
 * collectAvailableArgSlots (the slot counts as unfilled). This function
 * targets the case where a value was partially entered.
 */
function hasIncompleteAnonValues(actionExpr: ActuatorExpr | SensorExpr, excludeSlotId?: number): boolean {
  for (let i = 0; i < actionExpr.anons.size(); i++) {
    if (actionExpr.anons.get(i).slotId === excludeSlotId) continue;
    const anonExpr = actionExpr.anons.get(i).expr;
    if (anonExpr.kind !== "empty" && anonExpr.kind !== "errorExpr" && !isCompleteValueExpr(anonExpr)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether an unclosed parenthesized group sits anywhere inside `expr`,
 * including a group marked on `expr` itself.
 */
function holdsUnclosedParenGroup(expr: Expr): boolean {
  if (expr.parenGroup === "unclosed") return true;
  switch (expr.kind) {
    case "binaryOp":
      return holdsUnclosedParenGroup(expr.left) || holdsUnclosedParenGroup(expr.right);
    case "unaryOp":
      return holdsUnclosedParenGroup(expr.operand);
    case "assignment":
      return holdsUnclosedParenGroup(expr.target) || holdsUnclosedParenGroup(expr.value);
    case "parameter":
      return expr.value !== undefined && holdsUnclosedParenGroup(expr.value);
    case "fieldAccess":
      return holdsUnclosedParenGroup(expr.object);
    case "errorExpr":
      return expr.expr !== undefined && holdsUnclosedParenGroup(expr.expr);
    case "sensor":
    case "actuator":
      return hasUnclosedParenGroupInArgs(expr);
    default:
      return false;
  }
}

/** Whether any slot in `slots` other than `excludeSlotId` holds an unclosed paren group. */
function slotsHoldUnclosedParenGroup(slots: ReadonlyList<SlotExpr>, excludeSlotId?: number): boolean {
  for (let i = 0; i < slots.size(); i++) {
    if (slots.get(i).slotId === excludeSlotId) continue;
    if (holdsUnclosedParenGroup(slots.get(i).expr)) return true;
  }
  return false;
}

/**
 * Whether an unclosed parenthesized group is being written inside one of
 * `actionExpr`'s arguments, so no further argument can join the call until it
 * closes. A group marked on the call node itself encloses the whole call and
 * does not count. Modifier slots hold no sub-expression and are skipped.
 */
function hasUnclosedParenGroupInArgs(actionExpr: ActuatorExpr | SensorExpr, excludeSlotId?: number): boolean {
  return (
    slotsHoldUnclosedParenGroup(actionExpr.anons, excludeSlotId) ||
    slotsHoldUnclosedParenGroup(actionExpr.parameters, excludeSlotId)
  );
}

/**
 * Whether a value of `valueType` standing where `acceptedTypes` are accepted
 * waits for an accessor: it is a struct, at least one type is accepted, and
 * every accepted type is a type constraint (see `hasTypeConstraint`) the
 * struct neither is nor converts to.
 */
function awaitsAccessor(
  valueType: TypeId | undefined,
  acceptedTypes: ReadonlyList<TypeId> | undefined,
  types: ITypeRegistry,
  conversions: IConversionRegistry
): boolean {
  if (valueType === undefined || acceptedTypes === undefined || acceptedTypes.size() === 0) return false;
  if (types.get(valueType)?.coreType !== NativeType.Struct) return false;
  for (let i = 0; i < acceptedTypes.size(); i++) {
    const accepted = acceptedTypes.get(i);
    if (!hasTypeConstraint(accepted) || accepted === valueType) return false;
    const path = conversions.findBestPath(valueType, accepted, MAX_COERCION_PATH_LENGTH);
    if (path !== undefined && path.size() > 0) return false;
  }
  return true;
}

/**
 * Whether a complete value placed in an argument of `actionExpr` waits for
 * an accessor where it stands (see `awaitsAccessor`, with the types
 * `argumentSlotTypes` gives), such as `[me] [position]` in a Number slot,
 * which awaits `[x]`. The argument filling `excludeSlotId` is skipped.
 */
function hasStructValuePendingAccessor(
  actionExpr: ActuatorExpr | SensorExpr,
  catalogs: ReadonlyList<ITileCatalog>,
  types: ITypeRegistry,
  conversions: IConversionRegistry,
  excludeSlotId?: number
): boolean {
  const pending = (slot: SlotExpr, value: Expr | undefined) =>
    slot.slotId !== excludeSlotId &&
    value !== undefined &&
    isCompleteValueExpr(value) &&
    awaitsAccessor(getExprOutputType(value), argumentSlotTypes(actionExpr, value, catalogs), types, conversions);
  for (let i = 0; i < actionExpr.parameters.size(); i++) {
    const slot = actionExpr.parameters.get(i);
    if (slot.expr.kind === "parameter" && pending(slot, slot.expr.value)) return true;
  }
  for (let i = 0; i < actionExpr.anons.size(); i++) {
    const slot = actionExpr.anons.get(i);
    if (pending(slot, slot.expr)) return true;
  }
  return false;
}

/**
 * The value types the argument of `actionExpr` holding `value` accepts: the
 * parameter's type for a parameter's value; for a bare value, its anonymous
 * slot's type plus the type of every other anonymous option of the slot's
 * choice group. Empty when no argument of `actionExpr` holds `value`.
 */
function argumentSlotTypes(
  actionExpr: ActuatorExpr | SensorExpr,
  value: Expr,
  catalogs: ReadonlyList<ITileCatalog>
): ReadonlyList<TypeId> {
  const accepted = List.empty<TypeId>();
  for (let i = 0; i < actionExpr.parameters.size(); i++) {
    const word = actionExpr.parameters.get(i).expr;
    if (word.kind === "parameter" && word.value === value) {
      accepted.push(word.tileDef.dataType);
      return accepted.asReadonly();
    }
  }
  const argSlots = actionExpr.tileDef.action.callDef.argSlots;
  const pushAnonymousType = (slot: BrainActionDeclaredArgSlot) => {
    const argTileDef = findTileInCatalogs(slot.argSpec.tileId, catalogs);
    if (argTileDef && argTileDef.kind === "parameter") accepted.push((argTileDef as BrainTileParameterDef).dataType);
  };
  for (let i = 0; i < actionExpr.anons.size(); i++) {
    if (actionExpr.anons.get(i).expr !== value) continue;
    const slotId = actionExpr.anons.get(i).slotId;
    for (let j = 0; j < argSlots.size(); j++) {
      const slotDef = argSlots.get(j);
      if (!isDeclaredArgSlot(slotDef) || slotDef.slotId !== slotId) continue;
      pushAnonymousType(slotDef);
      if (slotDef.choiceGroup !== undefined) {
        for (let k = 0; k < argSlots.size(); k++) {
          const sibling = argSlots.get(k);
          if (!isDeclaredArgSlot(sibling) || !sibling.argSpec.anonymous) continue;
          if (sibling.choiceGroup !== slotDef.choiceGroup || sibling.slotId === slotId) continue;
          pushAnonymousType(sibling);
        }
      }
      break;
    }
    break;
  }
  return accepted.asReadonly();
}

/** The parameter types of the anonymous slots among `slots`, one per slot. */
function anonymousSlotTypes(
  slots: ReadonlyList<BrainActionDeclaredArgSlot>,
  catalogs: ReadonlyList<ITileCatalog>
): List<TypeId> {
  const accepted = List.empty<TypeId>();
  for (let i = 0; i < slots.size(); i++) {
    const slot = slots.get(i);
    if (!slot.argSpec.anonymous) continue;
    const argTileDef = findTileInCatalogs(slot.argSpec.tileId, catalogs);
    if (argTileDef && argTileDef.kind === "parameter") accepted.push((argTileDef as BrainTileParameterDef).dataType);
  }
  return accepted;
}

/**
 * Whether an expression is a "complete value" that can be extended with an
 * infix operator. For example, a literal `[1]` or a binary op `[1] [+] [1]`
 * are complete values, while `empty` and `errorExpr` are not.
 */
function isCompleteValueExpr(expr: Expr): expr is Expr & { span: Span } {
  switch (expr.kind) {
    case "literal":
    case "variable":
    case "output":
    case "sensor":
    case "fieldAccess":
      return true;
    case "binaryOp":
      return isCompleteValueExpr(expr.right);
    case "unaryOp":
      return isCompleteValueExpr(expr.operand);
    case "assignment":
      return isCompleteValueExpr(expr.value);
    default:
      return false;
  }
}

/**
 * Whether a sensor call placed before `expr` reads all of it as one argument
 * value: every operator joining its operands, outside parenthesized groups, is
 * arithmetic (see `isArithmeticOperator`).
 */
function isArithmeticValueExpr(expr: Expr): boolean {
  if (expr.parenGroup !== undefined) return true;
  switch (expr.kind) {
    case "binaryOp":
      return (
        isArithmeticOperator(expr.operator.op.id) &&
        isArithmeticValueExpr(expr.left) &&
        isArithmeticValueExpr(expr.right)
      );
    case "unaryOp":
      return isArithmeticValueExpr(expr.operand);
    case "assignment":
      return false;
    default:
      return true;
  }
}

/**
 * Whether the operator tile at `tileIndex` joins operands of an argument value
 * of a sensor call, outside any parenthesized group inside that value.
 * `inSensorValue` says whether `expr` stands in such a value; pass false for
 * the side's whole expression.
 */
function operatorStandsInSensorValue(expr: Expr, tileIndex: number, inSensorValue: boolean): boolean {
  const inValue = inSensorValue && expr.parenGroup === undefined;
  const within = (child: Expr, childInValue: boolean) =>
    exprContainsTileIndex(child, tileIndex) && operatorStandsInSensorValue(child, tileIndex, childInValue);
  switch (expr.kind) {
    case "binaryOp":
      if (exprContainsTileIndex(expr.left, tileIndex))
        return operatorStandsInSensorValue(expr.left, tileIndex, inValue);
      if (exprContainsTileIndex(expr.right, tileIndex))
        return operatorStandsInSensorValue(expr.right, tileIndex, inValue);
      return inValue;
    case "assignment":
      if (exprContainsTileIndex(expr.target, tileIndex))
        return operatorStandsInSensorValue(expr.target, tileIndex, inValue);
      if (exprContainsTileIndex(expr.value, tileIndex))
        return operatorStandsInSensorValue(expr.value, tileIndex, inValue);
      return inValue;
    case "unaryOp":
      return within(expr.operand, inValue);
    case "fieldAccess":
      return within(expr.object, inValue);
    case "errorExpr":
      return expr.expr !== undefined && within(expr.expr, inValue);
    case "sensor":
    case "actuator": {
      const callIsSensor = expr.kind === "sensor";
      for (let i = 0; i < expr.anons.size(); i++) {
        if (within(expr.anons.get(i).expr, callIsSensor)) return true;
      }
      for (let i = 0; i < expr.parameters.size(); i++) {
        const word = expr.parameters.get(i).expr;
        if (word.kind === "parameter" && word.value !== undefined && within(word.value, callIsSensor)) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * The expression whose result an infix operator other than an arithmetic one
 * takes when it directly follows an argument value of the sensor `call`
 * inside `root`, the side's expression. `filledSlotIds` lists the slots of
 * `call` counted as filled.
 * - `call` holding a parenthesized group of its own, standing as a left
 *   operand or standing as a whole argument value of an actuator: `call`,
 *   when it has every required argument.
 * - `call` as the operand of a prefix operator: that unary expression, when
 *   `call` has every required argument.
 * - `call` as a right operand or an assigned value: the expression holding
 *   it, up to the nearest enclosing parenthesized group or actuator argument
 *   value, or `root`.
 * Returns undefined when `call` is `root` outside a group, and when an
 * argument value of another sensor holds `call` outside any group.
 */
function resultTakerAfterSensorValue(
  root: Expr,
  call: SensorExpr,
  filledSlotIds: ReadonlyList<number>
): Expr | undefined {
  const callDef = call.tileDef.action.callDef;
  const hasRequiredArgs = !hasUnfilledRequiredArg(callDef.callSpec, callDef.argSlots, filledSlotIds, callDef.callSpec);
  if (call.parenGroup !== undefined) return hasRequiredArgs ? call : undefined;
  if (call === root) return undefined;
  return resultTakerWithin(root, root, call, hasRequiredArgs);
}

/**
 * Walks `expr` toward `call` for `resultTakerAfterSensorValue`. `region` is
 * the outermost expression of the operator expression holding `expr`, or
 * undefined when that expression is an argument value of a sensor, where
 * only arithmetic operators continue.
 */
function resultTakerWithin(
  expr: Expr,
  region: Expr | undefined,
  call: SensorExpr,
  hasRequiredArgs: boolean
): Expr | undefined {
  const top = expr.parenGroup !== undefined ? expr : region;
  if (expr === call) return top !== undefined && hasRequiredArgs ? call : undefined;
  const holdsCall = (child: Expr) => exprContainsTileIndex(child, call.span.from);
  switch (expr.kind) {
    case "unaryOp":
      if (expr.operand === call) return top !== undefined && hasRequiredArgs ? expr : undefined;
      return resultTakerWithin(expr.operand, top, call, hasRequiredArgs);
    case "binaryOp":
      if (expr.right === call) return top;
      return resultTakerWithin(holdsCall(expr.left) ? expr.left : expr.right, top, call, hasRequiredArgs);
    case "assignment":
      if (expr.value === call) return top;
      return resultTakerWithin(holdsCall(expr.target) ? expr.target : expr.value, top, call, hasRequiredArgs);
    case "fieldAccess":
      return resultTakerWithin(expr.object, top, call, hasRequiredArgs);
    case "errorExpr":
      return expr.expr !== undefined ? resultTakerWithin(expr.expr, top, call, hasRequiredArgs) : undefined;
    case "sensor":
    case "actuator": {
      for (let i = 0; i < expr.anons.size(); i++) {
        const value = expr.anons.get(i).expr;
        if (holdsCall(value)) {
          return resultTakerWithin(value, expr.kind === "actuator" ? value : undefined, call, hasRequiredArgs);
        }
      }
      for (let i = 0; i < expr.parameters.size(); i++) {
        const word = expr.parameters.get(i).expr;
        if (word.kind === "parameter" && word.value !== undefined && holdsCall(word.value)) {
          const value = word.value;
          return resultTakerWithin(value, expr.kind === "actuator" ? value : undefined, call, hasRequiredArgs);
        }
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

/**
 * For an incomplete expression, determines the expected type of the missing
 * sub-expression if it can be statically inferred. For example:
 * - `[$vec].[x] = _` -> the field type of x (Number)
 * - `[$numVar] = _` -> the variable type (Number)
 * - `[1] [+] _` -> undefined (operator result depends on overload resolution)
 */
function incompleteExprExpectedType(
  expr: Expr,
  operatorOverloads?: IOperatorOverloads,
  conversions?: IConversionRegistry
): TypeId | undefined {
  switch (expr.kind) {
    case "assignment":
      if (expr.target.kind === "fieldAccess") {
        return expr.target.accessor.fieldTypeId;
      }
      return expr.target.tileDef.varType;
    case "binaryOp":
      // Walk to the incomplete tail
      if (!isCompleteValueExpr(expr.right)) {
        // First try to determine the expected type from the nested incomplete expression
        const nestedType = incompleteExprExpectedType(expr.right, operatorOverloads, conversions);
        if (nestedType !== undefined) return nestedType;

        // If the nested expression couldn't determine a type (e.g., it's an errorExpr),
        // infer it from this operator's overloads and the LHS type. For example,
        // ["hello"] [!=] _ -> LHS is String, != has overload (String, String) ->
        // Boolean, so the expected RHS type is String. Nil is not a
        // tile-selectable type, so an overload taking it does not count.
        if (operatorOverloads) return rightOperandType(expr, operatorOverloads, conversions, true);
      }
      return undefined;
    case "unaryOp":
      if (!isCompleteValueExpr(expr.operand)) {
        return incompleteExprExpectedType(expr.operand, operatorOverloads, conversions);
      }
      return undefined;
    default:
      return undefined;
  }
}

/**
 * Whether `operator` is equal-to or not-equal-to and has an overload taking
 * `leftType` exactly as its left operand and nil as its right. False when
 * `leftType` is undefined.
 */
function equalityTakesNilOnRight(
  operator: BrainTileOperatorDef,
  leftType: TypeId | undefined,
  operatorOverloads: IOperatorOverloads
): boolean {
  const opId = operator.op.id;
  if (opId !== CoreOpId.EqualTo && opId !== CoreOpId.NotEqualTo) return false;
  return leftType !== undefined && operatorOverloads.resolve(opId, [leftType, CoreTypeIds.Nil]) !== undefined;
}

/**
 * Whether the missing operand of the incomplete expression `expr` takes the
 * nil literal: it is the value of an assignment, whatever the target, or the
 * right operand of an equal-to or not-equal-to operation whose operator has
 * an overload taking the left operand's type with nil on the right. Walks to
 * the incomplete tail through right operands, prefix operands and assignment
 * values.
 */
function missingOperandTakesNil(
  expr: Expr,
  operatorOverloads: IOperatorOverloads,
  conversions: IConversionRegistry
): boolean {
  switch (expr.kind) {
    case "binaryOp": {
      if (isCompleteValueExpr(expr.right)) return false;
      if (expr.right.kind !== "empty" && expr.right.kind !== "errorExpr") {
        return missingOperandTakesNil(expr.right, operatorOverloads, conversions);
      }
      const leftType = getExprOutputType(expr.left, operatorOverloads, conversions);
      return equalityTakesNilOnRight(expr.operator, leftType, operatorOverloads);
    }
    case "unaryOp":
      return !isCompleteValueExpr(expr.operand) && missingOperandTakesNil(expr.operand, operatorOverloads, conversions);
    case "assignment":
      if (isCompleteValueExpr(expr.value)) return false;
      if (expr.value.kind === "empty" || expr.value.kind === "errorExpr") return true;
      return missingOperandTakesNil(expr.value, operatorOverloads, conversions);
    default:
      return false;
  }
}

/**
 * Walks to the rightmost primary (leaf) expression in the tree.
 * Since accessor tiles bind at maximum precedence (postfix), the type
 * relevant for accessor suggestions is the trailing primary, not the
 * type of the overall expression. For example, in `[$vec].[x] = [$vec]`,
 * the trailing primary is the rightmost `[$vec]`, whose struct type
 * determines which accessors are valid.
 */
function trailingPrimaryExpr(expr: Expr): Expr {
  switch (expr.kind) {
    case "binaryOp":
      return trailingPrimaryExpr(expr.right);
    case "unaryOp":
      return trailingPrimaryExpr(expr.operand);
    case "assignment":
      return trailingPrimaryExpr(expr.value);
    default:
      return expr;
  }
}

/**
 * The type the right operand of `expr` must have, read from the overloads of
 * its operator that take the left operand's type exactly as their first
 * operand: the one right-operand type they share. Undefined when the left
 * operand's type is unknown, when no overload takes it, or when they disagree.
 * With `skipNil`, an overload taking nil on the right does not count.
 */
function rightOperandType(
  expr: BinaryOpExpr,
  operatorOverloads: IOperatorOverloads,
  conversions: IConversionRegistry | undefined,
  skipNil: boolean
): TypeId | undefined {
  const leftType = getExprOutputType(expr.left, operatorOverloads, conversions);
  if (!leftType) return undefined;
  const allOverloads = expr.operator.op.overloads();
  let rhsType: TypeId | undefined;
  for (let i = 0; i < allOverloads.size(); i++) {
    const overload = allOverloads.get(i);
    const rhs = overload.argTypes[1];
    if (overload.argTypes[0] !== leftType || rhs === undefined || (skipNil && rhs === CoreTypeIds.Nil)) continue;
    if (rhsType === undefined) {
      rhsType = rhs;
    } else if (rhsType !== rhs) {
      return undefined;
    }
  }
  return rhsType;
}

/**
 * The complete slot value of an action call that ends exactly at
 * `tileIndex`: the value an infix operator placed at that index would
 * extend. Searches anonymous slot values and parameter values; returns
 * undefined when no complete value ends there.
 */
function slotValueEndingAt(actionExpr: ActuatorExpr | SensorExpr, tileIndex: number): Expr | undefined {
  for (let i = 0; i < actionExpr.anons.size(); i++) {
    const slotExpr = actionExpr.anons.get(i).expr;
    if (isCompleteValueExpr(slotExpr) && slotExpr.span.to === tileIndex) return slotExpr;
  }
  for (let i = 0; i < actionExpr.parameters.size(); i++) {
    const slotExpr = actionExpr.parameters.get(i).expr;
    if (
      slotExpr.kind === "parameter" &&
      slotExpr.value !== undefined &&
      isCompleteValueExpr(slotExpr.value) &&
      slotExpr.value.span.to === tileIndex
    ) {
      return slotExpr.value;
    }
  }
  return undefined;
}

/**
 * Determines the output type of an expression, if it can be statically
 * determined from the AST and operator overload table. Returns undefined
 * for expressions whose type cannot be resolved (e.g., unknown operators,
 * error expressions).
 */
function getExprOutputType(
  expr: Expr,
  operatorOverloads?: IOperatorOverloads,
  conversions?: IConversionRegistry
): TypeId | undefined {
  switch (expr.kind) {
    case "literal":
      return expr.tileDef.valueType;
    case "variable":
      return expr.tileDef.varType;
    case "sensor":
      return expr.tileDef.outputType;
    case "output":
      return expr.tileDef.outputType;
    case "actuator":
      return CoreTypeIds.Void;
    case "assignment":
      if (expr.target.kind === "fieldAccess") {
        return expr.target.accessor.fieldTypeId;
      }
      return expr.target.tileDef.varType;
    case "fieldAccess":
      return expr.accessor.fieldTypeId;
    case "binaryOp": {
      if (!operatorOverloads) return undefined;
      const leftType = getExprOutputType(expr.left, operatorOverloads, conversions);
      const rightType = getExprOutputType(expr.right, operatorOverloads, conversions);
      if (!leftType || !rightType) return undefined;
      const resolved = operatorOverloads.resolve(expr.operator.op.id, [leftType, rightType]);
      return resolved?.overload.resultType;
    }
    case "unaryOp": {
      if (!operatorOverloads) return undefined;
      const operandType = getExprOutputType(expr.operand, operatorOverloads, conversions);
      if (!operandType) return undefined;
      const resolved = operatorOverloads.resolve(expr.operator.op.id, [operandType]);
      return resolved?.overload.resultType;
    }
    default:
      return undefined;
  }
}

/**
 * Checks whether an operator has any overload that directly accepts the
 * given type as its first operand (the left operand of an infix operator,
 * or the single operand of a prefix operator). Returns true if an exact
 * match exists, or false if no overload is compatible.
 *
 * Unlike value-tile suggestions, operators do NOT use conversion-based
 * matching. Suggesting `subtract` when the LHS is a String (via
 * String->Number conversion) is confusing -- only operators with a
 * direct overload for the operand type are offered.
 */
function operatorHasFirstOperandOverload(opDef: BrainTileOperatorDef, operandType: TypeId): boolean {
  const allOverloads = opDef.op.overloads();
  for (let i = 0; i < allOverloads.size(); i++) {
    const overload = allOverloads.get(i);
    const firstArgType = overload.argTypes[0];
    if (firstArgType === operandType) return true;
  }
  return false;
}

/**
 * Computes the effective left operand type for a candidate infix operator,
 * accounting for precedence-based rebinding in the Pratt parser.
 *
 * When the current expression is a completed binaryOp (e.g., `[a] [>] [b]`)
 * and the candidate operator has higher precedence than the outermost operator,
 * the parser would rebind the candidate with the right operand rather than the
 * whole expression. For example, placing `[*]` after `[a] [>] [b]` produces
 * `[a] [>] ([b] [*] ...)` because `*` (precedence 20) binds tighter than `>`
 * (precedence 5). In this case the effective LHS for `*` is `[b]` (Number),
 * not the whole `[a] [>] [b]` (Boolean).
 *
 * Walks nested binaryOp right operands recursively to handle chains like
 * `[a] [>] [b] [+] [c]` where `*` (prec 20 > `+` prec 10) rebinds with `[c]`.
 */
function effectiveLhsType(
  expr: Expr,
  candidatePrecedence: number,
  operatorOverloads: IOperatorOverloads,
  conversions: IConversionRegistry
): TypeId | undefined {
  if (expr.kind === "binaryOp") {
    const outerPrec = expr.operator.op.parse.precedence;
    if (candidatePrecedence > outerPrec) {
      return effectiveLhsType(expr.right, candidatePrecedence, operatorOverloads, conversions);
    }
  }
  return getExprOutputType(expr, operatorOverloads, conversions);
}

/**
 * Whether a tile can produce a value in an expression position.
 * Excludes operators (context-dependent), control flow, modifiers,
 * and parameters (action-call only).
 */
function isValueProducingTile(tileDef: IBrainTileDef): boolean {
  switch (tileDef.kind) {
    case "literal":
    case "variable":
    case "output":
    case "sensor":
    case "factory":
    case "page":
      return true;
    default:
      return false;
  }
}

/** Whether `tileDef` is the nil literal, the literal tile of the nil type. */
function isNilLiteral(tileDef: IBrainTileDef): boolean {
  return tileDef.kind === "literal" && (tileDef as BrainTileLiteralDef).valueType === CoreTypeIds.Nil;
}

// ---- Replacement Context ----

/**
 * The constraint a value replacement position imposes on candidate tiles,
 * derived from the enclosing AST node. A `value` role without a constraint
 * offers all value-producing tiles unchecked.
 */
type ValueConstraint =
  /**
   * A single expected type; convertible and struct-field matches are offered.
   * `takesNil`: whether the nil literal is offered as well; true for the value
   * of an assignment and for a parenthesized group that is a parameter's whole
   * value.
   */
  | { kind: "typed"; expectedType: TypeId; takesNil?: boolean }
  /**
   * Operand of an operator. `types` are the operand types the operator's
   * overloads accept at this position, narrowed by the other operand's type
   * when it is known. The compiler applies operand conversions (binary and
   * unary alike), so convertible and struct-field matches are offered.
   * `takesNil`: whether the nil literal is offered; true for the right
   * operand of an equal-to or not-equal-to operation whose operator has an
   * overload taking the left operand's type with nil on the right.
   */
  | { kind: "operand"; types: ReadonlyList<TypeId>; takesNil?: boolean }
  /**
   * Target of an assignment, or the base chain of a field-access target.
   * Only l-value tiles are valid here (see `isLValueTile`). When `valueType`
   * is known the tile must match it exactly, be reachable from it through a
   * registered conversion (assignment converts the value into the target's
   * type), or reach it through a single exact-typed field accessor step on
   * either side. An undefined `valueType` leaves the type unchecked.
   */
  | { kind: "assignTarget"; valueType?: TypeId }
  /**
   * Base of a field-access chain outside an assignment target. Value tiles
   * are not type-restricted (the field read re-applies to the new base), but
   * a prefix operator placed here receives the chain's field value as its
   * operand and must accept `fieldType`.
   */
  | { kind: "accessorBase"; fieldType: TypeId };

/**
 * Describes the structural role of a tile being replaced in the AST.
 * Used to determine what tiles are valid replacements.
 */
type ReplacementRole =
  /** Top-level or unknown position -- suggest all placement-compatible tiles. */
  | { kind: "expressionPosition" }
  /** Value-producing position (operand, assignment value, parameter value, etc.). */
  | { kind: "value"; constraint?: ValueConstraint }
  /** Infix operator position in a binary expression or assignment. */
  | { kind: "infixOperator"; leftExpr?: Expr; rightExpr?: Expr }
  /** Prefix operator position in a unary expression. */
  | { kind: "prefixOperator"; operandExpr?: Expr }
  /** Parameter, modifier, or anonymous slot tile inside an action call. */
  | { kind: "actionCallArg"; actionExpr: ActuatorExpr | SensorExpr; excludeSlotId?: number }
  /**
   * Accessor tile position in a field access expression. `objectExpr` is the
   * value the accessor reads; `standsAlone` is true when the field access is
   * the root of the side's expression tree.
   */
  | { kind: "accessorPosition"; structTypeId: TypeId; objectExpr: Expr; standsAlone: boolean };

/**
 * Builds the operand constraint for one side of an operator from its
 * registered overloads: the set of types the overloads accept at
 * `operandIndex`. When `otherType` is known, only overloads whose other
 * operand accepts it (exactly or via conversion) contribute. Returns
 * undefined when no overload survives, leaving the position unconstrained.
 */
function operandConstraint(
  operator: BrainTileOperatorDef,
  operandIndex: number,
  otherType: TypeId | undefined,
  conversions: IConversionRegistry
): ValueConstraint | undefined {
  const overloads = operator.op.overloads();
  const operandTypes = List.empty<TypeId>();
  for (let i = 0; i < overloads.size(); i++) {
    const overload = overloads.get(i);
    const ownType = overload.argTypes[operandIndex];
    if (ownType === undefined) continue;
    if (otherType !== undefined) {
      const otherSideType = overload.argTypes[1 - operandIndex];
      if (otherSideType === undefined) continue;
      if (otherSideType !== otherType) {
        const path = conversions.findBestPath(otherType, otherSideType, MAX_COERCION_PATH_LENGTH);
        if (path === undefined || path.size() === 0) continue;
      }
    }
    let alreadyIncluded = false;
    for (let j = 0; j < operandTypes.size(); j++) {
      if (operandTypes.get(j) === ownType) {
        alreadyIncluded = true;
        break;
      }
    }
    if (!alreadyIncluded) operandTypes.push(ownType);
  }
  if (operandTypes.size() === 0) return undefined;
  return { kind: "operand", types: operandTypes.asReadonly() };
}

/**
 * Whether an expr's span contains the given tile index (half-open interval).
 */
function exprContainsTileIndex(expr: Expr, tileIndex: number): boolean {
  switch (expr.kind) {
    case "empty":
      return false;
    case "errorExpr":
      return expr.span !== undefined && tileIndex >= expr.span.from && tileIndex < expr.span.to;
    default:
      return tileIndex >= expr.span.from && tileIndex < expr.span.to;
  }
}

/**
 * Walks the AST using span information to determine the structural role
 * of the tile at `tileIndex`. This tells us what kinds of tiles are valid
 * replacements for the tile at that position. Value positions carry the
 * constraint the enclosing node imposes (see `ValueConstraint`).
 *
 * @param expr - The root expression to walk
 * @param tileIndex - The index of the tile being replaced in the flat tile list
 * @param parentRole - The role assigned by the parent node (passed down recursively)
 * @param operatorOverloads - Overload table used to type operands and derive constraints
 * @param conversions - Conversion registry used when narrowing operator overloads
 */
function findReplacementRole(
  expr: Expr,
  tileIndex: number,
  parentRole: ReplacementRole,
  operatorOverloads: IOperatorOverloads,
  conversions: IConversionRegistry
): ReplacementRole {
  switch (expr.kind) {
    case "empty":
    case "literal":
    case "variable":
    case "output":
    case "modifier":
      // Leaf nodes -- the role is whatever the parent says
      return parentRole;

    case "errorExpr":
      if (expr.expr && exprContainsTileIndex(expr.expr, tileIndex)) {
        return findReplacementRole(expr.expr, tileIndex, parentRole, operatorOverloads, conversions);
      }
      return parentRole;

    case "binaryOp": {
      if (exprContainsTileIndex(expr.left, tileIndex)) {
        const rightType = getExprOutputType(expr.right, operatorOverloads, conversions);
        return findReplacementRole(
          expr.left,
          tileIndex,
          { kind: "value", constraint: operandConstraint(expr.operator, 0, rightType, conversions) },
          operatorOverloads,
          conversions
        );
      }
      if (exprContainsTileIndex(expr.right, tileIndex)) {
        const leftType = getExprOutputType(expr.left, operatorOverloads, conversions);
        const constraint = operandConstraint(expr.operator, 1, leftType, conversions);
        return findReplacementRole(
          expr.right,
          tileIndex,
          {
            kind: "value",
            constraint:
              constraint?.kind === "operand" && equalityTakesNilOnRight(expr.operator, leftType, operatorOverloads)
                ? { ...constraint, takesNil: true }
                : constraint,
          },
          operatorOverloads,
          conversions
        );
      }
      // Tile is the operator itself
      return { kind: "infixOperator", leftExpr: expr.left, rightExpr: expr.right };
    }

    case "unaryOp": {
      if (exprContainsTileIndex(expr.operand, tileIndex)) {
        return findReplacementRole(
          expr.operand,
          tileIndex,
          { kind: "value", constraint: operandConstraint(expr.operator, 0, undefined, conversions) },
          operatorOverloads,
          conversions
        );
      }
      // Tile is the prefix operator itself
      return { kind: "prefixOperator", operandExpr: expr.operand };
    }

    case "assignment": {
      if (exprContainsTileIndex(expr.target, tileIndex)) {
        return findReplacementRole(
          expr.target,
          tileIndex,
          {
            kind: "value",
            constraint: {
              kind: "assignTarget",
              valueType: getExprOutputType(expr.value, operatorOverloads, conversions),
            },
          },
          operatorOverloads,
          conversions
        );
      }
      if (exprContainsTileIndex(expr.value, tileIndex)) {
        const expectedType =
          expr.target.kind === "fieldAccess" ? expr.target.accessor.fieldTypeId : expr.target.tileDef.varType;
        return findReplacementRole(
          expr.value,
          tileIndex,
          { kind: "value", constraint: { kind: "typed", expectedType, takesNil: true } },
          operatorOverloads,
          conversions
        );
      }
      // The = operator tile -- suggest infix operators
      return { kind: "infixOperator", leftExpr: expr.target, rightExpr: expr.value };
    }

    case "fieldAccess": {
      if (exprContainsTileIndex(expr.object, tileIndex)) {
        // The base keeps an assignment-target requirement from the parent
        // (a writable field on a read-only base is not writable), and a
        // nested chain keeps the outermost accessor's field type -- that is
        // the type the whole chain produces.
        let constraint: ValueConstraint;
        if (parentRole.kind === "value" && parentRole.constraint?.kind === "assignTarget") {
          constraint = { kind: "assignTarget" };
        } else if (parentRole.kind === "value" && parentRole.constraint?.kind === "accessorBase") {
          constraint = parentRole.constraint;
        } else {
          constraint = { kind: "accessorBase", fieldType: expr.accessor.fieldTypeId };
        }
        return findReplacementRole(
          expr.object,
          tileIndex,
          { kind: "value", constraint },
          operatorOverloads,
          conversions
        );
      }
      // The accessor tile itself -- suggest other accessors for the same struct
      return {
        kind: "accessorPosition",
        structTypeId: expr.accessor.structTypeId,
        objectExpr: expr.object,
        standsAlone: parentRole.kind === "expressionPosition",
      };
    }

    case "parameter": {
      if (expr.value !== undefined && exprContainsTileIndex(expr.value, tileIndex)) {
        // A value of the one replaced tile leaves its word directly before the
        // position: the word's call decides what stands there.
        if (expr.span.to === expr.span.from + 2 && parentRole.kind === "actionCallArg") {
          return { kind: "actionCallArg", actionExpr: parentRole.actionExpr };
        }
        // A parenthesized group that is the word's whole value takes the nil
        // literal as its whole content.
        return findReplacementRole(
          expr.value,
          tileIndex,
          {
            kind: "value",
            constraint: {
              kind: "typed",
              expectedType: expr.tileDef.dataType,
              takesNil: expr.value.parenGroup !== undefined,
            },
          },
          operatorOverloads,
          conversions
        );
      }
      // The parameter tile itself -- role is determined by the parent (action call arg)
      return parentRole;
    }

    case "actuator":
    case "sensor": {
      // Check anonymous slots
      for (let i = 0; i < expr.anons.size(); i++) {
        const slot = expr.anons.get(i);
        if (exprContainsTileIndex(slot.expr, tileIndex)) {
          // Use actionCallArg role with excludeSlotId, consistent with how
          // parameter and modifier slots are handled. This ensures that
          // suggestActionCallTiles collects expected types from ALL available
          // anonymous slots (including choice siblings), rather than using
          // only the single slot the parser happened to assign. For example,
          // choice(AnonNumber, AnonString) should offer both Number-typed
          // and String-typed tiles as exact matches when replacing either slot.
          return findReplacementRole(
            slot.expr,
            tileIndex,
            { kind: "actionCallArg", actionExpr: expr, excludeSlotId: slot.slotId },
            operatorOverloads,
            conversions
          );
        }
      }
      // Check parameter slots
      for (let i = 0; i < expr.parameters.size(); i++) {
        const slot = expr.parameters.get(i);
        if (exprContainsTileIndex(slot.expr, tileIndex)) {
          return findReplacementRole(
            slot.expr,
            tileIndex,
            { kind: "actionCallArg", actionExpr: expr, excludeSlotId: slot.slotId },
            operatorOverloads,
            conversions
          );
        }
      }
      // Check modifier slots
      for (let i = 0; i < expr.modifiers.size(); i++) {
        const slot = expr.modifiers.get(i);
        if (exprContainsTileIndex(slot.expr, tileIndex)) {
          return findReplacementRole(
            slot.expr,
            tileIndex,
            { kind: "actionCallArg", actionExpr: expr, excludeSlotId: slot.slotId },
            operatorOverloads,
            conversions
          );
        }
      }
      // If the tile is at the action tile's own position, the user is
      // replacing the actuator/sensor itself. Use the parent role so
      // that when this sensor/actuator is nested inside another action
      // call's slot, suggestions are constrained to that slot's context
      // (e.g., value-producing tiles) rather than offering all tiles.
      if (tileIndex === expr.span.from) {
        return parentRole;
      }
      // The tile is inside the action call span but not in any child AST
      // node. This happens with transparent control flow tokens (like
      // parentheses) consumed during expression parsing for a slot
      // (e.g., [say] [(] -- the open paren is consumed as part of the
      // anonymous value but is not reflected in the resulting expression
      // span). Find the owning slot by positional proximity so the
      // replacement offers call spec tiles rather than actuators.
      return {
        kind: "actionCallArg",
        actionExpr: expr,
        excludeSlotId: findOwningSlotId(expr, tileIndex),
      };
    }
  }
}

/**
 * Finds the slot that "owns" a transparent tile (e.g., a parenthesis) inside
 * an action call. The tile was consumed during expression parsing for a slot
 * but falls outside the resulting expression's AST span.
 *
 * Uses positional proximity: prefers a slot whose span starts just after the
 * tile (open paren consumed before the inner expression), then falls back to
 * a slot whose span ends at or before the tile (close paren consumed after
 * the inner expression).
 *
 * Returns the owning slot's ID, or undefined if none can be determined.
 */
function findOwningSlotId(actionExpr: ActuatorExpr | SensorExpr, tileIndex: number): number | undefined {
  let bestBeforeId: number | undefined;
  let bestBeforeDist: number | undefined;
  let bestAfterId: number | undefined;
  let bestAfterDist: number | undefined;

  const checkSlot = (span: Span, slotId: number) => {
    if (span.from > tileIndex) {
      // Tile is before the slot's expression (open paren scenario)
      const dist = span.from - tileIndex;
      if (bestBeforeDist === undefined || dist < bestBeforeDist) {
        bestBeforeDist = dist;
        bestBeforeId = slotId;
      }
    } else if (tileIndex >= span.to) {
      // Tile is after the slot's expression (close paren scenario)
      const dist = tileIndex - span.to;
      if (bestAfterDist === undefined || dist < bestAfterDist) {
        bestAfterDist = dist;
        bestAfterId = slotId;
      }
    }
  };

  for (let i = 0; i < actionExpr.anons.size(); i++) {
    const anonExpr = actionExpr.anons.get(i).expr;
    if (anonExpr.kind !== "empty" && anonExpr.span !== undefined) {
      checkSlot(anonExpr.span, actionExpr.anons.get(i).slotId);
    }
  }
  for (let i = 0; i < actionExpr.parameters.size(); i++) {
    const paramExpr = actionExpr.parameters.get(i).expr;
    if (paramExpr.kind !== "empty" && paramExpr.span !== undefined) {
      checkSlot(paramExpr.span, actionExpr.parameters.get(i).slotId);
    }
  }
  for (let i = 0; i < actionExpr.modifiers.size(); i++) {
    const modExpr = actionExpr.modifiers.get(i).expr;
    if (modExpr.kind !== "empty" && modExpr.span !== undefined) {
      checkSlot(modExpr.span, actionExpr.modifiers.get(i).slotId);
    }
  }

  // Prefer "before slot" (open paren) over "after slot" (close paren)
  return bestBeforeId ?? bestAfterId;
}

// ---- WHEN Result ----

/**
 * The WHEN-result type a parsed WHEN expression produces: the value the
 * runtime captures at WHEN_END for the DO side to consume. A value-bearing
 * event sensor (e.g. `radio receive buffer`) yields its `outputType` and a
 * boolean or composed condition yields `Boolean`. Returns undefined when the
 * expression's type cannot be determined or is not a value (Unknown/Void).
 */
export function whenExprResultType(
  expr: Expr,
  operatorOverloads?: IOperatorOverloads,
  conversions?: IConversionRegistry
): TypeId | undefined {
  const outputType = getExprOutputType(expr, operatorOverloads, conversions);
  if (outputType === undefined || outputType === CoreTypeIds.Unknown || outputType === CoreTypeIds.Void) {
    return undefined;
  }
  return outputType;
}

/**
 * Derives the type of a rule's WHEN result: the value the rule's WHEN side
 * produces and the runtime captures for the DO side to consume.
 *
 * Reads only the WHEN side, typing its expression with `whenExprResultType`.
 *
 * An empty WHEN produces no result of its own; this walks the `ancestor()` chain
 * to the nearest enclosing rule that produces one. An empty WHEN under an
 * `otherwise` or `then` trigger mode is the exception: the mode's arming read is
 * the rule's WHEN value, so it produces `Boolean` and ends the walk. Returns
 * undefined when no enclosing rule produces a typable WHEN result.
 */
export function getRuleWhenResultType(
  ruleDef: IBrainRuleDef,
  operatorOverloads?: IOperatorOverloads,
  conversions?: IConversionRegistry
): TypeId | undefined {
  let current: IBrainRuleDef | undefined = ruleDef;
  while (current) {
    const whenTiles = current.when().tiles();
    if (whenTiles.size() > 0) {
      const expr = parseTilesForSuggestions(whenTiles);
      return whenExprResultType(expr, operatorOverloads, conversions);
    }
    if (current.trigger() !== RuleTriggerMode.When) {
      return CoreTypeIds.Boolean;
    }
    current = current.ancestor();
  }
  return undefined;
}

/**
 * The WHEN-result type available to a tile placed on `ruleSide` of `ruleDef`.
 *
 * A DO-side tile reads this rule's own WHEN result (with the empty-WHEN ancestor
 * fall-through of `getRuleWhenResultType`). A WHEN-side tile reads the ancestor's
 * WHEN result -- the rule's own result is not captured while its WHEN is still
 * being evaluated -- so a root rule's WHEN side has none. Returns undefined when
 * no rule is supplied or no enclosing rule produces a typable WHEN result.
 */
export function availableWhenResultType(
  ruleDef: IBrainRuleDef | undefined,
  ruleSide: RuleSide,
  operatorOverloads?: IOperatorOverloads,
  conversions?: IConversionRegistry
): TypeId | undefined {
  if (ruleDef === undefined) return undefined;
  if (ruleSide === RuleSide.When) {
    const ancestor = ruleDef.ancestor();
    return ancestor ? getRuleWhenResultType(ancestor, operatorOverloads, conversions) : undefined;
  }
  return getRuleWhenResultType(ruleDef, operatorOverloads, conversions);
}

// ---- Rule hierarchy gates ----

/**
 * The OR'd `capabilities()` of every tile in the rule's WHEN and DO sides and
 * in all its ancestor rules. Supplies `InsertionContext.availableCapabilities`
 * for positions inside the rule: capability-gated tiles (non-empty
 * `requirements()`) are offered only under a providing tile in this set.
 */
export function collectRuleHierarchyCapabilities(ruleDef: IBrainRuleDef): ReadonlyBitSet {
  let result = new BitSet();
  let current: IBrainRuleDef | undefined = ruleDef;
  while (current) {
    result = collectProvidedCapabilities(current.when().tiles(), result);
    result = collectProvidedCapabilities(current.do().tiles(), result);
    current = current.ancestor();
  }
  return result;
}

/**
 * The output identity keys provided by every tile in the rule's WHEN and DO
 * sides and in all its ancestor rules. Supplies
 * `InsertionContext.availableOutputKeys` for positions inside the rule: an
 * output tile is offered only when its `outputKey` is a member.
 */
export function collectRuleHierarchyOutputKeys(ruleDef: IBrainRuleDef): UniqueSet<string> {
  const result = new UniqueSet<string>();
  let current: IBrainRuleDef | undefined = ruleDef;
  while (current) {
    collectProvidedOutputKeys(current.when().tiles(), result);
    collectProvidedOutputKeys(current.do().tiles(), result);
    current = current.ancestor();
  }
  return result;
}

/**
 * Whether `ruleDef` has a rule above it at its own nesting level. Gates tiles
 * declaring `CoreCapabilityBits.RequiresPrecedingSiblingRule`, which the
 * compiler rejects in a rule with nothing above it. Returns false when no rule
 * is supplied, so such a tile is not offered without a rule to read.
 */
function hasPrecedingSiblingRule(ruleDef: IBrainRuleDef | undefined): boolean {
  if (ruleDef === undefined) return false;
  const ancestor = ruleDef.ancestor();
  const siblings = ancestor ? ancestor.children() : ruleDef.page()?.children();
  if (siblings === undefined) return false;
  return siblings.indexOf(ruleDef) > 0;
}

/**
 * The trigger modes the compiler accepts on `ruleDef` at its position, in
 * display order. `otherwise` complements the rule above it and `then` follows
 * it, so the first rule at a nesting level takes `when` alone and every later
 * rule takes all three. Returns `when` alone when no rule is supplied.
 *
 * Offer exactly this set in a rule's trigger-mode picker.
 */
export function availableTriggerModes(ruleDef: IBrainRuleDef | undefined): ReadonlyList<RuleTriggerMode> {
  if (!hasPrecedingSiblingRule(ruleDef)) {
    return List.from([RuleTriggerMode.When]);
  }
  return List.from([RuleTriggerMode.When, RuleTriggerMode.Otherwise, RuleTriggerMode.Then]);
}

// ---- Main API ----

/**
 * Suggests the tiles valid at the insertion point `context` describes, split
 * into exact and conversion-based matches. A matched parenthesis at
 * `replaceTileIndex` is the only offer. Nothing is offered while the side
 * holds a call no placed tile can complete, or, at append, a second top-level
 * expression. A replaced tile inside the parsed expression is judged by its
 * role (see `findReplacementRole`); otherwise the tiles valid after the side's
 * last tile are offered (see `suggestAppendTiles`), every expression tile on
 * an empty or error side.
 *
 * @param context - Describes the insertion point
 * @param catalogs - Tile catalogs to enumerate (e.g., core + game-specific)
 * @returns Grouped suggestions: exact matches and conversion-based matches
 */
export function suggestTiles(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  services: BrainServices
): TileSuggestionResult {
  const { conversions } = services.shared;
  const { operatorOverloads } = services.edit;
  const { types } = services.runtime;
  const result: TileSuggestionResult = {
    exact: List.empty(),
    withConversion: List.empty(),
  };

  // The WHEN-result type available at this insertion point gates tiles that
  // declare `consumesWhenResult()`; a tile requiring an unavailable type is not
  // offered.
  const availableWhenResult = availableWhenResultType(
    context.ruleDef,
    context.ruleSide,
    operatorOverloads,
    conversions
  );

  const expr: Expr = context.expr ?? { nodeId: 0, kind: "empty" };

  // ---- Replacement mode ----
  if (context.replaceTileIndex !== undefined && context.matchedParen !== undefined) {
    if (isPlacementValid(context.matchedParen, context.ruleSide)) {
      result.exact.push({
        tileDef: context.matchedParen,
        compatibility: TileCompatibility.Unchecked,
        conversionCost: 0,
      });
    }
    return result;
  }

  // A call that stays incomplete whatever tile is placed, and a second
  // expression the parser rejects whatever tile is appended, leave nothing to offer.
  if (
    expr.kind !== "empty" &&
    expr.kind !== "errorExpr" &&
    ((context.replaceTileIndex === undefined && context.holdsSecondExpr === true) ||
      holdsStrandedIncompleteCall(
        expr,
        expr.parenGroup === "closed" ? undefined : expr.span.to,
        context.replaceTileIndex
      ))
  ) {
    return result;
  }

  if (context.replaceTileIndex !== undefined && expr.kind !== "empty") {
    // When the tile being replaced falls outside the AST span (e.g., a close
    // paren that the parser consumed transparently), fall through to append
    // mode so the user sees infix operators and close paren suggestions.
    if (exprContainsTileIndex(expr, context.replaceTileIndex)) {
      const role = findReplacementRole(
        expr,
        context.replaceTileIndex,
        { kind: "expressionPosition" },
        operatorOverloads,
        conversions
      );
      suggestForReplacementRole(
        role,
        context,
        catalogs,
        conversions,
        types,
        operatorOverloads,
        availableWhenResult,
        result
      );
      return result;
    }
    // Tile is outside the AST (e.g., a paren) -- fall through to append mode.
  }

  // ---- Append mode ----
  if (expr.kind === "empty" || expr.kind === "errorExpr") {
    suggestExpressionTiles(context, catalogs, conversions, types, availableWhenResult, result);
  } else {
    suggestAppendTiles(expr, { context, catalogs, conversions, types, operatorOverloads, availableWhenResult, result });
  }
  return result;
}

// ---- Append Position ----

/** The context, catalogs, registries and result the append-position suggesters share. */
interface AppendEnv {
  readonly context: InsertionContext;
  readonly catalogs: ReadonlyList<ITileCatalog>;
  readonly conversions: IConversionRegistry;
  readonly types: ITypeRegistry;
  readonly operatorOverloads: IOperatorOverloads;
  readonly availableWhenResult: TypeId | undefined;
  readonly result: TileSuggestionResult;
}

/** The level kinds whose context types an expression standing in them; see `acceptedTypesAt`. */
const kStandingLevelKinds = List.from<SpineLevelKind>([
  "argumentValue",
  "rightOperand",
  "assignedValue",
  "expressionRoot",
  "statementRoot",
]);

/** The level kinds that bound the value an operand belongs to: an argument value, or the side's expression. */
const kValueRegionKinds = List.from<SpineLevelKind>(["argumentValue", "expressionRoot", "statementRoot"]);

/**
 * Whether the open call `call` can be closed: it has every required argument,
 * no parameter word must get a value first (`awaitedWord` is the word lone at
 * the append position, if any; see `hasParametersNeedingValues`), no placed
 * value is unfinished, and no placed value is a struct pending its
 * accessor (see `hasStructValuePendingAccessor`).
 */
function callIsComplete(
  call: ActuatorExpr | SensorExpr,
  awaitedWord: ParameterSlotExpr | undefined,
  env: AppendEnv
): boolean {
  const callDef = call.tileDef.action.callDef;
  return (
    !hasUnfilledRequiredArg(callDef.callSpec, callDef.argSlots, collectFilledSlotIds(call), callDef.callSpec) &&
    !hasParametersNeedingValues(call, awaitedWord) &&
    !hasIncompleteAnonValues(call) &&
    !hasStructValuePendingAccessor(call, env.catalogs, env.types, env.conversions)
  );
}

/** The argument slots of `call` available at the append position (see `collectAvailableArgSlots`). */
function availableSlotsOf(call: ActuatorExpr | SensorExpr): ReadonlyList<BrainActionDeclaredArgSlot> {
  const callDef = call.tileDef.action.callDef;
  const available = List.empty<BrainActionDeclaredArgSlot>();
  collectAvailableArgSlots(
    callDef.callSpec,
    callDef.argSlots,
    collectFilledSlotIds(call),
    available,
    1,
    callDef.callSpec
  );
  return available.asReadonly();
}

/**
 * The value types accepted where an expression ending at the append position
 * stands, when it is the node of the level at index `from` of `spine` or
 * stands inside that node behind prefix operators or opening parentheses: the
 * types of the argument slot holding it, the right-operand type of the infix
 * operator whose right operand it is (see `rightOperandType`), or the type of
 * the assignment target it is the value of. Undefined when nothing restricts
 * it: at the side's expression, or after an operator whose overloads leave
 * the right-operand type open.
 */
function acceptedTypesAt(spine: AppendSpine, from: number, env: AppendEnv): ReadonlyList<TypeId> | undefined {
  const standing = enclosingLevel(spine, from, kStandingLevelKinds);
  if (standing === undefined) return undefined;
  if (standing.kind === "argumentValue" && standing.owner !== undefined) {
    return argumentSlotTypes(standing.owner.call, standing.node, env.catalogs);
  }
  const standingAt = spine.levels.indexOf(standing);
  const parent = standingAt > 0 ? spine.levels.get(standingAt - 1).node : undefined;
  if (standing.kind === "rightOperand" && parent?.kind === "binaryOp") {
    const rhsType = rightOperandType(parent, env.operatorOverloads, env.conversions, false);
    return rhsType !== undefined ? List.from([rhsType]) : undefined;
  }
  if (standing.kind === "assignedValue" && parent?.kind === "assignment") {
    return List.from([
      parent.target.kind === "fieldAccess" ? parent.target.accessor.fieldTypeId : parent.target.tileDef.varType,
    ]);
  }
  return undefined;
}

/**
 * Suggests the tiles that start the operand missing at the append position,
 * where the leaf of `spine` is a hole, an empty open group or an error, typed
 * by the operator expecting it (see `incompleteExprExpectedType`). In an
 * argument value they are an argument's operand starts (see
 * `suggestOperandStart`); elsewhere the value-producing expression tiles (see
 * `suggestExpressionTiles`), statement-level sensors among them under a prefix
 * operator. The nil literal joins where `missingOperandTakesNil` holds, and in
 * an empty group that is an argument's whole value.
 */
function suggestMissingOperand(spine: AppendSpine, env: AppendEnv): void {
  const leaf = spine.leaf;
  if (leaf.kind !== "hole" && leaf.kind !== "emptyGroup" && leaf.kind !== "error") return;
  const { context, catalogs, conversions, types, operatorOverloads, availableWhenResult, result } = env;
  const region = enclosingLevel(spine, spine.levels.indexOf(leaf.level), kValueRegionKinds);
  if (region === undefined) return;
  const expectedType = incompleteExprExpectedType(region.node, operatorOverloads, conversions);
  const takesNil = missingOperandTakesNil(region.node, operatorOverloads, conversions);
  // In an argument value the operand takes the operator's type, or else the argument slot's types.
  if (region.kind === "argumentValue" && region.owner !== undefined) {
    suggestOperandStart(
      expectedType !== undefined
        ? List.from([expectedType])
        : argumentSlotTypes(region.owner.call, region.node, catalogs),
      true,
      takesNil || (leaf.kind === "emptyGroup" && region.node === leaf.level.node),
      context.ruleSide,
      catalogs,
      conversions,
      types,
      availableWhenResult,
      hasPrecedingSiblingRule(context.ruleDef),
      result,
      context.availableCapabilities,
      context.availableOutputKeys
    );
    return;
  }
  // Elsewhere it takes the operator's type, or else `context.expectedType`.
  const underPrefix =
    (leaf.kind === "hole" && leaf.parent?.kind === "unaryOp") ||
    (leaf.kind === "error" && leaf.level.kind === "prefixOperand");
  const ctx: InsertionContext = expectedType !== undefined ? { ...context, expectedType } : context;
  suggestExpressionTiles(ctx, catalogs, conversions, types, availableWhenResult, result, true, underPrefix);
  if (takesNil) suggestNilLiteral(context.ruleSide, catalogs, result);
}

/**
 * Suggests the tiles valid after the last tile of `expr`, the side's first
 * expression, neither empty nor an error, read from its spine (see
 * `buildAppendSpine`): the start of a missing operand (see
 * `suggestMissingOperand`); the value of a parameter word lone at the end;
 * only the accessors of a value or call result that waits for one (see
 * `awaitsAccessor`), with what may stand before them; otherwise the argument
 * words and bare value of the open calls inside the innermost unclosed group
 * up to the first call that is not complete (see `callIsComplete`), the infix
 * operators an enclosing expression takes (see `infixBinding`), the accessors
 * and the close paren. Each tile is kept once.
 */
function suggestAppendTiles(expr: Expr, env: AppendEnv): void {
  const { context, catalogs, conversions, types, operatorOverloads, availableWhenResult, result } = env;
  const spine = buildAppendSpine(expr);
  const leaf = spine.leaf;
  if (leaf.kind !== "callEnd" && leaf.kind !== "value") {
    suggestMissingOperand(spine, env);
    return;
  }
  const hasPrecedingSibling = hasPrecedingSiblingRule(context.ruleDef);
  const operandStart = (expectedTypes: ReadonlyList<TypeId>) =>
    suggestOperandStart(
      expectedTypes,
      true,
      true,
      context.ruleSide,
      catalogs,
      conversions,
      types,
      availableWhenResult,
      hasPrecedingSibling,
      result,
      context.availableCapabilities,
      context.availableOutputKeys
    );

  // The parameter word lone at the end of the innermost call, whose value an operand appended here starts.
  const word = leaf.kind === "callEnd" ? leaf.word : undefined;
  const awaitedWordOf = (call: ActuatorExpr | SensorExpr) =>
    leaf.kind === "callEnd" && leaf.call.call === call ? word : undefined;
  const isComplete = (call: ActuatorExpr | SensorExpr) => callIsComplete(call, awaitedWordOf(call), env);

  // The expression an accessor appended here reads, and the level it stands at.
  let primary: Expr | undefined;
  let primaryAt = -1;
  if (leaf.kind === "value") {
    primary = leaf.expr;
    primaryAt = spine.levels.indexOf(leaf.level);
  } else if (leaf.call.enclosing.kind !== "statementRoot" && isComplete(leaf.call.call)) {
    primary = leaf.call.call;
    primaryAt = spine.levels.indexOf(leaf.call.enclosing);
  }
  const primaryType = primary !== undefined ? getExprOutputType(primary, operatorOverloads, conversions) : undefined;
  const acceptedTypes = primary !== undefined ? acceptedTypesAt(spine, primaryAt, env) : undefined;
  // A value or call result that waits for an accessor where it stands takes its
  // accessors, restricted to the accepted types, and only the tiles that may
  // stand before them: the close paren, and the innermost call's own argument tiles.
  if (awaitsAccessor(primaryType, acceptedTypes, types, conversions)) {
    const offeredBefore = result.exact.size() + result.withConversion.size();
    suggestAccessorTiles(context, catalogs, types, conversions, result, primaryType, acceptedTypes);
    // No accessor reaching an accepted type leaves nothing to offer.
    if (result.exact.size() + result.withConversion.size() > offeredBefore) {
      // An unclosed group holding exactly the waiting expression can close before the accessor.
      const grouped =
        leaf.kind === "value"
          ? leaf.level.kind === "group" && leaf.level.node === leaf.expr
          : leaf.call.enclosing.kind === "group";
      if (grouped) suggestCloseParenIfNeeded(context, catalogs, result);
      if (leaf.kind === "callEnd") {
        suggestArgumentsBeforeAccessor(
          leaf.call,
          word,
          grouped,
          catalogs,
          context.availableCapabilities,
          result,
          operandStart
        );
      }
      dedupeSuggestions(result);
    }
    return;
  }

  // A parameter word lone at the end takes its value; with `optionalValue`, also
  // what follows a complete call, except a bare value.
  if (leaf.kind === "callEnd" && word !== undefined) {
    operandStart(List.from([word.expr.tileDef.dataType]));
    if (!declaresOptionalValue(leaf.call.call, word.slotId)) return;
  }

  // The argument words of each open call inside the innermost unclosed group,
  // innermost first, each by its own spec and fills, up to the first call that
  // is not complete; that call's own words unless a value of it is pending.
  const segment = segmentCalls(spine);
  for (let i = segment.size() - 1; i >= 0; i--) {
    const call = segment.get(i).call;
    const wordsPending =
      hasParametersNeedingValues(call, awaitedWordOf(call)) ||
      hasIncompleteAnonValues(call) ||
      hasStructValuePendingAccessor(call, catalogs, types, conversions);
    if (!wordsPending) suggestCallWords(availableSlotsOf(call), true, catalogs, context.availableCapabilities, result);
    if (!isComplete(call)) break;
  }

  // A bare value, nil included, for the innermost call with an available
  // anonymous slot, typed by its anonymous slots, when every call inside it is complete.
  if (word === undefined) {
    for (let i = segment.size() - 1; i >= 0; i--) {
      const call = segment.get(i).call;
      const bareTypes = anonymousSlotTypes(availableSlotsOf(call), catalogs);
      if (bareTypes.size() > 0) {
        operandStart(bareTypes);
        break;
      }
      if (!isComplete(call)) break;
    }
  }

  // Each infix operator an enclosing expression takes, typed by the expression
  // it binds to, when every call it ends is complete.
  suggestInfixOperators(
    context,
    catalogs,
    conversions,
    result,
    undefined,
    operatorOverloads,
    undefined,
    "all",
    (op) => {
      const binding = infixBinding(spine, op);
      if (binding === undefined) return undefined;
      for (let i = 0; i < binding.closes.size(); i++) {
        if (!isComplete(binding.closes.get(i).call)) return undefined;
      }
      return binding.level.node;
    }
  );

  // The accessors of the value, or of the innermost call's result when that call
  // is complete and an enclosing expression takes it, restricted to the accepted types.
  if (primary !== undefined) {
    suggestAccessorTiles(context, catalogs, types, conversions, result, primaryType, acceptedTypes);
  }

  // The close paren when every call inside the open group is complete, or when
  // `expr` is a closed group with `context.unclosedParenDepth` above 0.
  let segmentComplete = true;
  for (let i = 0; i < segment.size(); i++) {
    if (!isComplete(segment.get(i).call)) segmentComplete = false;
  }
  if (spine.groupBarrier >= 0 ? segmentComplete : expr.parenGroup === "closed") {
    suggestCloseParenIfNeeded(context, catalogs, result);
  }
  dedupeSuggestions(result);
}

/**
 * Suggests the remaining argument tiles of `open`, the innermost open call,
 * whose result waits for an accessor at the append position, when the call
 * can end where an accessor reads its result: it is the whole content
 * of an unclosed group (`grouped`), which can close first, or a word it can
 * end with stays available (a modifier, or the word of a parameter that
 * declares `optionalValue`). The tiles are its words and a value: that of
 * `word`, the call's lone parameter word at the position, or else its bare
 * value (see `suggestOperand`).
 */
function suggestArgumentsBeforeAccessor(
  open: OpenCall,
  word: ParameterSlotExpr | undefined,
  grouped: boolean,
  catalogs: ReadonlyList<ITileCatalog>,
  availableCapabilities: ReadonlyBitSet | undefined,
  result: TileSuggestionResult,
  suggestOperand: (expectedTypes: ReadonlyList<TypeId>) => void
): void {
  const slots = availableSlotsOf(open.call);
  let endingWordAvailable = false;
  for (let i = 0; i < slots.size(); i++) {
    const slot = slots.get(i);
    const isModifier = findTileInCatalogs(slot.argSpec.tileId, catalogs)?.kind === "modifier";
    if (isModifier || slot.argSpec.optionalValue === true) endingWordAvailable = true;
  }
  if (!grouped && !endingWordAvailable) return;
  suggestCallWords(slots, true, catalogs, availableCapabilities, result);
  const bareTypes = anonymousSlotTypes(slots, catalogs);
  if (word !== undefined) suggestOperand(List.from([word.expr.tileDef.dataType]));
  else if (bareTypes.size() > 0) suggestOperand(bareTypes);
}

/** Removes from `result` each suggestion of a tile suggested before it, `exact` first. */
function dedupeSuggestions(result: TileSuggestionResult): void {
  const seen = new UniqueSet<string>();
  for (const list of [result.exact, result.withConversion]) {
    const kept = List.empty<TileSuggestion>();
    for (let i = 0; i < list.size(); i++) {
      const suggestion = list.get(i);
      if (seen.has(suggestion.tileDef.tileId)) continue;
      seen.add(suggestion.tileDef.tileId);
      kept.push(suggestion);
    }
    list.clear();
    for (let i = 0; i < kept.size(); i++) list.push(kept.get(i));
  }
}

// ---- Close Paren ----

/**
 * Suggests the close paren tile when the insertion point is inside unclosed
 * parentheses. Called alongside infix operator suggestions since both
 * indicate the expression at the current position is complete and can be
 * extended (with an operator) or terminated (with a close paren).
 *
 * Does nothing when `context.unclosedParenDepth` is 0 or undefined.
 */
function suggestCloseParenIfNeeded(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  result: TileSuggestionResult
): void {
  if ((context.unclosedParenDepth ?? 0) <= 0) return;
  const closeParenId = mkControlFlowTileId(CoreControlFlowId.CloseParen);
  for (let ci = 0; ci < catalogs.size(); ci++) {
    const tileDef = catalogs.get(ci).get(closeParenId);
    if (tileDef && isPlacementValid(tileDef, context.ruleSide)) {
      result.exact.push({
        tileDef,
        compatibility: TileCompatibility.Unchecked,
        conversionCost: 0,
      });
      return;
    }
  }
}

// ---- Open Paren ----

/**
 * Suggests the open paren tile in value sub-expression positions inside
 * action calls. The open paren starts a grouped expression (e.g.,
 * [duration] [(] [1] [+] [2] [)]). suggestExpressionTiles includes
 * it automatically for top-level positions, but action call value
 * suggestions go through suggestExpressionsForAnonymousSlots which
 * only includes value-producing tiles.
 */
function suggestOpenParen(
  ruleSide: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>,
  result: TileSuggestionResult
): void {
  const openParenId = mkControlFlowTileId(CoreControlFlowId.OpenParen);
  for (let ci = 0; ci < catalogs.size(); ci++) {
    const tileDef = catalogs.get(ci).get(openParenId);
    if (tileDef && isPlacementValid(tileDef, ruleSide)) {
      result.exact.push({
        tileDef,
        compatibility: TileCompatibility.Unchecked,
        conversionCost: 0,
      });
      return;
    }
  }
}

/**
 * Adds the nil literal, the literal tile of the nil type, to `result` as an
 * exact match. Does nothing when no catalog holds it, when it is hidden or
 * deprecated, or when its placement excludes `ruleSide`.
 */
function suggestNilLiteral(
  ruleSide: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>,
  result: TileSuggestionResult
): void {
  const tileDef = findTileInCatalogs(mkLiteralTileId(CoreTypeIds.Nil, "nil"), catalogs);
  if (tileDef === undefined || tileDef.hidden || tileDef.deprecated || !isPlacementValid(tileDef, ruleSide)) return;
  result.exact.push({ tileDef, compatibility: TileCompatibility.Exact, conversionCost: 0 });
}

// ---- Expression Position ----

/**
 * Suggests tiles for a normal expression position (not inside an action call).
 *
 * When `valueOnly` is true, only value-producing tiles are suggested
 * (actuators are excluded because they return Void), and the nil literal is
 * left out. This is used for sub-expression positions like the right operand
 * of a binary op or assignment where a value is required.
 *
 * When `allowNonInlineSensors` is true (only meaningful with `valueOnly`),
 * non-inline sensors are included in suggestions. This is used when the
 * insertion point is the operand of a prefix operator (e.g., [not] _),
 * where non-inline sensors can appear because the parser supports them
 * in expression NUD position.
 *
 * When `prefixOperandType` is set, prefix operators are only included when
 * they have an overload accepting that operand type exactly. Used at the
 * base of a field-access chain, where a prefix operator placed there
 * receives the chain's field value as its operand.
 */
function suggestExpressionTiles(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  availableWhenResult: TypeId | undefined,
  result: TileSuggestionResult,
  valueOnly = false,
  allowNonInlineSensors = false,
  prefixOperandType?: TypeId
): void {
  const seen = new UniqueSet<string>();
  const hasPrecedingSibling = hasPrecedingSiblingRule(context.ruleDef);

  for (let ci = 0; ci < catalogs.size(); ci++) {
    const catalog = catalogs.get(ci);
    const allTiles = catalog.getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);

      // Skip hidden tiles
      if (tileDef.hidden || tileDef.deprecated) continue;

      // Skip modifier, parameter, and accessor tiles (only valid in specific contexts)
      if (tileDef.kind === "modifier" || tileDef.kind === "parameter" || tileDef.kind === "accessor") continue;

      // Skip close paren -- it is never a valid expression start. Close parens
      // are suggested only through suggestCloseParenIfNeeded when unclosed
      // parens exist and the current expression is complete.
      if (tileDef.kind === "controlFlow" && (tileDef as BrainTileControlFlowDef).cfId === CoreControlFlowId.CloseParen)
        continue;

      // Skip infix operators -- they require a left-hand operand and can never
      // start an expression. Prefix operators are allowed (e.g., [not] [x]).
      if (tileDef.kind === "operator") {
        const opDef = tileDef as BrainTileOperatorDef;
        if (opDef.op.parse.fixity === "infix") continue;

        // When there's a type constraint, filter prefix operators by result type.
        // Only include prefix operators that have at least one overload whose
        // result type exactly matches the expected type. Like infix operators,
        // conversion-based matching is not used -- suggesting [negate] when
        // expecting String would be confusing.
        if (opDef.op.parse.fixity === "prefix" && hasTypeConstraint(context.expectedType)) {
          const allOverloads = opDef.op.overloads();
          let anyMatch = false;
          for (let oi = 0; oi < allOverloads.size(); oi++) {
            if (allOverloads.get(oi).resultType === context.expectedType) {
              anyMatch = true;
              break;
            }
          }
          if (!anyMatch) continue;
        }

        // At the base of a field-access chain, a prefix operator receives the
        // chain's field value as its operand; only operators with an overload
        // accepting that type exactly are included.
        if (
          opDef.op.parse.fixity === "prefix" &&
          prefixOperandType !== undefined &&
          !operatorHasFirstOperandOverload(opDef, prefixOperandType)
        ) {
          continue;
        }
      }

      // In value-only mode (sub-expression position), skip non-inline sensors
      // unless explicitly allowed. Non-inline sensors are normally parsed via
      // parseActionCall at the top level, but they can also appear as operands
      // of prefix operators (e.g., [not] [see]). The allowNonInlineSensors flag
      // enables them in those positions.
      // Inside unclosed parentheses, non-inline sensors are always excluded
      // regardless of other flags -- only inline sensors are valid in grouped
      // expressions (parens are parsed via Pratt NUD, not parseActionCall).
      const insideParens = (context.unclosedParenDepth ?? 0) > 0;
      if (((valueOnly && !allowNonInlineSensors) || insideParens) && tileDef.kind === "sensor") {
        if (!isInlineTileDef(tileDef)) continue;
      }

      // In value-only mode, skip actuators (they return Void, not a value).
      // Inside unclosed parentheses, actuators are also excluded -- only
      // value-producing expressions are valid inside grouped expressions.
      if ((valueOnly || insideParens) && tileDef.kind === "actuator") continue;

      if (valueOnly && isNilLiteral(tileDef)) continue;

      // Check placement compatibility with rule side
      if (!isPlacementValid(tileDef, context.ruleSide)) continue;

      // Check capability requirements
      if (!areRequirementsMet(tileDef, context.availableCapabilities, context.availableOutputKeys)) continue;

      // A WHEN-result consumer is valid only where its required WHEN result is available.
      if (!whenResultConsumerEligible(tileDef, availableWhenResult, conversions)) continue;

      // A tile reading the rule above it is valid only where there is one.
      if (!precedingSiblingConsumerEligible(tileDef, hasPrecedingSibling)) continue;

      // Deduplicate across catalogs
      if (seen.has(tileDef.tileId)) continue;
      seen.add(tileDef.tileId);

      // Determine type compatibility
      const outputType = getTileOutputType(tileDef);
      const typeResult = classifyTypeCompatibility(outputType, context.expectedType, conversions, catalogs);

      // Not compatible at all -- skip
      if (!typeResult) continue;

      const suggestion: TileSuggestion = {
        tileDef,
        compatibility: typeResult.compatibility,
        conversionCost: typeResult.cost,
      };

      if (typeResult.compatibility === TileCompatibility.Conversion) {
        result.withConversion.push(suggestion);
      } else {
        result.exact.push(suggestion);
      }
    }
  }
}

// ---- Infix Operator Position ----

/**
 * Suggests the placement-valid infix operator tiles that can extend a complete
 * value, each in `exact` as `Unchecked`. `operators` narrows the candidates:
 * `arithmetic` keeps those that extend a sensor's argument value (see
 * `isArithmeticOperator`), `resultTaking` the others. A candidate's left
 * operand is `bindingFor(candidate)` when `bindingFor` is given (undefined
 * drops the candidate), else `leftExpr` of type `leftOperandType`. With
 * `operatorOverloads` and a left type, a candidate needs an overload taking
 * that type as its first operand (see `operatorHasFirstOperandOverload`). The
 * assignment operator is offered only after an l-value, whatever its type.
 */
function suggestInfixOperators(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  result: TileSuggestionResult,
  leftOperandType?: TypeId,
  operatorOverloads?: IOperatorOverloads,
  leftExpr?: Expr,
  operators: "all" | "arithmetic" | "resultTaking" = "all",
  bindingFor?: (operator: BrainTileOperatorDef) => Expr | undefined
): void {
  const seen = new UniqueSet<string>();

  for (let ci = 0; ci < catalogs.size(); ci++) {
    const catalog = catalogs.get(ci);
    const allTiles = catalog.getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);

      if (tileDef.hidden || tileDef.deprecated) continue;
      if (tileDef.kind !== "operator") continue;

      const opDef = tileDef as BrainTileOperatorDef;
      if (opDef.op.parse.fixity !== "infix") continue;
      if (operators !== "all" && isArithmeticOperator(opDef.op.id) !== (operators === "arithmetic")) continue;

      const left = bindingFor !== undefined ? bindingFor(opDef) : leftExpr;
      if (bindingFor !== undefined && left === undefined) continue;
      const leftType =
        bindingFor !== undefined && left !== undefined && operatorOverloads !== undefined
          ? getExprOutputType(left, operatorOverloads, conversions)
          : leftOperandType;

      // Assignment is gated by the l-value check alone; it never consults
      // operator overloads (the compiler lowers assignment to store
      // instructions for any type).
      if (
        opDef.op.id === CoreOpId.Assign &&
        !(left !== undefined && (left.kind === "variable" || left.kind === "fieldAccess") && isLValue(left))
      ) {
        continue;
      }

      if (!isPlacementValid(tileDef, context.ruleSide)) continue;

      // Check capability requirements
      if (!areRequirementsMet(tileDef, context.availableCapabilities, context.availableOutputKeys)) continue;

      if (seen.has(tileDef.tileId)) continue;
      seen.add(tileDef.tileId);

      if (leftType !== undefined && operatorOverloads !== undefined && opDef.op.id !== CoreOpId.Assign) {
        // Check the overall expression type first (covers same/lower precedence operators).
        // For higher-precedence operators that would rebind with the right operand of a
        // binaryOp, also check the effective LHS type at the rebinding point; a
        // `bindingFor` operand is already the one the operator binds to.
        let matched = operatorHasFirstOperandOverload(opDef, leftType);
        if (!matched && bindingFor === undefined && left !== undefined && left.kind === "binaryOp") {
          const reboundLhsType = effectiveLhsType(left, opDef.op.parse.precedence, operatorOverloads, conversions);
          if (reboundLhsType !== undefined && reboundLhsType !== leftType) {
            matched = operatorHasFirstOperandOverload(opDef, reboundLhsType);
          }
        }
        if (!matched) continue;
      }

      result.exact.push({
        tileDef,
        compatibility: TileCompatibility.Unchecked,
        conversionCost: 0,
      });
    }
  }
}

// ---- Accessor Tile Position ----

/**
 * Suggests accessor tiles that can follow a complete value expression
 * producing a struct type. Only includes accessor tiles whose `structTypeId`
 * matches the output type of the left expression.
 *
 * Accessor tiles bind at maximum precedence (like postfix operators),
 * selecting a named field from the struct value. For example, if the
 * expression [$my_position] produces a struct with field "x" of type
 * Number, this function suggests the accessor tile for "x".
 */
function suggestAccessorTiles(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  types: ITypeRegistry,
  serviceConversions: IConversionRegistry,
  result: TileSuggestionResult,
  leftExprType: TypeId | undefined,
  acceptedFieldTypes?: ReadonlyList<TypeId>
): void {
  if (leftExprType === undefined) return;

  const typeDef = types.get(leftExprType);
  if (!typeDef || typeDef.coreType !== NativeType.Struct) return;

  const conversions = acceptedFieldTypes ? serviceConversions : undefined;
  const seen = new UniqueSet<string>();

  for (let ci = 0; ci < catalogs.size(); ci++) {
    const catalog = catalogs.get(ci);
    const allTiles = catalog.getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);

      if (tileDef.hidden || tileDef.deprecated) continue;
      if (tileDef.kind !== "accessor") continue;

      const accessorDef = tileDef as BrainTileAccessorDef;
      if (accessorDef.structTypeId !== leftExprType) continue;

      // When acceptedFieldTypes is provided, only suggest accessors whose
      // output type is compatible with at least one accepted type. This
      // prevents suggesting accessors inside action calls when the resulting
      // type would not be accepted by any remaining slot. An empty list
      // means no value types are needed, so all accessors are filtered out.
      if (acceptedFieldTypes !== undefined && conversions) {
        let fieldAccepted = false;
        for (let ai = 0; ai < acceptedFieldTypes.size(); ai++) {
          const compat = classifyTypeCompatibility(
            accessorDef.fieldTypeId,
            acceptedFieldTypes.get(ai),
            conversions,
            catalogs
          );
          if (compat) {
            fieldAccepted = true;
            break;
          }
        }
        if (!fieldAccepted) continue;
      }

      if (!isPlacementValid(tileDef, context.ruleSide)) continue;

      // Check capability requirements
      if (!areRequirementsMet(tileDef, context.availableCapabilities, context.availableOutputKeys)) continue;

      if (seen.has(tileDef.tileId)) continue;
      seen.add(tileDef.tileId);

      result.exact.push({
        tileDef,
        compatibility: TileCompatibility.Exact,
        conversionCost: 0,
      });
    }
  }
}

// ---- Prefix Operator Position ----

/**
 * Suggests prefix operator tiles in a value position, where they can start
 * a sub-expression (e.g., [negative] [1]). Only includes operators with
 * `fixity === "prefix"` that pass placement checks and have at least one
 * overload whose result type exactly matches one of the expected types.
 *
 * Like infix operators, conversion-based matching is not used -- suggesting
 * `not` when the context expects String (via Boolean->String conversion)
 * would be confusing.
 */
function suggestPrefixOperatorsForValue(
  ruleSide: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>,
  expectedTypes: ReadonlyList<TypeId>,
  result: TileSuggestionResult,
  availableCapabilities?: ReadonlyBitSet
): void {
  const seen = new UniqueSet<string>();

  for (let ci = 0; ci < catalogs.size(); ci++) {
    const catalog = catalogs.get(ci);
    const allTiles = catalog.getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);

      if (tileDef.hidden || tileDef.deprecated) continue;
      if (tileDef.kind !== "operator") continue;

      const opDef = tileDef as BrainTileOperatorDef;
      if (opDef.op.parse.fixity !== "prefix") continue;

      if (!isPlacementValid(tileDef, ruleSide)) continue;

      // Operator tiles only (filtered above); no output-identity gate applies.
      if (!areRequirementsMet(tileDef, availableCapabilities, undefined)) continue;

      if (seen.has(tileDef.tileId)) continue;

      // Check if any overload's result type exactly matches any expected type
      const allOverloads = opDef.op.overloads();
      let matched = false;

      for (let oi = 0; oi < allOverloads.size() && !matched; oi++) {
        const overload = allOverloads.get(oi);
        for (let ei = 0; ei < expectedTypes.size(); ei++) {
          if (overload.resultType === expectedTypes.get(ei)) {
            matched = true;
            break;
          }
        }
      }

      if (!matched) continue;

      seen.add(tileDef.tileId);

      result.exact.push({
        tileDef,
        compatibility: TileCompatibility.Unchecked,
        conversionCost: 0,
      });
    }
  }
}

/**
 * Suggests prefix operator tiles for replacement in a unary expression.
 * Only includes operators with `fixity === "prefix"` that pass placement
 * checks. When `operandType` is provided, only operators with an overload
 * accepting that operand type exactly are included -- conversion-based
 * matching is not used for operators.
 */
function suggestPrefixOperators(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  result: TileSuggestionResult,
  operandType?: TypeId
): void {
  const seen = new UniqueSet<string>();

  for (let ci = 0; ci < catalogs.size(); ci++) {
    const catalog = catalogs.get(ci);
    const allTiles = catalog.getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);

      if (tileDef.hidden || tileDef.deprecated) continue;
      if (tileDef.kind !== "operator") continue;

      const opDef = tileDef as BrainTileOperatorDef;
      if (opDef.op.parse.fixity !== "prefix") continue;

      if (operandType !== undefined && !operatorHasFirstOperandOverload(opDef, operandType)) continue;

      if (!isPlacementValid(tileDef, context.ruleSide)) continue;

      // Check capability requirements
      if (!areRequirementsMet(tileDef, context.availableCapabilities, context.availableOutputKeys)) continue;

      if (seen.has(tileDef.tileId)) continue;
      seen.add(tileDef.tileId);

      result.exact.push({
        tileDef,
        compatibility: TileCompatibility.Unchecked,
        conversionCost: 0,
      });
    }
  }
}

// ---- Assignment Target Position ----

/**
 * Suggests tiles for a position an assignment writes to: the target itself,
 * or the base of a field-access target. Only l-value tiles are offered (see
 * `isLValueTile`). When `valueType` is known a tile matches it exactly,
 * through a registered conversion from the value's type to the tile's type
 * (assignment converts the value into the target's type), through a field of
 * the tile's struct type with exactly that type (the target is refined with
 * an accessor), or through a field of the value's struct type with exactly
 * the tile's type (the assigned value is refined instead). An undefined
 * `valueType` offers all l-value tiles unchecked.
 */
function suggestAssignmentTargetTiles(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  availableWhenResult: TypeId | undefined,
  valueType: TypeId | undefined,
  result: TileSuggestionResult
): void {
  const seen = new UniqueSet<string>();
  const hasPrecedingSibling = hasPrecedingSiblingRule(context.ruleDef);

  for (let ci = 0; ci < catalogs.size(); ci++) {
    const catalog = catalogs.get(ci);
    const allTiles = catalog.getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);

      if (tileDef.hidden || tileDef.deprecated) continue;
      if (!isLValueTile(tileDef)) continue;

      if (!isPlacementValid(tileDef, context.ruleSide)) continue;

      // Check capability requirements
      if (!areRequirementsMet(tileDef, context.availableCapabilities, context.availableOutputKeys)) continue;

      // A WHEN-result consumer is valid only where its required WHEN result is available.
      if (!whenResultConsumerEligible(tileDef, availableWhenResult, conversions)) continue;

      // A tile reading the rule above it is valid only where there is one.
      if (!precedingSiblingConsumerEligible(tileDef, hasPrecedingSibling)) continue;

      if (seen.has(tileDef.tileId)) continue;
      seen.add(tileDef.tileId);

      const outputType = getTileOutputType(tileDef);
      let typeResult = classifyExactOrFieldCompatibility(outputType, valueType, catalogs);
      if (typeResult === undefined && outputType !== undefined && hasTypeConstraint(valueType)) {
        // The assigned value converts into the target tile's type.
        const path = conversions.findBestPath(valueType!, outputType, MAX_COERCION_PATH_LENGTH);
        if (path !== undefined && path.size() > 0) {
          let cost = 0;
          for (let i = 0; i < path.size(); i++) {
            cost += path.get(i).cost;
          }
          typeResult = { compatibility: TileCompatibility.Conversion, cost };
        } else if (accessorReadsFieldType(valueType!, outputType, catalogs)) {
          typeResult = { compatibility: TileCompatibility.Conversion, cost: 1 };
        }
      }
      if (!typeResult) continue;

      const suggestion: TileSuggestion = {
        tileDef,
        compatibility: typeResult.compatibility,
        conversionCost: typeResult.cost,
      };

      if (typeResult.compatibility === TileCompatibility.Conversion) {
        result.withConversion.push(suggestion);
      } else {
        result.exact.push(suggestion);
      }
    }
  }
}

// ---- Value-Absorbing Sensors ----

/**
 * True when `argSlots` hold an anonymous slot whose parameter type takes one
 * of `valueTypes`: the same type, a type that converts to it, a struct an
 * accessor tile in `catalogs` reads a field reaching it from, or an unknown
 * type.
 */
function anonymousSlotAccepts(
  argSlots: ReadonlyList<BrainActionArgSlot>,
  valueTypes: ReadonlyList<TypeId>,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry
): boolean {
  for (let i = 0; i < argSlots.size(); i++) {
    const slot = argSlots.get(i);
    if (!isDeclaredArgSlot(slot) || !slot.argSpec.anonymous) continue;
    const argTileDef = findTileInCatalogs(slot.argSpec.tileId, catalogs);
    if (!argTileDef || argTileDef.kind !== "parameter") continue;
    const slotType = (argTileDef as BrainTileParameterDef).dataType;
    for (let vi = 0; vi < valueTypes.size(); vi++) {
      if (classifyTypeCompatibility(valueTypes.get(vi), slotType, conversions, catalogs) !== undefined) return true;
    }
  }
  return false;
}

/**
 * Suggests sensors, inline and statement-level, that can take the replaced
 * tile's place by hosting the value standing after it: those tiles re-parse as
 * the value of one of the sensor's anonymous slots. Only sensors with an
 * anonymous slot that accepts one of `absorbedTypes`, exactly or via
 * conversion, are offered.
 */
function suggestValueAbsorbingSensors(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  availableWhenResult: TypeId | undefined,
  absorbedTypes: ReadonlyList<TypeId>,
  result: TileSuggestionResult
): void {
  const seen = new UniqueSet<string>();
  const hasPrecedingSibling = hasPrecedingSiblingRule(context.ruleDef);

  for (let ci = 0; ci < catalogs.size(); ci++) {
    const catalog = catalogs.get(ci);
    const allTiles = catalog.getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);

      if (tileDef.hidden || tileDef.deprecated) continue;
      if (tileDef.kind !== "sensor") continue;

      if (!isPlacementValid(tileDef, context.ruleSide)) continue;

      // Check capability requirements
      if (!areRequirementsMet(tileDef, context.availableCapabilities, context.availableOutputKeys)) continue;

      // A WHEN-result consumer is valid only where its required WHEN result is available.
      if (!whenResultConsumerEligible(tileDef, availableWhenResult, conversions)) continue;

      // A tile reading the rule above it is valid only where there is one.
      if (!precedingSiblingConsumerEligible(tileDef, hasPrecedingSibling)) continue;

      if (seen.has(tileDef.tileId)) continue;

      const argSlots = (tileDef as BrainTileSensorDef).action.callDef.argSlots;
      if (!anonymousSlotAccepts(argSlots, absorbedTypes, catalogs, conversions)) continue;

      seen.add(tileDef.tileId);
      result.exact.push({
        tileDef,
        compatibility: TileCompatibility.Unchecked,
        conversionCost: 0,
      });
    }
  }
}

// ---- Replacement Dispatch ----

/**
 * Whether the tile being replaced is the first tile of the side's parsed
 * expression. The head position is parsed by the top-level dispatcher,
 * where a non-inline sensor starts an action call that no operator can
 * continue.
 */
function replacementIsAtExpressionHead(context: InsertionContext): boolean {
  const expr = context.expr;
  if (expr === undefined || expr.kind === "empty" || context.replaceTileIndex === undefined) return false;
  return expr.span !== undefined && expr.span.from === context.replaceTileIndex;
}

/**
 * Routes a replacement role to the appropriate suggestion function.
 */
function suggestForReplacementRole(
  role: ReplacementRole,
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  operatorOverloads: IOperatorOverloads,
  availableWhenResult: TypeId | undefined,
  result: TileSuggestionResult
): void {
  switch (role.kind) {
    case "expressionPosition":
      suggestExpressionTiles(
        { ...context, unclosedParenDepth: undefined },
        catalogs,
        conversions,
        types,
        availableWhenResult,
        result
      );
      break;

    case "value": {
      const constraint = role.constraint;
      if (constraint?.kind === "assignTarget") {
        suggestAssignmentTargetTiles(
          context,
          catalogs,
          conversions,
          types,
          availableWhenResult,
          constraint.valueType,
          result
        );
        suggestOpenParen(context.ruleSide, catalogs, result);
        break;
      }
      if (constraint?.kind === "operand") {
        // An operand position parsed inside a Pratt expression accepts a
        // non-inline sensor as a primary. The head of the side's expression
        // does not: a sensor placed there starts an action call that no
        // operator can continue, so only a sensor that can host the
        // displaced value in an anonymous slot is offered, and only where the
        // whole side reads as that one argument value.
        const atExpressionHead = replacementIsAtExpressionHead(context);
        suggestExpressionsForAnonymousSlots(
          constraint.types,
          context.ruleSide,
          catalogs,
          conversions,
          types,
          availableWhenResult,
          hasPrecedingSiblingRule(context.ruleDef),
          result,
          context.availableCapabilities,
          context.availableOutputKeys,
          !atExpressionHead
        );
        if (atExpressionHead && context.expr !== undefined && isArithmeticValueExpr(context.expr)) {
          suggestValueAbsorbingSensors(
            context,
            catalogs,
            conversions,
            types,
            availableWhenResult,
            constraint.types,
            result
          );
        }
        suggestPrefixOperatorsForValue(
          context.ruleSide,
          catalogs,
          constraint.types,
          result,
          context.availableCapabilities
        );
        if (constraint.takesNil === true) {
          suggestNilLiteral(context.ruleSide, catalogs, result);
        }
        suggestOpenParen(context.ruleSide, catalogs, result);
        break;
      }
      if (constraint?.kind === "accessorBase") {
        suggestExpressionTiles(
          context,
          catalogs,
          conversions,
          types,
          availableWhenResult,
          result,
          true,
          false,
          constraint.fieldType
        );
        break;
      }
      const ctx: InsertionContext = {
        ...context,
        expectedType: constraint?.kind === "typed" ? constraint.expectedType : context.expectedType,
      };
      suggestExpressionTiles(ctx, catalogs, conversions, types, availableWhenResult, result, true);
      if (constraint?.kind === "typed" && constraint.takesNil === true) {
        suggestNilLiteral(context.ruleSide, catalogs, result);
      }
      break;
    }

    case "infixOperator": {
      const rightAbsent =
        role.rightExpr === undefined || role.rightExpr.kind === "empty" || role.rightExpr.kind === "errorExpr";
      if (
        suggestForWordBeforeReplacedTile(
          role.leftExpr,
          rightAbsent ? undefined : role.rightExpr,
          true,
          context,
          catalogs,
          conversions,
          types,
          operatorOverloads,
          availableWhenResult,
          result
        )
      ) {
        break;
      }
      const leftType =
        role.leftExpr && operatorOverloads
          ? getExprOutputType(role.leftExpr, operatorOverloads, conversions)
          : undefined;
      // An operator joining operands of a sensor's argument value is arithmetic.
      const inSensorValue =
        context.expr !== undefined &&
        context.replaceTileIndex !== undefined &&
        operatorStandsInSensorValue(context.expr, context.replaceTileIndex, false);
      suggestInfixOperators(
        context,
        catalogs,
        conversions,
        result,
        leftType,
        operatorOverloads,
        role.leftExpr,
        inSensorValue ? "arithmetic" : "all"
      );
      // A close paren can only stand at an operator replacement when the
      // operator has no parsed right operand: an operand left behind after
      // the paren cannot re-parse.
      if (rightAbsent) {
        suggestCloseParenIfNeeded(context, catalogs, result);
      }
      if (role.leftExpr) {
        // Replacing the operator with an accessor of the left value's struct type is valid (e.g.,
        // [pos] [=] -> [pos] [x]). Unrestricted accepted types offer all of the
        // struct's accessors, as for a standalone value; suggestAccessorTiles
        // no-ops when the left type is not a struct.
        suggestAccessorTiles(
          context,
          catalogs,
          types,
          conversions,
          result,
          getExprOutputType(role.leftExpr, operatorOverloads, conversions) ?? getExprOutputType(role.leftExpr)
        );
      }
      break;
    }

    case "prefixOperator": {
      const operandType = role.operandExpr
        ? getExprOutputType(role.operandExpr, operatorOverloads, conversions)
        : undefined;
      suggestPrefixOperators(context, catalogs, result, operandType);
      // A sensor can replace the prefix operator when one of its anonymous
      // slots accepts the operand value: the operand re-parses as the
      // sensor's argument. At the head of the side the sensor starts the
      // side's action call, so the whole side must read as that one argument
      // value.
      if (
        operandType !== undefined &&
        (!replacementIsAtExpressionHead(context) || (context.expr !== undefined && isArithmeticValueExpr(context.expr)))
      ) {
        suggestValueAbsorbingSensors(
          context,
          catalogs,
          conversions,
          types,
          availableWhenResult,
          List.from([operandType]),
          result
        );
      }
      suggestOpenParen(context.ruleSide, catalogs, result);
      break;
    }

    case "actionCallArg": {
      suggestActionCallTiles(
        role.actionExpr,
        context.replaceTileIndex ?? role.actionExpr.span.to,
        context.ruleSide,
        catalogs,
        conversions,
        types,
        operatorOverloads,
        availableWhenResult,
        hasPrecedingSiblingRule(context.ruleDef),
        result,
        role.excludeSlotId,
        context.availableCapabilities,
        context.availableOutputKeys,
        context.unclosedParenDepth
      );
      // When the replaced tile directly follows a complete slot value, an
      // infix operator can extend that value (the displaced tiles re-parse
      // as its right operand). After a sensor's argument value only an
      // arithmetic operator extends it; every other operator takes the
      // call's result where something can take it.
      const leftValue =
        context.replaceTileIndex !== undefined
          ? slotValueEndingAt(role.actionExpr, context.replaceTileIndex)
          : undefined;
      if (leftValue !== undefined) {
        const leftType = getExprOutputType(leftValue, operatorOverloads, conversions);
        suggestInfixOperators(
          context,
          catalogs,
          conversions,
          result,
          leftType,
          operatorOverloads,
          leftValue,
          role.actionExpr.kind === "sensor" ? "arithmetic" : "all"
        );
        const resultTaker =
          role.actionExpr.kind === "sensor" && context.expr !== undefined
            ? resultTakerAfterSensorValue(
                context.expr,
                role.actionExpr,
                collectFilledSlotIds(role.actionExpr, role.excludeSlotId)
              )
            : undefined;
        if (resultTaker !== undefined) {
          suggestInfixOperators(
            context,
            catalogs,
            conversions,
            result,
            getExprOutputType(resultTaker, operatorOverloads, conversions),
            operatorOverloads,
            resultTaker,
            "resultTaking"
          );
        }
      }
      break;
    }

    case "accessorPosition":
      if (
        suggestForWordBeforeReplacedTile(
          role.objectExpr,
          undefined,
          role.standsAlone,
          context,
          catalogs,
          conversions,
          types,
          operatorOverloads,
          availableWhenResult,
          result
        )
      ) {
        break;
      }
      suggestAccessorTiles(context, catalogs, types, conversions, result, role.structTypeId);
      break;
  }
}

/**
 * Suggests what a lone parameter word takes at a replaced tile that directly
 * follows it, when the word's call is the last operand of `operand`.
 * - `callResultFits` false: nothing.
 * - No `displacedValue`, or one an available anonymous slot of the call
 *   accepts: value tiles fitting the word's type, prefix operators yielding
 *   it and the open paren, plus the call's argument words when the word
 *   declares `optionalValue`.
 * - A `displacedValue` no such slot accepts: the same without the value tiles
 *   and the modifiers.
 * Returns true when such a word stands there and does not declare
 * `optionalValue`, false otherwise.
 */
function suggestForWordBeforeReplacedTile(
  operand: Expr | undefined,
  displacedValue: Expr | undefined,
  callResultFits: boolean,
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  operatorOverloads: IOperatorOverloads,
  availableWhenResult: TypeId | undefined,
  result: TileSuggestionResult
): boolean {
  const call = operand !== undefined ? trailingPrimaryExpr(operand) : undefined;
  if (call === undefined || call.kind !== "sensor" || context.replaceTileIndex === undefined) return false;
  const awaitedWord = wordAwaitingValueAt(call, context.replaceTileIndex);
  if (awaitedWord === undefined) return false;
  if (callResultFits) {
    suggestActionCallTiles(
      call,
      context.replaceTileIndex,
      context.ruleSide,
      catalogs,
      conversions,
      types,
      operatorOverloads,
      availableWhenResult,
      hasPrecedingSiblingRule(context.ruleDef),
      result,
      undefined,
      context.availableCapabilities,
      context.availableOutputKeys,
      context.unclosedParenDepth,
      displacedValue
    );
  }
  return !declaresOptionalValue(call, awaitedWord.slotId);
}

// ---- Action Call Position ----

/**
 * Suggests the tiles for the position at `insertionTileIndex`, the replaced
 * tile's index, inside the argument list of `actionExpr`: its available
 * argument words (see `collectAvailableArgSlots`) unless a value of it is
 * pending, and the starts of a value typed by its open anonymous slots and its
 * unfinished values. Directly after a word awaiting its value there (see
 * `wordAwaitingValueAt`), the value takes that word's type alone, and the
 * words join it only when the word declares `optionalValue`. `displacedValue`
 * is the expression a replaced tile outside the call leaves standing after the
 * position; `hasPrecedingSibling` states whether the edited rule has a rule
 * above it at its own nesting level, which tiles reading that rule need.
 */
function suggestActionCallTiles(
  actionExpr: ActuatorExpr | SensorExpr,
  insertionTileIndex: number,
  ruleSide: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  operatorOverloads: IOperatorOverloads,
  availableWhenResult: TypeId | undefined,
  hasPrecedingSibling: boolean,
  result: TileSuggestionResult,
  excludeSlotId?: number,
  availableCapabilities?: ReadonlyBitSet,
  availableOutputKeys?: UniqueSet<string>,
  unclosedParenDepth?: number,
  displacedValue?: Expr
): void {
  const callDef = actionExpr.tileDef.action.callDef;
  const filledSlotIds = collectFilledSlotIds(actionExpr, excludeSlotId);

  // Walk the call spec tree to find available arg slots
  const availableSlots = List.empty<BrainActionDeclaredArgSlot>();
  collectAvailableArgSlots(callDef.callSpec, callDef.argSlots, filledSlotIds, availableSlots, 1, callDef.callSpec);

  // The parameter word whose value a tile placed here starts, and the slot
  // whose placed value the pending checks ignore: `excludeSlotId` when given,
  // otherwise the awaited word's slot, lone or not; undefined with neither.
  const awaitedWord = wordAwaitingValueAt(actionExpr, insertionTileIndex);
  const replacedValueSlotId = excludeSlotId ?? awaitedWord?.slotId;

  // The value left standing after a tile placed directly after the awaited
  // word: that of the parameter word the tile replaces, or `displacedValue`.
  // Unless an available anonymous slot takes it, the placed tile must: only a
  // prefix operator, an open paren or a parameter word fits.
  const followingValue =
    awaitedWord !== undefined ? (displacedValue ?? valueOfWordAt(actionExpr, insertionTileIndex)) : undefined;
  const followingValueNeedsTaker =
    followingValue !== undefined &&
    !anonymousSlotAccepts(
      availableSlots,
      List.from([getExprOutputType(followingValue, operatorOverloads, conversions) ?? CoreTypeIds.Unknown]),
      catalogs,
      conversions
    );

  // Check whether a value is pending (parameter needing a value or incomplete anon).
  // When a value is pending, only value expressions should be suggested -- named
  // parameter/modifier tiles are suppressed because the user must complete the
  // current parameter or anonymous value expression first.
  // An unclosed paren inside one of the call's own arguments also suppresses
  // named tiles -- that grouped sub-expression must be closed before further
  // call spec args.
  const valuePending =
    ((unclosedParenDepth ?? 0) > 0 && hasUnclosedParenGroupInArgs(actionExpr, replacedValueSlotId)) ||
    hasParametersNeedingValues(actionExpr, awaitedWord, replacedValueSlotId) ||
    hasIncompleteAnonValues(actionExpr, replacedValueSlotId) ||
    hasStructValuePendingAccessor(actionExpr, catalogs, types, conversions, replacedValueSlotId);

  if (!valuePending)
    suggestCallWords(availableSlots, !followingValueNeedsTaker, catalogs, availableCapabilities, result);

  // Expected types of the value a tile placed here starts: the available
  // anonymous slots' types, and those collected below.
  const valueExpectedTypes = anonymousSlotTypes(availableSlots, catalogs);
  // Whether an available anonymous slot takes a bare value.
  const bareSlotOpen = valueExpectedTypes.size() > 0;
  // Whether an unfinished placed value misses the right operand of an
  // equal-to or not-equal-to operation whose overload takes nil.
  let operandTakesNil = false;
  // Whether a placed value is an open parenthesized group with nothing in it.
  let emptyGroupOpen = false;

  // Also collect expected types from filled parameters whose placed value is unfinished
  for (let i = 0; i < actionExpr.parameters.size(); i++) {
    if (actionExpr.parameters.get(i).slotId === replacedValueSlotId) continue;
    const slotExpr = actionExpr.parameters.get(i).expr;
    if (hasUnfinishedValue(slotExpr)) {
      valueExpectedTypes.push(slotExpr.tileDef.dataType);
      if (slotExpr.value !== undefined && isEmptyOpenGroup(slotExpr.value)) {
        emptyGroupOpen = true;
      } else if (
        slotExpr.value !== undefined &&
        missingOperandTakesNil(slotExpr.value, operatorOverloads, conversions)
      ) {
        operandTakesNil = true;
      }
    }
  }

  // Also collect expected types from filled anonymous slots with incomplete values
  // (e.g., [say] ["hi"] [+] -- the binaryOp needs a right operand).
  // When unclosed parens are present, also include anon slots with errorExpr --
  // the error was caused by the unclosed paren consuming the slot's expression
  // (e.g., [say] [(] produces errorExpr in the AnonString slot).
  const includeAnonErrors = (unclosedParenDepth ?? 0) > 0;
  const opOverloads = operatorOverloads;
  for (let i = 0; i < actionExpr.anons.size(); i++) {
    const anonExpr = actionExpr.anons.get(i).expr;
    const isIncomplete = anonExpr.kind !== "empty" && anonExpr.kind !== "errorExpr" && !isCompleteValueExpr(anonExpr);
    const isErrorInUnclosedParen = includeAnonErrors && anonExpr.kind === "errorExpr";
    if (isIncomplete || isErrorInUnclosedParen) {
      if (isEmptyOpenGroup(anonExpr)) emptyGroupOpen = true;
      // When the incomplete expression has an operator-derived expected type
      // (e.g., [1] [+] _ expects Number for the right operand), use that
      // instead of the outer slot type. The operator constraint is the
      // immediate context -- the slot type (e.g., String from AnonString)
      // would incorrectly promote conversion-only tiles to exact matches.
      let usedOperandType = false;
      if (isIncomplete) {
        if (missingOperandTakesNil(anonExpr, opOverloads, conversions)) operandTakesNil = true;
        const operandType = incompleteExprExpectedType(anonExpr, opOverloads, conversions);
        if (operandType !== undefined) {
          valueExpectedTypes.push(operandType);
          usedOperandType = true;
        }
      }

      if (!usedOperandType) {
        const slotId = actionExpr.anons.get(i).slotId;
        for (let j = 0; j < callDef.argSlots.size(); j++) {
          const slotDef = callDef.argSlots.get(j);
          if (isDeclaredArgSlot(slotDef) && slotDef.slotId === slotId) {
            const argTileDef = findTileInCatalogs(slotDef.argSpec.tileId, catalogs);
            if (argTileDef && argTileDef.kind === "parameter") {
              valueExpectedTypes.push((argTileDef as BrainTileParameterDef).dataType);
            }
            break;
          }
        }
      }
    }
  }

  // Directly after a parameter word an operand is that word's value, so the
  // word's type replaces every type collected above.
  if (awaitedWord !== undefined) {
    valueExpectedTypes.clear();
    valueExpectedTypes.push(awaitedWord.expr.tileDef.dataType);
  }

  if (valueExpectedTypes.size() > 0) {
    // The nil literal starts an argument value directly after a parameter
    // word, in an open bare value slot while no placed value is pending, and
    // as the whole content of an open group that is an argument's whole
    // value; it also completes an unfinished value as the right operand of
    // an equal-to or not-equal-to operation whose overload takes nil.
    suggestOperandStart(
      valueExpectedTypes,
      !followingValueNeedsTaker,
      awaitedWord !== undefined || (bareSlotOpen && !valuePending) || emptyGroupOpen || operandTakesNil,
      ruleSide,
      catalogs,
      conversions,
      types,
      availableWhenResult,
      hasPrecedingSibling,
      result,
      availableCapabilities,
      availableOutputKeys
    );
  }
}

/**
 * Suggests the named parameter and modifier tiles of `slots`, the available
 * argument slots of one call; modifiers only when `includeModifiers` is true.
 * Anonymous slots are skipped.
 */
function suggestCallWords(
  slots: ReadonlyList<BrainActionDeclaredArgSlot>,
  includeModifiers: boolean,
  catalogs: ReadonlyList<ITileCatalog>,
  availableCapabilities: ReadonlyBitSet | undefined,
  result: TileSuggestionResult
): void {
  for (let i = 0; i < slots.size(); i++) {
    const slot = slots.get(i);
    if (slot.argSpec.anonymous) continue;
    const argTileDef = findTileInCatalogs(slot.argSpec.tileId, catalogs);
    if (!argTileDef || (!includeModifiers && argTileDef.kind === "modifier")) continue;
    // Named call-spec tiles are never output tiles, so no output-identity gate applies.
    if (!areRequirementsMet(argTileDef, availableCapabilities, undefined)) continue;
    result.exact.push({
      tileDef: argTileDef,
      compatibility: TileCompatibility.Exact,
      conversionCost: 0,
    });
  }
}

/**
 * Suggests the tiles that start an argument value fitting one of
 * `expectedTypes`: value tiles (see `suggestExpressionsForAnonymousSlots`)
 * when `offerValues` is true, with the nil literal when `offerNil` is true
 * too; prefix operators yielding one of the types (see
 * `suggestPrefixOperatorsForValue`); and the open paren.
 *
 * `hasPrecedingSibling` states whether the edited rule has a rule above it at
 * its own nesting level; when false, tiles that read that rule are not offered.
 */
function suggestOperandStart(
  expectedTypes: ReadonlyList<TypeId>,
  offerValues: boolean,
  offerNil: boolean,
  ruleSide: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  availableWhenResult: TypeId | undefined,
  hasPrecedingSibling: boolean,
  result: TileSuggestionResult,
  availableCapabilities?: ReadonlyBitSet,
  availableOutputKeys?: UniqueSet<string>
): void {
  if (offerValues) {
    suggestExpressionsForAnonymousSlots(
      expectedTypes,
      ruleSide,
      catalogs,
      conversions,
      types,
      availableWhenResult,
      hasPrecedingSibling,
      result,
      availableCapabilities,
      availableOutputKeys
    );
    if (offerNil) suggestNilLiteral(ruleSide, catalogs, result);
  }
  suggestPrefixOperatorsForValue(ruleSide, catalogs, expectedTypes, result, availableCapabilities);
  suggestOpenParen(ruleSide, catalogs, result);
}

/**
 * Suggests expression tiles that match one or more expected types. A tile
 * is suggested if it matches any of the expected types (exact or via
 * conversion). The best compatibility across all types is used for the
 * suggestion. The nil literal is never suggested.
 *
 * When `allowNonInlineSensors` is true, non-inline sensors are included.
 * Used for operator operand positions parsed inside a Pratt expression,
 * where the parser accepts a non-inline sensor as an expression primary.
 *
 * `hasPrecedingSibling` states whether the edited rule has a rule above it at
 * its own nesting level; when false, tiles that read that rule are not offered.
 */
function suggestExpressionsForAnonymousSlots(
  expectedTypes: ReadonlyList<TypeId>,
  ruleSide: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  availableWhenResult: TypeId | undefined,
  hasPrecedingSibling: boolean,
  result: TileSuggestionResult,
  availableCapabilities?: ReadonlyBitSet,
  availableOutputKeys?: UniqueSet<string>,
  allowNonInlineSensors = false
): void {
  const seen = new UniqueSet<string>();

  for (let ci = 0; ci < catalogs.size(); ci++) {
    const catalog = catalogs.get(ci);
    const allTiles = catalog.getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);

      // Skip hidden tiles
      if (tileDef.hidden || tileDef.deprecated) continue;

      // Only value-producing expression tiles other than the nil literal
      if (!isValueProducingTile(tileDef) || isNilLiteral(tileDef)) continue;

      // An argument value starts at a tile that begins an operand, or at a
      // factory tile, which places one. Operator operand positions also accept
      // non-inline sensors.
      if (!allowNonInlineSensors && tileDef.kind !== "factory" && !beginsOperand(tileDef)) continue;

      // Check placement
      if (!isPlacementValid(tileDef, ruleSide)) continue;

      // Check capability + output-identity requirements
      if (!areRequirementsMet(tileDef, availableCapabilities, availableOutputKeys)) continue;

      // A WHEN-result consumer is valid only where its required WHEN result is available.
      if (!whenResultConsumerEligible(tileDef, availableWhenResult, conversions)) continue;

      // A tile reading the rule above it is valid only where there is one.
      if (!precedingSiblingConsumerEligible(tileDef, hasPrecedingSibling)) continue;

      // Deduplicate
      if (seen.has(tileDef.tileId)) continue;

      const outputType = getTileOutputType(tileDef);
      if (!outputType || outputType === CoreTypeIds.Unknown) continue;

      // Check against each expected type, find best match
      let bestCompatibility: TileCompatibility | undefined;
      let bestCost = 0;

      for (let ei = 0; ei < expectedTypes.size(); ei++) {
        const typeResult = classifyTypeCompatibility(outputType, expectedTypes.get(ei), conversions, catalogs);
        if (!typeResult) continue;

        if (typeResult.compatibility === TileCompatibility.Exact) {
          bestCompatibility = TileCompatibility.Exact;
          bestCost = 0;
          break; // Can't do better than exact
        }

        if (
          typeResult.compatibility === TileCompatibility.Conversion &&
          (bestCompatibility === undefined || typeResult.cost < bestCost)
        ) {
          bestCompatibility = TileCompatibility.Conversion;
          bestCost = typeResult.cost;
        }
      }

      if (bestCompatibility === undefined) continue;

      seen.add(tileDef.tileId);

      const suggestion: TileSuggestion = {
        tileDef,
        compatibility: bestCompatibility,
        conversionCost: bestCost,
      };

      if (bestCompatibility === TileCompatibility.Conversion) {
        result.withConversion.push(suggestion);
      } else {
        result.exact.push(suggestion);
      }
    }
  }
}

/** Locale the suggestion parse names tiles in. */
const kSuggestionParseLocalizer = createDefaultLocalizer();

/**
 * Parses a tile list and returns the first expression, or an EmptyExpr
 * if the list is empty. This is a convenience for building InsertionContext.expr
 * from the raw tile list on a rule side.
 */
export function parseTilesForSuggestions(tiles: ReadonlyList<IBrainTileDef>): Expr {
  return parseSideForSuggestions(tiles).expr;
}

/**
 * Parses a side's tile list: `expr` is its first expression, as
 * `parseTilesForSuggestions` returns it, and `holdsSecondExpr` tells whether
 * the parse holds a further top-level expression after it.
 */
export function parseSideForSuggestions(tiles: ReadonlyList<IBrainTileDef>): { expr: Expr; holdsSecondExpr: boolean } {
  const exprs = tiles.size() === 0 ? undefined : parseBrainTiles(tiles, kSuggestionParseLocalizer).exprs;
  if (exprs === undefined || exprs.size() === 0) return { expr: { nodeId: 0, kind: "empty" }, holdsSecondExpr: false };
  return { expr: exprs.get(0), holdsSecondExpr: exprs.size() > 1 };
}

/** The control-flow id of `tileDef`, or undefined for a tile that is not a control-flow tile. */
function controlFlowIdOf(tileDef: IBrainTileDef): string | undefined {
  return tileDef.kind === "controlFlow" ? (tileDef as BrainTileControlFlowDef).cfId : undefined;
}

/**
 * Counts the number of unmatched open parentheses in a tile sequence.
 * Returns 0 when all parens are balanced. Use this to populate
 * `InsertionContext.unclosedParenDepth` so the suggestion system knows
 * to offer the close paren tile and restrict non-inline sensors and
 * actuators inside grouped expressions.
 *
 * @param excludeIndex - Optional tile index to skip when counting. Use this
 *   in replacement mode so the tile being replaced is not counted.
 */
export function countUnclosedParens(tiles: ReadonlyList<IBrainTileDef>, excludeIndex?: number): number {
  let depth = 0;
  for (let i = 0; i < tiles.size(); i++) {
    if (i === excludeIndex) continue;
    const cfId = controlFlowIdOf(tiles.get(i));
    if (cfId === CoreControlFlowId.OpenParen) depth++;
    else if (cfId === CoreControlFlowId.CloseParen && depth > 0) depth--;
  }
  return depth;
}

/**
 * The parenthesis tile standing at `index` of `tiles`, when a partner
 * parenthesis in the same list balances it. Returns undefined when `index`
 * holds no parenthesis, or holds one the list leaves unmatched.
 */
export function matchedParenAt(tiles: ReadonlyList<IBrainTileDef>, index: number): IBrainTileDef | undefined {
  if (index < 0 || index >= tiles.size()) return undefined;
  const tile = tiles.get(index);
  const cfId = controlFlowIdOf(tile);
  if (cfId !== CoreControlFlowId.OpenParen && cfId !== CoreControlFlowId.CloseParen) return undefined;

  const step = cfId === CoreControlFlowId.OpenParen ? 1 : -1;
  let depth = 0;
  for (let i = index; i >= 0 && i < tiles.size(); i += step) {
    const id = controlFlowIdOf(tiles.get(i));
    if (id === cfId) depth++;
    else if (id === CoreControlFlowId.OpenParen || id === CoreControlFlowId.CloseParen) {
      depth--;
      if (depth === 0) return tile;
    }
  }
  return undefined;
}
