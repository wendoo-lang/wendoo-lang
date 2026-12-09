import { createDefaultLocalizer } from "../../localization/localizer";
import { List, type ReadonlyList } from "../../platform/list";
import { UniqueSet } from "../../platform/uniqueset";
import {
  anonymousArgsWithin,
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
  NativeType,
  outermostChoiceHolding,
  type TypeId,
} from "../../runtime";
import { BitSet, type ReadonlyBitSet } from "../../util/bitset";
import { isLValue } from "../compiler/lvalue";
import {
  beginsOperand,
  collectProvidedCapabilities,
  collectProvidedOutputKeys,
  isArithmeticOperator,
  parseBrainTiles,
  whenResultConsumerEligible,
} from "../compiler/parser";
import type {
  ActuatorExpr,
  AssignmentExpr,
  BinaryOpExpr,
  Expr,
  ParameterExpr,
  SensorExpr,
  SlotExpr,
} from "../compiler/types";
import {
  fitValueToTarget,
  isUnknownType,
  registeredConversionPath,
  takesEveryValue,
  type ValueFit,
} from "../compiler/value-type";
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
  type SpineLevel,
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
 * Describes an insertion point by the tiles before it: the side, the gates of
 * the rule hierarchy, and the parse of those tiles -- the whole side at its
 * end, the tiles before the index for a position in place of a tile or before
 * it. Nothing at or behind the position is read. Build it with
 * `buildInsertionContext`.
 */
export interface InsertionContext {
  /** Which side of the rule: When, Do, or Either */
  ruleSide: RuleSide;
  /**
   * The expected type at this position, if known. When set, tiles are
   * filtered and classified by type compatibility. When undefined or the
   * unknown type in either spelling (see `isUnknownType`), all
   * placement-compatible tiles are returned as Unchecked, except a tile of the
   * `any` type or the unknown type standing as an operator's operand, which is
   * excluded.
   */
  expectedType?: TypeId;
  /**
   * The first parsed expression (see `parseSideForSuggestions`) of the tiles
   * before the position. Omitted or `empty` when there are none. The tiles
   * offered are those valid after the tiles it covers.
   */
  expr?: Expr;
  /**
   * True when the parse of the tiles before the position holds the side's
   * surplus after `expr` (see `parseSideForSuggestions`), which no tile that
   * follows mends; nothing is then suggested.
   * Undefined or false: `expr` is their only expression.
   */
  holdsSecondExpr?: boolean;
  /**
   * The OR'd capabilities available at the position, supplied by the caller.
   * `collectRuleHierarchyCapabilities` computes them from every tile of the
   * rule hierarchy, the edited side's own tiles at and behind the position
   * included. A tile with non-empty `requirements()` is offered only when this
   * is present and covers every required bit; when undefined, no
   * requirements-bearing tile is offered (fail closed). Tiles with empty
   * requirements are unaffected.
   */
  availableCapabilities?: ReadonlyBitSet;
  /**
   * The output identity keys (see `mkOutputVarKey`) available at the position,
   * supplied by the caller. `collectRuleHierarchyOutputKeys` computes them from
   * every tile of the rule hierarchy, the edited side's own tiles at and behind
   * the position included. An output tile is offered only when this is present
   * and contains its `outputKey`; when undefined, no output tile is offered
   * (fail closed).
   */
  availableOutputKeys?: UniqueSet<string>;
  /**
   * Number of unmatched open parentheses among the tiles before the position
   * (see `countUnclosedParens`). When > 0, non-inline sensors and actuators are
   * not suggested at an expression start, and the close paren may be
   * suggested after a complete expression.
   */
  unclosedParenDepth?: number;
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
 * Whether the given expected type represents an actual type constraint: the
 * unknown type, in either spelling (see `isUnknownType`), means "no
 * constraint" -- all tiles should be included.
 */
function hasTypeConstraint(expectedType: TypeId | undefined): boolean {
  return expectedType !== undefined && !isUnknownType(expectedType);
}

/**
 * How a value of `valueType` fits `expectedType` where it stands: as a value
 * filling a target, by `fitValueToTarget`; as an operator's operand
 * (`asOperand`), as it is only when it has the expected type and that type is
 * not the `any` type, which no operator overload takes, else by a registered
 * conversion (see `registeredConversionPath`).
 */
function fitWhereStanding(
  valueType: TypeId,
  expectedType: TypeId,
  conversions: IConversionRegistry,
  asOperand: boolean
): ValueFit | undefined {
  if (!asOperand) return fitValueToTarget(valueType, expectedType, conversions);
  if (valueType === expectedType && valueType !== CoreTypeIds.Any) return { kind: "asIs" };
  const path = registeredConversionPath(valueType, expectedType, conversions);
  return path !== undefined ? { kind: "converted", path } : undefined;
}

/**
 * Classifies a tile's type compatibility against an expected type, standing
 * as a value filling a target or as an operator's operand (`asOperand`; see
 * `fitWhereStanding`). Returns undefined if the tile is not compatible at all.
 *
 * A struct output is also compatible when an accessor tile in `catalogs` reads
 * a field of that struct which reaches the expected type; such a tile is
 * classified as Conversion, at the cost `accessorRefinementCost` reports.
 */
function classifyTypeCompatibility(
  outputType: TypeId | undefined,
  expectedType: TypeId | undefined,
  conversions: IConversionRegistry,
  catalogs: ReadonlyList<ITileCatalog>,
  asOperand: boolean
): { compatibility: TileCompatibility; cost: number } | undefined {
  // An operand of the `any` type or the unknown type with no type to convert it to fits no operator.
  const untyped = outputType === CoreTypeIds.Any || (outputType !== undefined && isUnknownType(outputType));
  if (asOperand && untyped && !hasTypeConstraint(expectedType)) return undefined;
  // If no constraint or no output type, compatibility is unchecked
  if (!hasTypeConstraint(expectedType) || !outputType) {
    return { compatibility: TileCompatibility.Unchecked, cost: 0 };
  }

  const fit = fitWhereStanding(outputType, expectedType!, conversions, asOperand);
  if (fit?.kind === "asIs") {
    return { compatibility: TileCompatibility.Exact, cost: 0 };
  }
  if (fit !== undefined) {
    return { compatibility: TileCompatibility.Conversion, cost: conversionCost(fit.path) };
  }

  const refinementCost = accessorRefinementCost(outputType, expectedType!, conversions, catalogs, asOperand);
  if (refinementCost !== undefined) {
    return { compatibility: TileCompatibility.Conversion, cost: refinementCost };
  }

  // Not compatible
  return undefined;
}

/** The total cost of the conversions of `path`. */
function conversionCost(path: ReadonlyList<{ cost: number }>): number {
  let totalCost = 0;
  for (let i = 0; i < path.size(); i++) {
    totalCost += path.get(i).cost;
  }
  return totalCost;
}

/**
 * The cost of refining a value of `structTypeId` into `expectedType` with one
 * accessor tile from `catalogs`: 1 for the accessor step plus any conversion
 * of the accessor's field type, which fits the expected type where the value
 * stands (see `fitWhereStanding`). Returns undefined when no accessor tile
 * reads a field of that struct which reaches the expected type.
 */
function accessorRefinementCost(
  structTypeId: TypeId,
  expectedType: TypeId,
  conversions: IConversionRegistry,
  catalogs: ReadonlyList<ITileCatalog>,
  asOperand: boolean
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
      const fit = fitWhereStanding(accessorDef.fieldTypeId, expectedType, conversions, asOperand);
      if (fit === undefined) continue;
      if (fit.kind === "asIs") return 1; // Can't do better
      const cost = 1 + conversionCost(fit.path); // accessor step plus the conversion
      if (bestCost === undefined || cost < bestCost) bestCost = cost;
    }
  }

  return bestCost;
}

/** Collects the slot IDs that have already been filled in an action expr. */
function collectFilledSlotIds(expr: ActuatorExpr | SensorExpr): ReadonlyList<number> {
  const ids = List.empty<number>();
  for (let i = 0; i < expr.anons.size(); i++) ids.push(expr.anons.get(i).slotId);
  for (let i = 0; i < expr.parameters.size(); i++) ids.push(expr.parameters.get(i).slotId);
  for (let i = 0; i < expr.modifiers.size(); i++) ids.push(expr.modifiers.get(i).slotId);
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
 * Whether the call spec requires an argument that has no fill,
 * mirroring the parser's required-argument semantics: `optional` items are
 * never required, an `arg` with `required: false` may stay unfilled, a
 * `repeat` requires a fill only when its `min` is positive, a `choice`
 * requires a fill in one of its options (and its filled option must itself
 * be satisfied), and a `conditional` applies only to its active branch: the
 * `else` branch when it holds a fill, else `then` when its condition has a
 * fill, else `else`.
 *
 * @param rootSpec The root call spec, used for conditional condition lookup.
 */
function hasUnfilledRequiredArg(
  spec: BrainActionCallSpec,
  argSlots: ReadonlyList<BrainActionArgSlot>,
  filledSlotIds: ReadonlyList<number>,
  rootSpec: BrainActionCallSpec
): boolean {
  const unfilled = (inner: BrainActionCallSpec) => hasUnfilledRequiredArg(inner, argSlots, filledSlotIds, rootSpec);
  switch (spec.type) {
    case "arg": {
      if (spec.required === false) return false;
      const slot = findArgSlotBySpec(spec, argSlots);
      return slot !== undefined && !isSlotFilled(slot.slotId, filledSlotIds);
    }
    case "seq":
    case "bag":
      for (const item of spec.items) {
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
      if (spec.else !== undefined && specHasAnyFill(spec.else, argSlots, filledSlotIds)) return unfilled(spec.else);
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

/** A filled parameter slot of an action call, with its parameter node. */
type ParameterSlotExpr = SlotExpr & { expr: ParameterExpr };

/**
 * Whether a parameter of `actionExpr` must get a value before the call takes
 * any other tile: `awaitedWord`, the parameter word with no value that ends
 * the tiles before the position, does not declare `optionalValue`, or a placed
 * value is unfinished.
 */
function hasParametersNeedingValues(
  actionExpr: ActuatorExpr | SensorExpr,
  awaitedWord: ParameterSlotExpr | undefined
): boolean {
  if (awaitedWord !== undefined && !declaresOptionalValue(actionExpr, awaitedWord.slotId)) return true;
  for (let i = 0; i < actionExpr.parameters.size(); i++) {
    if (hasUnfinishedValue(actionExpr.parameters.get(i).expr)) return true;
  }
  return false;
}

/**
 * Whether `expr` holds, among its operands, assignment values, accessed objects
 * and argument values to any depth, a call that stays incomplete whatever tile
 * is appended: a call with a lone word of a parameter that does not declare
 * `optionalValue`, when the word does not end the tiles before the position;
 * or a call ending before `sideEnd` with a required argument unplaced as the
 * parser reads it (see `hasUnfilledRequiredArg`).
 *
 * @param sideEnd Index after the last tile before the position; undefined
 *   when a tile outside `expr` ends those tiles.
 */
function holdsStrandedIncompleteCall(expr: Expr, sideEnd: number | undefined): boolean {
  const holds = (inner: Expr) => holdsStrandedIncompleteCall(inner, sideEnd);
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
        if (word.span.to !== sideEnd) return true;
      }
      for (let i = 0; i < expr.anons.size(); i++) {
        if (holds(expr.anons.get(i).expr)) return true;
      }
      if (expr.span.to === sideEnd) return false;
      const callDef = expr.tileDef.action.callDef;
      const filled = collectFilledSlotIds(expr);
      return hasUnfilledRequiredArg(callDef.callSpec, callDef.argSlots, filled, callDef.callSpec);
    }
    default:
      return false;
  }
}

/**
 * Whether `expr` holds a problem its parse tree shows and no appended tile
 * mends: an error node other than the missing operand at the append position
 * (the zero-width node at `sideEnd` where the next tile goes), or an
 * assignment node inside an argument value, at any depth below a call's bare
 * value or parameter's value. The walk visits operands, an assignment's target
 * and value, an accessed object, a parameter's value and every argument of a call.
 *
 * @param sideEnd Index after the last tile before the position; undefined
 *   when a tile outside `expr` ends those tiles.
 * @param inArgumentValue Whether `expr` lies inside an argument value.
 */
function holdsUnmendableProblem(expr: Expr, sideEnd: number | undefined, inArgumentValue: boolean): boolean {
  const holds = (inner: Expr) => holdsUnmendableProblem(inner, sideEnd, inArgumentValue);
  switch (expr.kind) {
    case "errorExpr":
      return expr.span.from !== sideEnd || expr.span.to !== sideEnd;
    case "binaryOp":
      return holds(expr.left) || holds(expr.right);
    case "unaryOp":
      return holds(expr.operand);
    case "assignment":
      return inArgumentValue || holds(expr.target) || holds(expr.value);
    case "parameter":
      return expr.value !== undefined && holds(expr.value);
    case "fieldAccess":
      return holds(expr.object);
    case "sensor":
    case "actuator":
      for (const args of [expr.anons, expr.parameters, expr.modifiers]) {
        for (let i = 0; i < args.size(); i++) {
          if (holdsUnmendableProblem(args.get(i).expr, sideEnd, true)) return true;
        }
      }
      return false;
    case "literal":
    case "variable":
    case "output":
    case "modifier":
    case "empty":
      return false;
    default: {
      const _exhaustive: never = expr;
      return false;
    }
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
function hasIncompleteAnonValues(actionExpr: ActuatorExpr | SensorExpr): boolean {
  for (let i = 0; i < actionExpr.anons.size(); i++) {
    const anonExpr = actionExpr.anons.get(i).expr;
    if (anonExpr.kind !== "empty" && anonExpr.kind !== "errorExpr" && !isCompleteValueExpr(anonExpr)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a value of `valueType` standing where `accepted` types are accepted
 * waits for an accessor: it is a struct, at least one type is accepted, and
 * the struct fits none of them where it stands (see `fitWhereStanding`).
 */
function awaitsAccessor(
  valueType: TypeId | undefined,
  accepted: AcceptedTypes,
  types: ITypeRegistry,
  conversions: IConversionRegistry
): boolean {
  const acceptedTypes = accepted.types;
  if (valueType === undefined || acceptedTypes === undefined || acceptedTypes.size() === 0) return false;
  if (types.get(valueType)?.coreType !== NativeType.Struct) return false;
  for (let i = 0; i < acceptedTypes.size(); i++) {
    if (fitWhereStanding(valueType, acceptedTypes.get(i), conversions, accepted.asOperand) !== undefined) return false;
  }
  return true;
}

/**
 * Whether a complete value placed in an argument of `actionExpr` waits for
 * an accessor where it stands (see `awaitsAccessor`, with the types
 * `argumentSlotTypes` gives), such as `[me] [position]` in a Number slot,
 * which awaits `[x]`. A value in an argument that takes every value never
 * waits.
 */
function hasStructValuePendingAccessor(
  actionExpr: ActuatorExpr | SensorExpr,
  catalogs: ReadonlyList<ITileCatalog>,
  types: ITypeRegistry,
  conversions: IConversionRegistry
): boolean {
  const pending = (value: Expr | undefined) =>
    value !== undefined &&
    isCompleteValueExpr(value) &&
    awaitsAccessor(
      getExprOutputType(value),
      { types: argumentSlotTypes(actionExpr, value, catalogs), asOperand: false },
      types,
      conversions
    );
  for (let i = 0; i < actionExpr.parameters.size(); i++) {
    const slot = actionExpr.parameters.get(i);
    if (slot.expr.kind === "parameter" && pending(slot.expr.value)) return true;
  }
  for (let i = 0; i < actionExpr.anons.size(); i++) {
    const slot = actionExpr.anons.get(i);
    if (pending(slot.expr)) return true;
  }
  return false;
}

/**
 * The value types the argument of `actionExpr` holding `value` accepts: the
 * parameter's type for a parameter's value; for a bare value, its anonymous
 * slot's type plus the type of every other anonymous argument of the
 * outermost choice holding the slot (see `outermostChoiceHolding`). Empty when
 * no argument of `actionExpr` holds `value`.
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
  const callDef = actionExpr.tileDef.action.callDef;
  const pushAnonymousType = (arg: BrainActionCallArgSpec) => {
    const argTileDef = findTileInCatalogs(arg.tileId, catalogs);
    if (argTileDef && argTileDef.kind === "parameter") accepted.push((argTileDef as BrainTileParameterDef).dataType);
  };
  for (let i = 0; i < actionExpr.anons.size(); i++) {
    if (actionExpr.anons.get(i).expr !== value) continue;
    const slotDef = callDef.argSlots.get(actionExpr.anons.get(i).slotId);
    if (slotDef === undefined || !isDeclaredArgSlot(slotDef)) break;
    pushAnonymousType(slotDef.argSpec);
    const choice = outermostChoiceHolding(callDef.callSpec, slotDef.argSpec);
    if (choice !== undefined) {
      for (const sibling of anonymousArgsWithin(choice)) {
        if (sibling !== slotDef.argSpec) pushAnonymousType(sibling);
      }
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
 * Whether a target of one of `targetTypes` takes every value as it is, with no
 * conversion: one of them does (see `takesEveryValue`), such as the `any` type.
 */
function oneTakesEveryValue(targetTypes: ReadonlyList<TypeId>): boolean {
  for (let i = 0; i < targetTypes.size(); i++) {
    if (takesEveryValue(targetTypes.get(i))) return true;
  }
  return false;
}

/**
 * Whether a bare value of `call` starting at the append position takes every
 * value as it is, where `slots` are the call's available argument slots in
 * declaration order: the first anonymous slot among them has a type that
 * takes every value (see `takesEveryValue`), or lies in an outermost choice of
 * the call's spec (see `outermostChoiceHolding`) that holds an anonymous slot
 * among them of such a type.
 */
function bareValueTakesEveryValue(
  call: ActuatorExpr | SensorExpr,
  slots: ReadonlyList<BrainActionDeclaredArgSlot>,
  catalogs: ReadonlyList<ITileCatalog>
): boolean {
  const takesAny = (arg: BrainActionCallArgSpec) => {
    const argTileDef = findTileInCatalogs(arg.tileId, catalogs);
    return argTileDef?.kind === "parameter" && takesEveryValue((argTileDef as BrainTileParameterDef).dataType);
  };
  let first: BrainActionCallArgSpec | undefined;
  for (let i = 0; i < slots.size() && first === undefined; i++) {
    if (slots.get(i).argSpec.anonymous) first = slots.get(i).argSpec;
  }
  if (first === undefined) return false;
  if (takesAny(first)) return true;
  const choice = outermostChoiceHolding(call.tileDef.action.callDef.callSpec, first);
  if (choice === undefined) return false;
  const withinChoice = anonymousArgsWithin(choice);
  for (let i = 0; i < slots.size(); i++) {
    const arg = slots.get(i).argSpec;
    if (arg.anonymous && withinChoice.includes(arg) && takesAny(arg)) return true;
  }
  return false;
}

/**
 * Whether the expression of the level at index `inner` of `spine` is the
 * whole node of the level at index `outer`, or the whole inside of groups
 * that are: every level after `outer` up to `inner` is a group level.
 */
function isWholeValueOf(spine: AppendSpine, outer: number, inner: number): boolean {
  for (let i = outer + 1; i <= inner; i++) {
    if (spine.levels.get(i).kind !== "group") return false;
  }
  return true;
}

/**
 * Whether an expression is a "complete value" that can be extended with an
 * infix operator. For example, a literal `[1]` or a binary op `[1] [+] [1]`
 * are complete values, while `empty` and `errorExpr` are not.
 */
function isCompleteValueExpr(expr: Expr): boolean {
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
 * The type an assignment stores into `target`: the field's type for a field
 * access, the variable's type for a variable, undefined for an error node.
 */
function assignmentTargetType(target: AssignmentExpr["target"]): TypeId | undefined {
  if (target.kind === "fieldAccess") return target.accessor.fieldTypeId;
  if (target.kind === "variable") return target.tileDef.varType;
  return undefined;
}

/**
 * For an incomplete expression, determines the expected type of the missing
 * sub-expression if it can be statically inferred. For example:
 * - `[$vec].[x] = _` -> the field type of x (Number)
 * - `[$numVar] = _` -> the variable type (Number)
 * - `[1] [+] _` -> undefined (operator result depends on overload resolution)
 *
 * In the value of an assignment whose target takes every value (see
 * `takesEveryValue`), an operand under an operator is typed by the operator
 * alone, as at the side's root: undefined under a prefix operator.
 */
function incompleteExprExpectedType(
  expr: Expr,
  operatorOverloads?: IOperatorOverloads,
  conversions?: IConversionRegistry
): TypeId | undefined {
  switch (expr.kind) {
    case "assignment": {
      const targetType = assignmentTargetType(expr.target);
      const valueMissing = expr.value.kind === "empty" || expr.value.kind === "errorExpr";
      if (targetType !== undefined && takesEveryValue(targetType) && !valueMissing) {
        return incompleteExprExpectedType(expr.value, operatorOverloads, conversions);
      }
      return targetType;
    }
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
      return assignmentTargetType(expr.target);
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
  if (outputType === undefined || isUnknownType(outputType) || outputType === CoreTypeIds.Void) {
    return undefined;
  }
  return outputType;
}

/**
 * Derives the type of a rule's WHEN result: the value the rule's WHEN side
 * produces and the runtime captures for the DO side to consume. Reads only the
 * WHEN side, parsed with `conversions` and `typeRegistry` and typed with
 * `whenExprResultType`. An empty WHEN walks the `ancestor()` chain to the
 * nearest rule that produces a result, except under an `otherwise` or `then`
 * trigger mode, whose arming read makes it produce `Boolean`. Returns undefined
 * when no enclosing rule produces a typable WHEN result.
 */
export function getRuleWhenResultType(
  ruleDef: IBrainRuleDef,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry,
  operatorOverloads?: IOperatorOverloads
): TypeId | undefined {
  let current: IBrainRuleDef | undefined = ruleDef;
  while (current) {
    const whenTiles = current.when().tiles();
    if (whenTiles.size() > 0) {
      const expr = parseTilesForSuggestions(whenTiles, conversions, typeRegistry);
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
 * being evaluated -- so a root rule's WHEN side has none. Each WHEN side is
 * read as `getRuleWhenResultType` reads it. Returns undefined when no rule is
 * supplied or no enclosing rule produces a typable WHEN result.
 */
export function availableWhenResultType(
  ruleDef: IBrainRuleDef | undefined,
  ruleSide: RuleSide,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry,
  operatorOverloads?: IOperatorOverloads
): TypeId | undefined {
  if (ruleDef === undefined) return undefined;
  if (ruleSide === RuleSide.When) {
    const ancestor = ruleDef.ancestor();
    return ancestor ? getRuleWhenResultType(ancestor, conversions, typeRegistry, operatorOverloads) : undefined;
  }
  return getRuleWhenResultType(ruleDef, conversions, typeRegistry, operatorOverloads);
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
 * Suggests the tiles valid after the tiles `context` describes, split into
 * exact and conversion-based matches: the tiles that start an expression when
 * those tiles are empty or are opening parentheses alone, else the tiles
 * `suggestAppendTiles` finds. Nothing is offered while they hold a call no
 * placed tile can complete, the side's surplus, or a problem their
 * parse tree shows and no appended tile mends: an error node other than the
 * missing operand at the position, or an assignment inside an argument value.
 * An unclosed group that a further argument of its call follows is a problem
 * no appended tile mends that the tree does not show, and tiles are offered there.
 *
 * @param context - Describes the insertion point by the tiles before it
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
    conversions,
    types,
    operatorOverloads
  );

  const expr: Expr = context.expr ?? { nodeId: 0, kind: "empty" };
  if (expr.kind === "empty") {
    suggestExpressionTiles(context, catalogs, conversions, types, availableWhenResult, result);
    return result;
  }
  // A problem the parse tree shows and no appended tile mends, a call that
  // stays incomplete whatever tile is placed, and the side's surplus, which no
  // tile that follows mends, leave nothing to offer.
  const sideEnd = expr.parenGroup === "closed" ? undefined : expr.span.to;
  if (
    context.holdsSecondExpr === true ||
    holdsUnmendableProblem(expr, sideEnd, false) ||
    holdsStrandedIncompleteCall(expr, sideEnd)
  ) {
    return result;
  }
  // An error node left standing is the missing operand of the innermost of
  // the opening parentheses that are the only tiles.
  if (expr.kind === "errorExpr") {
    suggestExpressionTiles(context, catalogs, conversions, types, availableWhenResult, result);
    return result;
  }
  suggestAppendTiles(expr, { context, catalogs, conversions, types, operatorOverloads, availableWhenResult, result });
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

const kArgumentValueKinds = List.from<SpineLevelKind>(["argumentValue"]);

const kAssignedValueKinds = List.from<SpineLevelKind>(["assignedValue"]);

/** Whether `level` of `spine` lies inside an argument value: it is an argument value level or one encloses it. */
function insideArgumentValue(spine: AppendSpine, level: SpineLevel): boolean {
  return enclosingLevel(spine, spine.levels.indexOf(level), kArgumentValueKinds) !== undefined;
}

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
 * The value types accepted where an expression stands (see `acceptedTypesAt`):
 * `types` is undefined when nothing restricts it. `asOperand` tells whether it stands as
 * an operator's operand rather than as the whole value of an argument or of
 * an assignment, or of a group that is (see `fitWhereStanding`).
 */
interface AcceptedTypes {
  readonly types: ReadonlyList<TypeId> | undefined;
  readonly asOperand: boolean;
}

/**
 * The value types accepted where an expression ending at the append position
 * stands, when it is the node of the level at index `from` of `spine` or
 * stands inside that node behind prefix operators or opening parentheses: the
 * types of the argument slot holding it, the right-operand type of the infix
 * operator whose right operand it is (see `rightOperandType`), or the type of
 * the assignment target it is the value of, standing as the whole value of
 * that argument or assignment (see `isWholeValueOf`) or as an operand.
 * Undefined types when nothing restricts it: at the side's expression, or
 * after an operator whose overloads leave the right-operand type open.
 */
function acceptedTypesAt(spine: AppendSpine, from: number, env: AppendEnv): AcceptedTypes {
  const standing = enclosingLevel(spine, from, kStandingLevelKinds);
  if (standing === undefined) return { types: undefined, asOperand: false };
  const standingAt = spine.levels.indexOf(standing);
  const asOperand = !isWholeValueOf(spine, standingAt, from);
  if (standing.kind === "argumentValue" && standing.owner !== undefined) {
    const argTypes = argumentSlotTypes(standing.owner.call, standing.node, env.catalogs);
    return { types: argTypes, asOperand };
  }
  const parent = standingAt > 0 ? spine.levels.get(standingAt - 1).node : undefined;
  if (standing.kind === "rightOperand" && parent?.kind === "binaryOp") {
    const rhsType = rightOperandType(parent, env.operatorOverloads, env.conversions, false);
    return { types: rhsType !== undefined ? List.from([rhsType]) : undefined, asOperand: true };
  }
  if (standing.kind === "assignedValue" && parent?.kind === "assignment") {
    const targetType = assignmentTargetType(parent.target);
    return { types: targetType !== undefined ? List.from([targetType]) : undefined, asOperand };
  }
  return { types: undefined, asOperand: false };
}

/**
 * Suggests the tiles that start the operand missing at the append position,
 * where the leaf of `spine` is a hole or an empty open group, typed
 * by the operator expecting it (see `incompleteExprExpectedType`). In an
 * argument value they are an argument's operand starts (see
 * `suggestOperandStart`); elsewhere the value-producing expression tiles (see
 * `suggestExpressionTiles`), statement-level sensors among them under a prefix
 * operator. The missing operand stands as an operator's operand (see
 * `fitWhereStanding`) unless it is the whole value of an argument or of an
 * assignment, or of a group that is. The nil literal joins where
 * `missingOperandTakesNil` holds, and in an empty group that is an argument's
 * whole value.
 */
function suggestMissingOperand(spine: AppendSpine, env: AppendEnv): void {
  const leaf = spine.leaf;
  if (leaf.kind !== "hole" && leaf.kind !== "emptyGroup") return;
  const { context, catalogs, conversions, types, operatorOverloads, availableWhenResult, result } = env;
  const leafAt = spine.levels.indexOf(leaf.level);
  const region = enclosingLevel(spine, leafAt, kValueRegionKinds);
  if (region === undefined) return;
  const expectedType = incompleteExprExpectedType(region.node, operatorOverloads, conversions);
  const takesNil = missingOperandTakesNil(region.node, operatorOverloads, conversions);
  // In an argument value the operand takes the operator's type, or else the
  // argument slot's types; an argument that takes every value constrains
  // nothing, and an operand inside it is offered as at the side's root.
  if (region.kind === "argumentValue" && region.owner !== undefined) {
    const argTypes = argumentSlotTypes(region.owner.call, region.node, catalogs);
    const wholeValue =
      !(leaf.kind === "hole" && leaf.parent !== undefined) &&
      isWholeValueOf(spine, spine.levels.indexOf(region), leafAt);
    suggestOperandStart(
      expectedType !== undefined ? List.from([expectedType]) : argTypes,
      expectedType === undefined && oneTakesEveryValue(argTypes),
      !wholeValue,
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
  const underPrefix = leaf.kind === "hole" && leaf.parent?.kind === "unaryOp";
  const assignedValue = enclosingLevel(spine, leafAt, kAssignedValueKinds);
  const wholeAssignedValue =
    leaf.kind === "hole"
      ? leaf.parent?.kind === "assignment"
      : assignedValue !== undefined && isWholeValueOf(spine, spine.levels.indexOf(assignedValue), leafAt);
  const ctx: InsertionContext = expectedType !== undefined ? { ...context, expectedType } : context;
  suggestExpressionTiles(
    ctx,
    catalogs,
    conversions,
    types,
    availableWhenResult,
    result,
    true,
    underPrefix,
    !wholeAssignedValue
  );
  if (takesNil) suggestNilLiteral(context.ruleSide, catalogs, result);
}

/**
 * Suggests the tiles valid after the last tile of `expr`, the side's first
 * expression, not an error node and holding none but a missing operand at the
 * append position, read from its spine (see `buildAppendSpine`): the start of
 * a missing operand (see `suggestMissingOperand`); the value of a parameter
 * word lone at the end; only the accessors of a value or call result that
 * waits for one (see `awaitsAccessor`), with what may stand before them;
 * otherwise the argument words and bare value of the open calls inside the
 * innermost unclosed group up to the first call that is not complete (see
 * `callIsComplete`), the infix operators an enclosing expression takes (see
 * `infixBinding`), the accessors and the close paren. Each tile is kept once.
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
  const operandStart = (argTypes: ReadonlyList<TypeId>, everyValue: boolean) =>
    suggestOperandStart(
      argTypes,
      everyValue,
      false,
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
  const accepted: AcceptedTypes =
    primary !== undefined ? acceptedTypesAt(spine, primaryAt, env) : { types: undefined, asOperand: false };
  // A value or call result that waits for an accessor where it stands takes its
  // accessors, restricted to the accepted types, and only the tiles that may
  // stand before them: the close paren, and the innermost call's own argument tiles.
  if (awaitsAccessor(primaryType, accepted, types, conversions)) {
    const offeredBefore = result.exact.size() + result.withConversion.size();
    suggestAccessorTiles(context, catalogs, types, conversions, result, primaryType, accepted);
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
    const wordTypes = List.from([word.expr.tileDef.dataType]);
    operandStart(wordTypes, oneTakesEveryValue(wordTypes));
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
      const slots = availableSlotsOf(call);
      const bareTypes = anonymousSlotTypes(slots, catalogs);
      if (bareTypes.size() > 0) {
        operandStart(bareTypes, bareValueTakesEveryValue(call, slots, catalogs));
        break;
      }
      if (!isComplete(call)) break;
    }
  }

  // Each infix operator an enclosing expression takes, typed by the expression
  // it binds to, when every call it ends is complete; the assignment operator
  // only where that expression stands outside every argument value.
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
      if (op.op.id === CoreOpId.Assign && insideArgumentValue(spine, binding.level)) return undefined;
      return binding.level.node;
    }
  );

  // The accessors of the value, or of the innermost call's result when that call
  // is complete and an enclosing expression takes it, restricted to the accepted types.
  if (primary !== undefined) {
    suggestAccessorTiles(context, catalogs, types, conversions, result, primaryType, accepted);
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
  suggestOperand: (argTypes: ReadonlyList<TypeId>, everyValue: boolean) => void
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
  if (word !== undefined) {
    const wordTypes = List.from([word.expr.tileDef.dataType]);
    suggestOperand(wordTypes, oneTakesEveryValue(wordTypes));
  } else if (bareTypes.size() > 0) {
    suggestOperand(bareTypes, bareValueTakesEveryValue(open.call, slots, catalogs));
  }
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
 * When `asOperand` is true, the tiles stand as an operator's operand (see
 * `fitWhereStanding`).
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
  asOperand = false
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
      const typeResult = classifyTypeCompatibility(outputType, context.expectedType, conversions, catalogs, asOperand);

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
 *
 * `accepted` restricts the field types to those that fit its types where the
 * value stands (see `AcceptedTypes`); omitted, or for an operand standing in
 * a target that takes every value, every accessor is offered.
 */
function suggestAccessorTiles(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  types: ITypeRegistry,
  serviceConversions: IConversionRegistry,
  result: TileSuggestionResult,
  leftExprType: TypeId | undefined,
  accepted?: AcceptedTypes
): void {
  if (leftExprType === undefined) return;

  const typeDef = types.get(leftExprType);
  if (!typeDef || typeDef.coreType !== NativeType.Struct) return;

  // An operand standing in a target that takes every value is typed by its operator alone.
  const acceptedFieldTypes =
    accepted?.types !== undefined && accepted.asOperand && oneTakesEveryValue(accepted.types)
      ? undefined
      : accepted?.types;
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
            catalogs,
            accepted?.asOperand ?? false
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
 * `fixity === "prefix"` that pass placement checks and, unless `anyResult` is
 * true, have at least one overload whose result type exactly matches one of
 * the expected types.
 *
 * Like infix operators, conversion-based matching is not used -- suggesting
 * `not` when the context expects String (via Boolean->String conversion)
 * would be confusing.
 */
function suggestPrefixOperatorsForValue(
  ruleSide: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>,
  expectedTypes: ReadonlyList<TypeId>,
  anyResult: boolean,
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
      let matched = anyResult;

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

// ---- Action Call Position ----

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
 * `expectedTypes`: value tiles of those types, or of every type when
 * `everyValue` is true (see `suggestExpressionsForAnonymousSlots`), standing
 * as an operator's operand when `asOperand` is true (see `fitWhereStanding`),
 * when `offerValues` is true, with the nil literal when `offerNil` is true too;
 * prefix operators yielding one of `expectedTypes`, or every one for an
 * operand that takes every value, as at the side's root (see
 * `suggestPrefixOperatorsForValue`); and the open paren. When `everyValue` is
 * false, a type among `expectedTypes` that takes every value (see
 * `takesEveryValue`) is not one the value fills, and is left out.
 *
 * `hasPrecedingSibling` states whether the edited rule has a rule above it at
 * its own nesting level; when false, tiles that read that rule are not offered.
 */
function suggestOperandStart(
  expectedTypes: ReadonlyList<TypeId>,
  everyValue: boolean,
  asOperand: boolean,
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
  const filled = everyValue ? expectedTypes : typesNotTakingEveryValue(expectedTypes);
  if (offerValues) {
    suggestExpressionsForAnonymousSlots(
      everyValue ? undefined : filled,
      asOperand,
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
  suggestPrefixOperatorsForValue(ruleSide, catalogs, filled, everyValue && asOperand, result, availableCapabilities);
  suggestOpenParen(ruleSide, catalogs, result);
}

/** The types of `types` that do not take every value (see `takesEveryValue`), in order. */
function typesNotTakingEveryValue(types: ReadonlyList<TypeId>): ReadonlyList<TypeId> {
  const kept = List.empty<TypeId>();
  for (let i = 0; i < types.size(); i++) {
    if (!takesEveryValue(types.get(i))) kept.push(types.get(i));
  }
  return kept.asReadonly();
}

/**
 * Suggests the value-producing expression tiles (never the nil literal) that
 * match one of `expectedTypes`, each at its best match, exact or by
 * conversion, standing as an operator's operand when `asOperand` is true (see
 * `fitWhereStanding`). With `expectedTypes` undefined: every one, exact at
 * cost 0, as a target's whole value; every one but those of the `any` type
 * and the unknown type, unchecked, as an operand. Non-inline sensors join
 * when `allowNonInlineSensors` is true, at an operator operand (invariant 9
 * of `.github/instructions/tile-suggestions.instructions.md`). When
 * `hasPrecedingSibling` (the edited rule has a rule above it at its own
 * nesting level) is false, tiles that read that rule are not offered.
 */
function suggestExpressionsForAnonymousSlots(
  expectedTypes: ReadonlyList<TypeId> | undefined,
  asOperand: boolean,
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
      if (!outputType) continue;

      // Undefined `expectedTypes` take every type: exactly as a target's whole
      // value, unchecked as an operand, where no tile of the `any` type or the
      // unknown type stands (see `classifyTypeCompatibility`); else find the
      // best match among them.
      let bestCompatibility: TileCompatibility | undefined =
        expectedTypes !== undefined
          ? undefined
          : asOperand
            ? classifyTypeCompatibility(outputType, undefined, conversions, catalogs, true)?.compatibility
            : TileCompatibility.Exact;
      let bestCost = 0;

      for (let ei = 0; expectedTypes !== undefined && ei < expectedTypes.size(); ei++) {
        const typeResult = classifyTypeCompatibility(
          outputType,
          expectedTypes.get(ei),
          conversions,
          catalogs,
          asOperand
        );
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
 * Parses a tile list with `conversions` and `typeRegistry` (see
 * `parseBrainTiles`) and returns the first expression, or an EmptyExpr if the
 * list is empty. This is a convenience for building InsertionContext.expr from
 * the raw tile list on a rule side.
 */
export function parseTilesForSuggestions(
  tiles: ReadonlyList<IBrainTileDef>,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): Expr {
  return parseSideForSuggestions(tiles, conversions, typeRegistry).expr;
}

/**
 * Parses a side's tile list with `conversions` and `typeRegistry` (see
 * `parseBrainTiles`): `expr` is its first expression, as
 * `parseTilesForSuggestions` returns it, and `holdsSecondExpr` tells whether
 * the parse holds the side's surplus, its second entry, after it.
 */
export function parseSideForSuggestions(
  tiles: ReadonlyList<IBrainTileDef>,
  conversions: IConversionRegistry,
  typeRegistry: ITypeRegistry
): { expr: Expr; holdsSecondExpr: boolean } {
  const exprs =
    tiles.size() === 0 ? undefined : parseBrainTiles(tiles, conversions, typeRegistry, kSuggestionParseLocalizer).exprs;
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
 */
export function countUnclosedParens(tiles: ReadonlyList<IBrainTileDef>): number {
  let depth = 0;
  for (let i = 0; i < tiles.size(); i++) {
    const cfId = controlFlowIdOf(tiles.get(i));
    if (cfId === CoreControlFlowId.OpenParen) depth++;
    else if (cfId === CoreControlFlowId.CloseParen && depth > 0) depth--;
  }
  return depth;
}
