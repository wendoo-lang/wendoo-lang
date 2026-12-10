import { createDefaultLocalizer } from "../../localization/localizer";
import { Dict } from "../../platform/dict";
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
  CoreTypeNames,
  findPresenceSlotId,
  type IConversionRegistry,
  type IReadOnlyRegisteredOperator,
  type ITypeRegistry,
  isDeclaredArgSlot,
  NativeType,
  outermostChoiceHolding,
  type TypeId,
} from "../../runtime";
import { isLValue } from "../compiler/lvalue";
import { beginsOperand, parseBrainTiles, whenResultConsumerEligible } from "../compiler/parser";
import { needsProvider, providersMet, providersSeenAt, ruleSideSurroundings } from "../compiler/provider-scope";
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
  checkedTypeOf,
  fitValueToTarget,
  isNilLiteral as isNilLiteralExpr,
  isUnknownType,
  registeredConversionPath,
  resolveBinaryOperator,
  resolvesOverLeftOperand,
  resolveUnaryOperator,
  shortCircuitOperandType,
  takesEveryValue,
  type ValueFit,
  valueTypeOf,
} from "../compiler/value-type";
import { availableWhenResultType } from "../compiler/when-result";
import {
  CoreControlFlowId,
  type IBrainRuleDef,
  type IBrainTileDef,
  type ITileCatalog,
  isInlineTileDef,
  mkControlFlowTileId,
  mkLiteralTileId,
  precedingSiblingConsumerEligible,
  type RuleSide,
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
  argumentValueLevel,
  buildAppendSpine,
  enclosingLevel,
  infixBinding,
  type OpenCall,
  openCallAt,
  operandLevel,
  type SpineLeaf,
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
 * Describes an insertion point by the tiles before it: the side, the rule, and
 * those tiles with their parse -- the whole side at its end, the tiles before
 * the index for a position in place of a tile or before it. Nothing at or
 * behind the position is read. Build it with `buildInsertionContext`.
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
   * The tiles before the position, which `expr` is the parse of. A tile that
   * needs a provider (see `needsProvider`) is offered only when, placed after
   * them, it sees the providers it needs (see `providersSeenAt`) there or in
   * the surroundings of `ruleSide` of `ruleDef` (see `ruleSideSurroundings`).
   * Omitted: no tile before the position provides anything.
   */
  tilesBefore?: ReadonlyList<IBrainTileDef>;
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
   * the WHEN side the ancestor's. It also supplies the side's surroundings, the
   * providers outside the side (see `tilesBefore`). When undefined, no WHEN
   * result is available, WHEN-result-consuming tiles are not offered, and the
   * surroundings provide nothing.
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
 * Whether a tile placed at a position sees the providers it needs; true for a
 * tile that needs none (see `needsProvider`). Build it with `providerGateAt`.
 */
type ProviderGate = (tileDef: IBrainTileDef) => boolean;

/**
 * The provider gate of the position `context` describes: each tile is judged
 * placed after `context.tilesBefore`, by what it sees there once those tiles
 * and it are parsed (see `providersSeenAt`), over the surroundings of
 * `context.ruleSide` of `context.ruleDef` (see `ruleSideSurroundings`). The
 * parse is skipped where the surroundings already give the tile what it needs,
 * or where even every tile before the position, counted together, does not
 * give the rest; answers are memoized.
 */
function providerGateAt(
  context: InsertionContext,
  conversions: IConversionRegistry,
  types: ITypeRegistry
): ProviderGate {
  const surroundings = ruleSideSurroundings(context.ruleDef, context.ruleSide);
  const before = context.tilesBefore ?? List.empty<IBrainTileDef>();
  // Read over no parse, every provider before the position counts: what any placed tile can see at most.
  const reachable = providersSeenAt(before, List.empty<Expr>(), before.size(), surroundings);
  const memo = new Dict<string, boolean>();
  return (tileDef) => {
    if (!needsProvider(tileDef) || providersMet(tileDef, surroundings)) return true;
    if (!providersMet(tileDef, reachable)) return false;
    const known = memo.get(tileDef.tileId);
    if (known !== undefined) return known;
    const placed = List.from(before.toArray());
    placed.push(tileDef);
    const exprs = parseBrainTiles(placed, conversions, types, kSuggestionParseLocalizer).exprs;
    const met = providersMet(tileDef, providersSeenAt(placed, exprs, before.size(), surroundings));
    memo.set(tileDef.tileId, met);
    return met;
  };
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

/** How a value matches where it stands: its compatibility and the total cost of the conversions it takes. */
interface TypeClassification {
  readonly compatibility: TileCompatibility;
  readonly cost: number;
}

const kUnchecked: TypeClassification = { compatibility: TileCompatibility.Unchecked, cost: 0 };

/** No prefix operator: what a value standing under none stands under. */
const kNoPrefixOperators: ReadonlyList<IReadOnlyRegisteredOperator> = List.empty<IReadOnlyRegisteredOperator>();

/** The classification of a value that fits by `fit`: exact as it is, else a conversion at the path's cost. */
function classifyFit(fit: ValueFit): TypeClassification {
  return fit.kind === "asIs"
    ? { compatibility: TileCompatibility.Exact, cost: 0 }
    : { compatibility: TileCompatibility.Conversion, cost: conversionCost(fit.path) };
}

/**
 * Classifies a tile's type compatibility against an expected type, standing
 * as a value filling a target or as an operator's operand (`asOperand`; see
 * `fitWhereStanding`). Under prefix operators (`underPrefix`, innermost first)
 * the tile is their operand and the outermost prefix expression stands there
 * (see `classifyUnderPrefix`). Returns undefined if the tile is not compatible.
 *
 * A struct output is also compatible when an accessor tile in `catalogs` reads
 * a field of that struct that fits (see `accessorRefinement`), or else when
 * `readByOperator` says an infix operator reads it where it stands (see
 * `operatorRefinement`).
 */
function classifyTypeCompatibility(
  outputType: TypeId | undefined,
  expectedType: TypeId | undefined,
  conversions: IConversionRegistry,
  catalogs: ReadonlyList<ITileCatalog>,
  asOperand: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator> = kNoPrefixOperators,
  readByOperator?: OperatorReadingAt
): TypeClassification | undefined {
  // An operand of the `any` type or the unknown type with no type to convert it to fits no operator.
  const untyped = outputType === CoreTypeIds.Any || (outputType !== undefined && isUnknownType(outputType));
  const byOperator = () => operatorRefinement(expectedType, asOperand, underPrefix, readByOperator);
  if (underPrefix.size() > 0) {
    if (outputType === undefined) return kUnchecked;
    if (untyped) return undefined;
    const classifyField = (fieldType: TypeId) =>
      classifyUnderPrefix(fieldType, underPrefix, expectedType, conversions, asOperand);
    return classifyField(outputType) ?? accessorRefinement(outputType, catalogs, classifyField) ?? byOperator();
  }
  if (asOperand && untyped && !hasTypeConstraint(expectedType)) return undefined;
  // If no constraint or no output type, compatibility is unchecked
  if (!hasTypeConstraint(expectedType) || !outputType) return kUnchecked;

  const classifyField = (fieldType: TypeId) => {
    const fit = fitWhereStanding(fieldType, expectedType!, conversions, asOperand);
    return fit !== undefined ? classifyFit(fit) : undefined;
  };
  return classifyField(outputType) ?? accessorRefinement(outputType, catalogs, classifyField) ?? byOperator();
}

/**
 * Whether an infix operator reads a struct value placed where a value starts,
 * standing where `accepted` says (see `placedValueReading`).
 */
type OperatorReadingAt = (accepted: AcceptedTypes) => boolean;

/** The class of a struct value one refinement step from an exact fit: a conversion costing 1. */
const kRefinedStep: TypeClassification = { compatibility: TileCompatibility.Conversion, cost: 1 };

/**
 * The class of a struct value that `readByOperator` says an infix operator
 * reads where it stands: `Unchecked` under prefix operators whose outermost
 * result nothing constrains (see `constrainsNothing`), else a conversion
 * costing 1, the class `accessorRefinement` gives a struct whose field fits as
 * it is. Undefined without `readByOperator` or when no operator reads it.
 */
function operatorRefinement(
  expectedType: TypeId | undefined,
  asOperand: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  readByOperator: OperatorReadingAt | undefined
): TypeClassification | undefined {
  if (readByOperator === undefined) return undefined;
  const types = hasTypeConstraint(expectedType) ? List.from([expectedType!]) : undefined;
  if (!readByOperator({ types, asOperand, underPrefix })) return undefined;
  return underPrefix.size() > 0 && constrainsNothing(expectedType) ? kUnchecked : kRefinedStep;
}

/** Whether `expectedType` constrains nothing: it is undefined, the unknown type, or a type taking every value. */
function constrainsNothing(expectedType: TypeId | undefined): boolean {
  return !hasTypeConstraint(expectedType) || takesEveryValue(expectedType!);
}

/**
 * Classifies a value of `valueType` standing as the operand of `underPrefix`,
 * prefix operators innermost first, whose outermost expression stands where
 * `expectedType` is expected (as an operator's operand when `asOperand`). Each
 * operator must resolve over the type it gets (`resolveUnaryOperator`), and the
 * outermost result must fit `expectedType` (`fitWhereStanding`). `Unchecked`
 * when no expected type, or one taking every value, constrains that result;
 * else `Exact` when nothing converts, or a conversion at the summed cost.
 * Undefined when an operator does not resolve or the result does not fit.
 */
function classifyUnderPrefix(
  valueType: TypeId,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  expectedType: TypeId | undefined,
  conversions: IConversionRegistry,
  asOperand: boolean
): TypeClassification | undefined {
  let typeId = valueType;
  let converted = false;
  let cost = 0;
  for (let i = 0; i < underPrefix.size(); i++) {
    const typing = resolveUnaryOperator(underPrefix.get(i), typeId, conversions);
    if (typing === undefined) return undefined;
    if (typing.converted !== undefined) {
      converted = true;
      cost += conversionCost(registeredConversionPath(typing.converted.from, typing.converted.to, conversions)!);
    }
    typeId = typing.overload.resultType;
  }
  if (constrainsNothing(expectedType)) return kUnchecked;
  const fit = fitWhereStanding(typeId, expectedType!, conversions, asOperand);
  if (fit === undefined) return undefined;
  if (fit.kind === "converted") {
    converted = true;
    cost += conversionCost(fit.path);
  }
  return converted
    ? { compatibility: TileCompatibility.Conversion, cost }
    : { compatibility: TileCompatibility.Exact, cost: 0 };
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
 * How a value of `structTypeId` matches through one accessor tile from
 * `catalogs`, whose field type `classifyField` classifies where the value
 * stands: `Unchecked` when a field is unchecked there, else a conversion
 * costing 1 for the accessor step plus the field's cost, the cheapest one.
 * Returns undefined when no accessor tile reads a field of that struct that
 * `classifyField` accepts.
 */
function accessorRefinement(
  structTypeId: TypeId,
  catalogs: ReadonlyList<ITileCatalog>,
  classifyField: (fieldType: TypeId) => TypeClassification | undefined
): TypeClassification | undefined {
  let bestCost: number | undefined;

  for (let ci = 0; ci < catalogs.size(); ci++) {
    const allTiles = catalogs.get(ci).getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);
      if (tileDef.hidden || tileDef.deprecated) continue;
      if (tileDef.kind !== "accessor") continue;

      const accessorDef = tileDef as BrainTileAccessorDef;
      if (accessorDef.structTypeId !== structTypeId) continue;
      const field = classifyField(accessorDef.fieldTypeId);
      if (field === undefined) continue;
      if (field.compatibility === TileCompatibility.Unchecked) return kUnchecked;
      const cost = 1 + field.cost; // accessor step plus the field's cost
      if (bestCost === undefined || cost < bestCost) bestCost = cost;
    }
  }

  return bestCost !== undefined ? { compatibility: TileCompatibility.Conversion, cost: bestCost } : undefined;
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
 * The operator expressions of `spine` that a placed tile can change: each
 * infix operator whose right operand, and each prefix operator whose operand,
 * lies on the spine, and the operator whose operand is the missing operand at
 * its leaf. Every other operator expression of the parse is closed: no placed
 * tile changes it.
 */
function openOperationsOf(spine: AppendSpine): ReadonlyList<Expr> {
  const open = List.empty<Expr>();
  for (let i = 1; i < spine.levels.size(); i++) {
    const kind = spine.levels.get(i).kind;
    if (kind === "rightOperand" || kind === "prefixOperand") open.push(spine.levels.get(i - 1).node);
  }
  if (spine.leaf.kind === "hole" && spine.leaf.parent !== undefined) open.push(spine.leaf.parent);
  return open.asReadonly();
}

/**
 * The argument values of `spine` a placed tile can change: the value each
 * `argumentValue` level holds, the last value of its open call, which an
 * accessor or an operator can extend. Every other argument value of the parse
 * is closed: a later tile of its call ends it.
 */
function openArgumentValuesOf(spine: AppendSpine): ReadonlyList<Expr> {
  const open = List.empty<Expr>();
  for (let i = 0; i < spine.levels.size(); i++) {
    const level = spine.levels.get(i);
    if (level.kind === "argumentValue") open.push(level.node);
  }
  return open.asReadonly();
}

/**
 * The type the argument filling slot `slotId` of `call` declares: the data
 * type of the slot's parameter tile in `catalogs`, as the slot check reads it,
 * or undefined when the slot is not a declared argument or its tile is not a
 * registered parameter.
 */
function declaredArgumentType(
  call: ActuatorExpr | SensorExpr,
  slotId: number,
  catalogs: ReadonlyList<ITileCatalog>
): TypeId | undefined {
  const slotDef = call.tileDef.action.callDef.argSlots.get(slotId);
  if (slotDef === undefined || !isDeclaredArgSlot(slotDef)) return undefined;
  const tileDef = findTileInCatalogs(slotDef.argSpec.tileId, catalogs);
  return tileDef?.kind === "parameter" ? (tileDef as BrainTileParameterDef).dataType : undefined;
}

/**
 * Whether `expr`, read with `spine`, its append spine, holds a problem the
 * typing rule shows and no placed tile mends, each operand and value typed by
 * `checkedTypeOf`: an infix operator whose left operand has a type over which
 * no right operand makes it resolve (`resolvesOverLeftOperand`); a closed
 * operator expression (see `openOperationsOf`) whose operands each have a type
 * and over which its operator does not resolve (`resolveBinaryOperator`,
 * `resolveUnaryOperator`); or a closed argument value (see
 * `openArgumentValuesOf`) other than the nil literal whose type the argument's
 * declared type in `catalogs` does not fit (`fitValueToTarget`). The walk
 * visits what `holdsUnmendableProblem` visits.
 */
function holdsUnmendableTypingProblem(
  expr: Expr,
  spine: AppendSpine,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry
): boolean {
  const open = openOperationsOf(spine);
  const openValues = openArgumentValuesOf(spine);
  const typeOf = (operand: Expr) => checkedTypeOf(operand, conversions, types);
  const unfitting = (call: ActuatorExpr | SensorExpr, slotId: number, value: Expr): boolean => {
    if (openValues.contains(value) || isNilLiteralExpr(value, types)) return false;
    const valueType = typeOf(value);
    const argumentType = declaredArgumentType(call, slotId, catalogs);
    if (valueType === undefined || argumentType === undefined) return false;
    return fitValueToTarget(valueType, argumentType, conversions) === undefined;
  };
  const holds = (node: Expr): boolean => {
    switch (node.kind) {
      case "binaryOp": {
        const op = node.operator.op;
        const leftType = typeOf(node.left);
        if (leftType !== undefined && !resolvesOverLeftOperand(op, leftType, conversions)) return true;
        const rightType = open.contains(node) ? undefined : typeOf(node.right);
        if (leftType !== undefined && rightType !== undefined) {
          if (resolveBinaryOperator(op, leftType, rightType, conversions) === undefined) return true;
        }
        return holds(node.left) || holds(node.right);
      }
      case "unaryOp": {
        const operandType = open.contains(node) ? undefined : typeOf(node.operand);
        if (
          operandType !== undefined &&
          resolveUnaryOperator(node.operator.op, operandType, conversions) === undefined
        ) {
          return true;
        }
        return holds(node.operand);
      }
      case "assignment":
        return holds(node.target) || holds(node.value);
      case "parameter":
        return node.value !== undefined && holds(node.value);
      case "fieldAccess":
        return holds(node.object);
      case "sensor":
      case "actuator":
        for (let i = 0; i < node.anons.size(); i++) {
          const anon = node.anons.get(i);
          if (unfitting(node, anon.slotId, anon.expr)) return true;
        }
        for (let i = 0; i < node.parameters.size(); i++) {
          const word = node.parameters.get(i);
          if (word.expr.kind === "parameter" && word.expr.value !== undefined) {
            if (unfitting(node, word.slotId, word.expr.value)) return true;
          }
        }
        for (const args of [node.anons, node.parameters, node.modifiers]) {
          for (let i = 0; i < args.size(); i++) {
            if (holds(args.get(i).expr)) return true;
          }
        }
        return false;
      default:
        return false;
    }
  };
  return holds(expr);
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
 * Whether a value of `valueType` standing where `accepted` says waits for an
 * accessor: it is a struct that is not accepted there (see `acceptedWhereStanding`).
 */
function awaitsAccessor(
  valueType: TypeId | undefined,
  accepted: AcceptedTypes,
  types: ITypeRegistry,
  conversions: IConversionRegistry
): boolean {
  if (valueType === undefined || types.get(valueType)?.coreType !== NativeType.Struct) return false;
  return !acceptedWhereStanding(valueType, accepted, conversions);
}

/**
 * Whether a complete value of `valueType` is accepted where `accepted` says it
 * stands: under prefix operators, when each takes it and their outermost
 * result fits one of the accepted types, or any result when `types` is
 * undefined (see `classifyUnderPrefix`); else when no type, or an empty list,
 * is given, or it fits one of them as it is or by a conversion (see
 * `fitWhereStanding`).
 */
function acceptedWhereStanding(valueType: TypeId, accepted: AcceptedTypes, conversions: IConversionRegistry): boolean {
  const acceptedTypes = accepted.types;
  const underPrefix = accepted.underPrefix;
  if (underPrefix.size() > 0) {
    const fits = (expectedType: TypeId | undefined) =>
      classifyUnderPrefix(valueType, underPrefix, expectedType, conversions, accepted.asOperand) !== undefined;
    if (acceptedTypes === undefined) return fits(undefined);
    for (let i = 0; i < acceptedTypes.size(); i++) {
      if (fits(acceptedTypes.get(i))) return true;
    }
    return false;
  }
  if (acceptedTypes === undefined || acceptedTypes.size() === 0) return true;
  for (let i = 0; i < acceptedTypes.size(); i++) {
    if (fitWhereStanding(valueType, acceptedTypes.get(i), conversions, accepted.asOperand) !== undefined) return true;
  }
  return false;
}

/**
 * Whether the complete value of `actionExpr` that stands on the append spine
 * (one of `openValues`, see `openArgumentValuesOf`) waits for an accessor
 * where it stands (see `awaitsAccessor`, with the types `argumentSlotTypes`
 * gives), such as `[me] [position]` in a Number slot, which awaits `[x]`. A
 * value in an argument that takes every value never waits.
 */
function hasStructValuePendingAccessor(
  actionExpr: ActuatorExpr | SensorExpr,
  openValues: ReadonlyList<Expr>,
  catalogs: ReadonlyList<ITileCatalog>,
  types: ITypeRegistry,
  conversions: IConversionRegistry
): boolean {
  const pending = (value: Expr | undefined) =>
    value !== undefined &&
    openValues.contains(value) &&
    isCompleteValueExpr(value) &&
    awaitsAccessor(
      valueTypeOf(value, conversions, types),
      { types: argumentSlotTypes(actionExpr, value, catalogs), asOperand: false, underPrefix: kNoPrefixOperators },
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
 * The expected type of the missing operand of the incomplete expression
 * `expr`, found by walking to its incomplete tail through right operands,
 * prefix operands and assignment values: the target's type for an
 * assignment's value (`[$numVar] [=] _` -> Number), the right-operand type of
 * an infix operator (see `rightOperandType`), nil when only an overload taking
 * nil on the right takes the left operand's type. Under prefix operators it is
 * what it is for their outermost expression: undefined at the start of a
 * value. In the value of an assignment whose target takes every value (see
 * `takesEveryValue`), an operand under an operator is typed by the operator.
 */
function incompleteExprExpectedType(
  expr: Expr,
  conversions: IConversionRegistry,
  types: ITypeRegistry
): TypeId | undefined {
  switch (expr.kind) {
    case "assignment": {
      const targetType = assignmentTargetType(expr.target);
      const valueMissing = expr.value.kind === "empty" || expr.value.kind === "errorExpr";
      if (targetType !== undefined && takesEveryValue(targetType) && !valueMissing) {
        return incompleteExprExpectedType(expr.value, conversions, types);
      }
      return targetType;
    }
    case "binaryOp":
      // Walk to the incomplete tail
      if (!isCompleteValueExpr(expr.right)) {
        // First try to determine the expected type from the nested incomplete expression
        const nestedType = incompleteExprExpectedType(expr.right, conversions, types);
        if (nestedType !== undefined) return nestedType;

        // If the nested expression couldn't determine a type (e.g., it's an errorExpr),
        // infer it from this operator's overloads and the LHS type. For example,
        // ["hello"] [!=] _ -> LHS is String, != has overload (String, String) ->
        // Boolean, so the expected RHS type is String. An overload taking nil
        // on the right counts only where no other overload takes the LHS type:
        // the type is then nil, which the nil literal alone has.
        return rightOperandType(expr, conversions, types, true) ?? rightOperandType(expr, conversions, types, false);
      }
      return undefined;
    case "unaryOp":
      if (!isCompleteValueExpr(expr.operand)) {
        return incompleteExprExpectedType(expr.operand, conversions, types);
      }
      return undefined;
    default:
      return undefined;
  }
}

/**
 * Whether the infix operator `operator` has an overload taking `leftType`
 * exactly as its left operand and nil as its right. False when `leftType` is
 * undefined.
 */
function operatorTakesNilOnRight(operator: BrainTileOperatorDef, leftType: TypeId | undefined): boolean {
  return leftType !== undefined && operator.op.get([leftType, CoreTypeIds.Nil]) !== undefined;
}

/**
 * Whether the missing operand of the incomplete expression `expr` takes the
 * nil literal: it is the value of an assignment, whatever the target, or the
 * right operand of an infix operator with an overload taking the left
 * operand's type (see `valueTypeOf`) with nil on the right, as equal-to has
 * after a number. Walks to the incomplete tail through right operands, prefix
 * operands and assignment values.
 */
function missingOperandTakesNil(expr: Expr, conversions: IConversionRegistry, types: ITypeRegistry): boolean {
  switch (expr.kind) {
    case "binaryOp": {
      if (isCompleteValueExpr(expr.right)) return false;
      if (expr.right.kind !== "empty" && expr.right.kind !== "errorExpr") {
        return missingOperandTakesNil(expr.right, conversions, types);
      }
      return operatorTakesNilOnRight(expr.operator, valueTypeOf(expr.left, conversions, types));
    }
    case "unaryOp":
      return !isCompleteValueExpr(expr.operand) && missingOperandTakesNil(expr.operand, conversions, types);
    case "assignment":
      if (isCompleteValueExpr(expr.value)) return false;
      if (expr.value.kind === "empty" || expr.value.kind === "errorExpr") return true;
      return missingOperandTakesNil(expr.value, conversions, types);
    default:
      return false;
  }
}

/**
 * The type the right operand of `expr` must have. For `and` and `or` whose
 * left operand's type (see `valueTypeOf`) resolves with a right operand of the
 * type each operand converts to (`shortCircuitOperandType`,
 * `resolveBinaryOperator`), that type. Else read from the overloads of its
 * operator that take the left operand's type exactly as their first operand:
 * the one right-operand type they share. Undefined when the left operand has
 * no type, when no overload takes it, or when they disagree. With `skipNil`,
 * an overload taking nil on the right does not count.
 */
function rightOperandType(
  expr: BinaryOpExpr,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  skipNil: boolean
): TypeId | undefined {
  const leftType = valueTypeOf(expr.left, conversions, types);
  if (!leftType) return undefined;
  const operandType = shortCircuitOperandType(expr.operator.op);
  if (operandType !== undefined && resolveBinaryOperator(expr.operator.op, leftType, operandType, conversions)) {
    return operandType;
  }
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

// ---- Rule Context ----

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
 * Suggests the tiles of `catalogs` valid after the tiles `context` describes,
 * split into exact and conversion-based matches: every expression start after
 * no tiles or opening parentheses alone, else what `suggestAppendTiles` finds.
 * Nothing is offered where no placed tile mends those tiles: a call none can
 * complete, the side's surplus, an error node other than the missing operand,
 * an assignment in an argument value, a problem the typing rule shows
 * (`holdsUnmendableTypingProblem`), or a call whose struct result no later
 * tile can read. Tiles are offered after an unclosed group that a further
 * argument of its call follows, a problem the parse tree does not show.
 */
export function suggestTiles(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  services: BrainServices
): TileSuggestionResult {
  const { conversions } = services.shared;
  const { types } = services.runtime;
  const result: TileSuggestionResult = {
    exact: List.empty(),
    withConversion: List.empty(),
  };

  // The WHEN-result type available at this insertion point gates tiles that
  // declare `consumesWhenResult()`; a tile requiring an unavailable type is not
  // offered.
  const availableWhenResult = availableWhenResultType(context.ruleDef, context.ruleSide, conversions, types);

  // The providers a tile placed here sees gate the tiles that need one.
  const providersSeen = providerGateAt(context, conversions, types);

  const expr: Expr = context.expr ?? { nodeId: 0, kind: "empty" };
  if (expr.kind === "empty") {
    suggestExpressionTiles(context, providersSeen, catalogs, conversions, types, availableWhenResult, result);
    return result;
  }
  // Nothing is offered past a problem the parse tree shows, a call no placed
  // tile completes, or the side's surplus. Once the tree holds no error node
  // but the missing operand, the spine is read, and a problem the typing rule
  // shows also leaves nothing to offer.
  const sideEnd = expr.parenGroup === "closed" ? undefined : expr.span.to;
  if (
    context.holdsSecondExpr === true ||
    holdsUnmendableProblem(expr, sideEnd, false) ||
    holdsStrandedIncompleteCall(expr, sideEnd)
  ) {
    return result;
  }
  const spine = buildAppendSpine(expr);
  if (holdsUnmendableTypingProblem(expr, spine, catalogs, conversions, types)) return result;
  // An error node left standing is the missing operand of the innermost of
  // the opening parentheses that are the only tiles.
  if (expr.kind === "errorExpr") {
    suggestExpressionTiles(context, providersSeen, catalogs, conversions, types, availableWhenResult, result);
    return result;
  }
  suggestAppendTiles(expr, spine, {
    context,
    providersSeen,
    catalogs,
    conversions,
    types,
    availableWhenResult,
    result,
  });
  return result;
}

// ---- Append Position ----

/** The context, provider gate, catalogs, registries and result the append-position suggesters share. */
interface AppendEnv {
  readonly context: InsertionContext;
  readonly providersSeen: ProviderGate;
  readonly catalogs: ReadonlyList<ITileCatalog>;
  readonly conversions: IConversionRegistry;
  readonly types: ITypeRegistry;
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
 * value is unfinished, and no value of it in `openValues` is a struct pending
 * its accessor (see `hasStructValuePendingAccessor`).
 */
function callIsComplete(
  call: ActuatorExpr | SensorExpr,
  awaitedWord: ParameterSlotExpr | undefined,
  openValues: ReadonlyList<Expr>,
  env: AppendEnv
): boolean {
  const callDef = call.tileDef.action.callDef;
  return (
    !hasUnfilledRequiredArg(callDef.callSpec, callDef.argSlots, collectFilledSlotIds(call), callDef.callSpec) &&
    !hasParametersNeedingValues(call, awaitedWord) &&
    !hasIncompleteAnonValues(call) &&
    !hasStructValuePendingAccessor(call, openValues, env.catalogs, env.types, env.conversions)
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
 * The value types accepted where an expression stands (see `acceptedTypesAt`).
 * `underPrefix` lists the prefix operators the expression is the operand of,
 * innermost first, with nothing but groups between them; `types` and
 * `asOperand` describe where the outermost of them stands, or the expression
 * itself when it stands under none. `types` is undefined when nothing
 * restricts it. `asOperand` tells whether it stands as an operator's operand
 * rather than as the whole value of an argument or of an assignment, or of a
 * group that is (see `fitWhereStanding`).
 */
interface AcceptedTypes {
  readonly types: ReadonlyList<TypeId> | undefined;
  readonly asOperand: boolean;
  readonly underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>;
}

/** What is accepted where nothing restricts an expression. */
const kNothingRestricts: AcceptedTypes = { types: undefined, asOperand: false, underPrefix: kNoPrefixOperators };

/**
 * What is accepted where an expression ending at the append position stands,
 * when it is the node of the level at index `from` of `spine`, or the operand
 * of the prefix operators `inner` (innermost first) there: the prefix
 * operators it stands under, `inner` and then those of the prefix operand
 * levels out to the first standing level; and there, where the outermost of
 * them stands, the types of the argument slot holding it, the right-operand
 * type of the infix operator whose right operand it is (see
 * `rightOperandType`; an overload taking nil on the right counts for the nil
 * literal alone), or the type of the assignment target it is the value of.
 * Undefined types at the side's expression, or for an open right operand.
 */
function acceptedTypesAt(
  spine: AppendSpine,
  from: number,
  env: AppendEnv,
  inner: ReadonlyList<IReadOnlyRegisteredOperator> = kNoPrefixOperators
): AcceptedTypes {
  const standing = enclosingLevel(spine, from, kStandingLevelKinds);
  const standingAt = standing !== undefined ? spine.levels.indexOf(standing) : -1;
  // A prefix operand level's node is the operand of the prefix operator its outer level holds.
  const underPrefix = List.from(inner.toArray());
  let outerAt = from;
  for (let i = from; i > standingAt && i > 0; i--) {
    const operation = spine.levels.get(i - 1).node;
    if (spine.levels.get(i).kind === "prefixOperand" && operation.kind === "unaryOp") {
      underPrefix.push(operation.operator.op);
      outerAt = i - 1;
    }
  }
  if (standing === undefined) return { types: undefined, asOperand: false, underPrefix };
  const asOperand = !isWholeValueOf(spine, standingAt, outerAt);
  if (standing.kind === "argumentValue" && standing.owner !== undefined) {
    const argTypes = argumentSlotTypes(standing.owner.call, standing.node, env.catalogs);
    return { types: argTypes, asOperand, underPrefix };
  }
  const parent = standingAt > 0 ? spine.levels.get(standingAt - 1).node : undefined;
  if (standing.kind === "rightOperand" && parent?.kind === "binaryOp") {
    const takesNil = isNilLiteralExpr(standing.node, env.types);
    const rhsType = rightOperandType(parent, env.conversions, env.types, !takesNil);
    return { types: rhsType !== undefined ? List.from([rhsType]) : undefined, asOperand: true, underPrefix };
  }
  if (standing.kind === "assignedValue" && parent?.kind === "assignment") {
    const targetType = assignmentTargetType(parent.target);
    return { types: targetType !== undefined ? List.from([targetType]) : undefined, asOperand, underPrefix };
  }
  return { types: undefined, asOperand: false, underPrefix };
}

/**
 * Suggests the tiles that start the operand missing at the append position,
 * where the leaf of `spine` is a hole or an empty open group, typed by the
 * operator expecting it (see `incompleteExprExpectedType`); under prefix
 * operators, by those operators, whose outermost expression stands where that
 * type is expected (see `acceptedTypesAt`). In an argument value they are an
 * argument's operand starts (see `suggestOperandStart`); elsewhere the
 * value-producing expression tiles (see `suggestExpressionTiles`),
 * statement-level sensors among them directly under a prefix operator. The
 * nil literal joins where `missingOperandTakesNil` holds, and in an empty
 * group that is an argument's whole value.
 */
function suggestMissingOperand(spine: AppendSpine, env: AppendEnv): void {
  const leaf = spine.leaf;
  if (leaf.kind !== "hole" && leaf.kind !== "emptyGroup") return;
  const { context, providersSeen, catalogs, conversions, types, availableWhenResult, result } = env;
  const leafAt = spine.levels.indexOf(leaf.level);
  const region = enclosingLevel(spine, leafAt, kValueRegionKinds);
  if (region === undefined) return;
  const expectedType = incompleteExprExpectedType(region.node, conversions, types);
  const takesNil = missingOperandTakesNil(region.node, conversions, types);
  // The prefix operators the operand stands under, with nothing but groups
  // between them, and where the outermost of them stands; an infix operator's
  // right operand and an assignment's value stand under none.
  const parent = leaf.kind === "hole" ? leaf.parent : undefined;
  const prefixed =
    parent === undefined || parent.kind === "unaryOp"
      ? acceptedTypesAt(spine, leafAt, env, parent !== undefined ? List.from([parent.operator.op]) : undefined)
      : kNothingRestricts;
  const underPrefix = prefixed.underPrefix;
  const readsPlaced = placedValueReading(missingOperandStart(spine, leaf), spine, env);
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
      underPrefix.size() > 0 ? prefixed.asOperand : !wholeValue,
      true,
      takesNil || (leaf.kind === "emptyGroup" && region.node === leaf.level.node),
      context.ruleSide,
      catalogs,
      conversions,
      types,
      availableWhenResult,
      hasPrecedingSiblingRule(context.ruleDef),
      result,
      providersSeen,
      underPrefix,
      readsPlaced
    );
    return;
  }
  // Elsewhere it takes the operator's type, or else `context.expectedType`.
  const assignedValue = enclosingLevel(spine, leafAt, kAssignedValueKinds);
  const wholeAssignedValue =
    leaf.kind === "hole"
      ? leaf.parent?.kind === "assignment"
      : assignedValue !== undefined && isWholeValueOf(spine, spine.levels.indexOf(assignedValue), leafAt);
  const ctx: InsertionContext = expectedType !== undefined ? { ...context, expectedType } : context;
  suggestExpressionTiles(
    ctx,
    providersSeen,
    catalogs,
    conversions,
    types,
    availableWhenResult,
    result,
    true,
    parent?.kind === "unaryOp",
    underPrefix.size() > 0 ? prefixed.asOperand : !wholeAssignedValue,
    underPrefix,
    readsPlaced
  );
  if (takesNil) suggestNilLiteral(context.ruleSide, catalogs, result);
}

/**
 * Suggests the tiles valid after `expr`, the side's first expression with no
 * error node but the missing operand, read from `spine`, its append spine: none
 * while an open call's struct result waits for an accessor no later tile can
 * make readable (`resultStaysReadable`); else a missing operand's start; a lone
 * parameter word's value; for a value or call result waiting for an accessor
 * (`awaitsAccessor`), only its accessors, the infix operators that read it
 * (`infixOperatorsReading`) and what may stand before them; otherwise the open
 * calls' words and bare value up to the first one that is incomplete
 * (`callIsComplete`) or whose result waits for an accessor, the infix operators
 * an enclosing expression takes, accessors, close paren.
 */
function suggestAppendTiles(expr: Expr, spine: AppendSpine, env: AppendEnv): void {
  const { context, providersSeen, catalogs, conversions, types, availableWhenResult, result } = env;
  const leaf = spine.leaf;

  // The parameter word lone at the end of the innermost call, whose value an operand appended here starts.
  const word = leaf.kind === "callEnd" ? leaf.word : undefined;
  const awaitedWordOf = (call: ActuatorExpr | SensorExpr) =>
    leaf.kind === "callEnd" && leaf.call.call === call ? word : undefined;
  const openValues = openArgumentValuesOf(spine);
  const isComplete = (call: ActuatorExpr | SensorExpr) => callIsComplete(call, awaitedWordOf(call), openValues, env);
  const resultAwaitsAccessor = (open: OpenCall) =>
    awaitsAccessor(
      valueTypeOf(open.call, conversions, types),
      acceptedTypesAt(spine, spine.levels.indexOf(open.enclosing), env),
      types,
      conversions
    );
  // The walk over the open calls goes on past `open`, to the calls enclosing it
  // and the closing parenthesis of its group, when `open` is complete and its
  // result does not wait for an accessor where it stands, or `open` is the whole
  // content of an unclosed group, which can close before the accessor. A tile of
  // an enclosing call, or a closing parenthesis around more than the call, would
  // end a waiting result unread.
  const walksPast = (open: OpenCall) =>
    isComplete(open.call) && (open.enclosing.kind === "group" || !resultAwaitsAccessor(open));

  // An open call whose struct result waits for an accessor takes a tile into its
  // arguments only while some later tile can make that result readable. Right
  // after its own last tile, with the call complete, its accessors read the result.
  for (let i = 0; i < spine.calls.size(); i++) {
    const open = spine.calls.get(i);
    const readsResultNext = leaf.kind === "callEnd" && leaf.call === open && isComplete(open.call);
    if (readsResultNext || !resultAwaitsAccessor(open)) continue;
    if (!resultStaysReadable(open, availableSlotsOf(open.call), spine, env)) return;
  }

  if (leaf.kind !== "callEnd" && leaf.kind !== "value") {
    suggestMissingOperand(spine, env);
    return;
  }
  const hasPrecedingSibling = hasPrecedingSiblingRule(context.ruleDef);
  // Suggests the tiles that start a value of the open call `owner`: its bare value or a parameter's value.
  const operandStart = (argTypes: ReadonlyList<TypeId>, everyValue: boolean, owner: OpenCall) =>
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
      providersSeen,
      kNoPrefixOperators,
      placedValueReading(argumentValueStart(spine, owner), spine, env)
    );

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
  const primaryType = primary !== undefined ? valueTypeOf(primary, conversions, types) : undefined;
  const accepted = primary !== undefined ? acceptedTypesAt(spine, primaryAt, env) : kNothingRestricts;
  // A value or call result that waits for an accessor where it stands takes its
  // accessors, restricted to the accepted types, and the infix operators that
  // read it as their own left operand with an accepted result, and only the
  // tiles that may stand before them: the close paren, and the innermost call's
  // own argument tiles.
  if (primary !== undefined && primaryType !== undefined && awaitsAccessor(primaryType, accepted, types, conversions)) {
    const offeredBefore = result.exact.size() + result.withConversion.size();
    suggestAccessorTiles(context, providersSeen, catalogs, types, conversions, result, primaryType, accepted);
    const reading = infixOperatorsReading(spine, primary, primaryType, accepted, env);
    suggestInfixOperators(context, providersSeen, catalogs, conversions, types, result, (op) =>
      reading.contains(op) ? primary : undefined
    );
    // With no accessor or infix operator reading the expression, nothing is offered.
    if (result.exact.size() + result.withConversion.size() > offeredBefore) {
      // An unclosed group holding exactly the waiting expression can close before the accessor.
      const grouped =
        leaf.kind === "value"
          ? leaf.level.kind === "group" && leaf.level.node === leaf.expr
          : leaf.call.enclosing.kind === "group";
      if (grouped) suggestCloseParenIfNeeded(context, catalogs, result);
      if (leaf.kind === "callEnd") {
        suggestArgumentsBeforeAccessor(leaf.call, word, spine, env, operandStart);
      }
      dedupeSuggestions(result);
    }
    return;
  }

  // A parameter word lone at the end takes its value; with `optionalValue`, also
  // what follows a complete call, except a bare value.
  if (leaf.kind === "callEnd" && word !== undefined) {
    const wordTypes = List.from([word.expr.tileDef.dataType]);
    operandStart(wordTypes, oneTakesEveryValue(wordTypes), leaf.call);
    if (!declaresOptionalValue(leaf.call.call, word.slotId)) return;
  }

  // The argument words of each open call inside the innermost unclosed group,
  // innermost first, each by its own spec and fills, up to the first call the
  // walk does not go past; that call's own words unless a value of it is pending.
  const segment = segmentCalls(spine);
  for (let i = segment.size() - 1; i >= 0; i--) {
    const call = segment.get(i).call;
    const wordsPending =
      hasParametersNeedingValues(call, awaitedWordOf(call)) ||
      hasIncompleteAnonValues(call) ||
      hasStructValuePendingAccessor(call, openValues, catalogs, types, conversions);
    if (!wordsPending) suggestCallWords(availableSlotsOf(call), true, catalogs, providersSeen, result);
    if (!walksPast(segment.get(i))) break;
  }

  // A bare value, nil included, for the innermost call with an available
  // anonymous slot, typed by its anonymous slots, when the walk goes past every call inside it.
  if (word === undefined) {
    for (let i = segment.size() - 1; i >= 0; i--) {
      const call = segment.get(i).call;
      const slots = availableSlotsOf(call);
      const bareTypes = anonymousSlotTypes(slots, catalogs);
      if (bareTypes.size() > 0) {
        operandStart(bareTypes, bareValueTakesEveryValue(call, slots, catalogs), segment.get(i));
        break;
      }
      if (!walksPast(segment.get(i))) break;
    }
  }

  // Each infix operator an enclosing expression takes, typed by the expression
  // it binds to, when every call it ends is complete and none it ends but its
  // left operand leaves a result waiting for an accessor where it stands (see
  // `awaitsAccessor`), which no accessor can then follow; the assignment
  // operator only where that expression stands outside every argument value.
  suggestInfixOperators(context, providersSeen, catalogs, conversions, types, result, (op) => {
    const binding = infixBinding(spine, op);
    if (binding === undefined) return undefined;
    for (let i = 0; i < binding.closes.size(); i++) {
      const closed = binding.closes.get(i);
      if (!isComplete(closed.call)) return undefined;
      if (closed.call !== binding.level.node && resultAwaitsAccessor(closed)) return undefined;
    }
    if (op.op.id === CoreOpId.Assign && insideArgumentValue(spine, binding.level)) return undefined;
    return binding.level.node;
  });

  // The accessors of the value, or of the innermost call's result when that call
  // is complete and an enclosing expression takes it, restricted to the accepted types.
  if (primary !== undefined) {
    suggestAccessorTiles(context, providersSeen, catalogs, types, conversions, result, primaryType, accepted);
  }

  // The close paren when the walk goes past every call inside the open group, or
  // when `expr` is a closed group with `context.unclosedParenDepth` above 0.
  let walksPastSegment = true;
  for (let i = 0; i < segment.size(); i++) {
    if (!walksPast(segment.get(i))) walksPastSegment = false;
  }
  if (spine.groupBarrier >= 0 ? walksPastSegment : expr.parenGroup === "closed") {
    suggestCloseParenIfNeeded(context, catalogs, result);
  }
  dedupeSuggestions(result);
}

/**
 * Whether a tile after `open`, an open call on `spine` whose result waits for
 * an accessor, can make that result readable, given `slots`, the argument
 * slots available to the call (see `availableSlotsOf`): the call is the whole
 * content of an unclosed group, which can close before the accessor; one of
 * `slots` is a word the call can end with, a modifier or the word of a
 * parameter that declares `optionalValue`, after which an accessor reads the
 * call's result; or an infix operator the picker offers there takes the call
 * as its own left operand, with a result accepted where the call stands (see
 * `infixReadsCallResult`).
 */
function resultStaysReadable(
  open: OpenCall,
  slots: ReadonlyList<BrainActionDeclaredArgSlot>,
  spine: AppendSpine,
  env: AppendEnv
): boolean {
  if (open.enclosing.kind === "group") return true;
  for (let i = 0; i < slots.size(); i++) {
    const slot = slots.get(i);
    if (slot.argSpec.optionalValue === true) return true;
    if (findTileInCatalogs(slot.argSpec.tileId, env.catalogs)?.kind === "modifier") return true;
  }
  return infixReadsCallResult(open, spine, acceptedTypesAt(spine, spine.levels.indexOf(open.enclosing), env), env);
}

/** An argument value with no tile placed: the one a call's next tiles start. */
const kUnplacedValue: Expr = { nodeId: 0, kind: "empty" };

/**
 * Whether some infix operator reads the result of `open`, an open call on
 * `spine` standing where `accepted` says (see `infixOperatorsReading`), once
 * the call's last argument value is complete. That value stands at the
 * argument value level the call owns on `spine`, or at the one its next value
 * opens (see `spineWithValueAt`).
 */
function infixReadsCallResult(open: OpenCall, spine: AppendSpine, accepted: AcceptedTypes, env: AppendEnv): boolean {
  const resultType = valueTypeOf(open.call, env.conversions, env.types);
  if (resultType === undefined) return false;
  const enclosingAt = spine.levels.indexOf(open.enclosing);
  const owned = enclosingAt + 1 < spine.levels.size() ? spine.levels.get(enclosingAt + 1) : undefined;
  const valueLevel = owned !== undefined && owned.owner === open ? owned : argumentValueLevel(open, kUnplacedValue);
  const calls = spine.calls.slice(0, spine.calls.indexOf(open) + 1);
  const afterValue = spineWithValueAt(spine, enclosingAt, valueLevel, calls);
  return infixOperatorsReading(afterValue, open.call, resultType, accepted, env).size() > 0;
}

/**
 * The append spine with a complete value standing at `level`, directly inside
 * the level at index `at` of `spine` (-1 when `level` is the root): the levels
 * of `spine` out to `at`, then `level`, whose node is the value and the leaf,
 * and `calls` open around it.
 */
function spineWithValueAt(
  spine: AppendSpine,
  at: number,
  level: SpineLevel,
  calls: ReadonlyList<OpenCall>
): AppendSpine {
  const levels = List.from(spine.levels.slice(0, at + 1).toArray());
  levels.push(level);
  let groupBarrier = -1;
  for (let i = 0; i < levels.size(); i++) {
    if (levels.get(i).kind === "group") groupBarrier = i;
  }
  return { levels, calls, leaf: { kind: "value", level, expr: level.node }, groupBarrier };
}

/**
 * Where a value starting at the append position stands once placed: directly
 * inside the level at index `at` of the spine, at the level `levelOf` gives
 * its node, with the calls `calls` open around it. Build it with
 * `missingOperandStart` or `argumentValueStart`.
 */
interface ValueStart {
  readonly at: number;
  readonly levelOf: (node: Expr) => SpineLevel;
  readonly calls: ReadonlyList<OpenCall>;
}

/**
 * Where the operand missing at `leaf`, the leaf of `spine`, stands once placed:
 * as the operand of the hole's operator (see `operandLevel`), or in place of
 * the node of the leaf's level.
 */
function missingOperandStart(
  spine: AppendSpine,
  leaf: Extract<SpineLeaf, { kind: "hole" | "emptyGroup" }>
): ValueStart {
  const leafAt = spine.levels.indexOf(leaf.level);
  const parent = leaf.kind === "hole" ? leaf.parent : undefined;
  return parent !== undefined
    ? { at: leafAt, levelOf: (node) => operandLevel(parent, node, leaf.level.mode), calls: spine.calls }
    : { at: leafAt - 1, levelOf: (node) => ({ ...leaf.level, node }), calls: spine.calls };
}

/** Where a value of the open call `call` on `spine`, its bare value or a parameter's value, starts. */
function argumentValueStart(spine: AppendSpine, call: OpenCall): ValueStart {
  return {
    at: spine.levels.indexOf(call.enclosing),
    levelOf: (node) => argumentValueLevel(call, node),
    calls: spine.calls.slice(0, spine.calls.indexOf(call) + 1),
  };
}

/**
 * Whether an infix operator reads a value tile placed where a value starts,
 * standing where `accepted` says; see `placedValueReading`.
 */
type PlacedValueReading = (tileDef: IBrainTileDef) => OperatorReadingAt;

/**
 * Whether an infix operator reads a struct value tile placed at `start` on
 * `spine`, standing where `accepted` says: `infixOperatorsReading` asked on the
 * spine as it stands with the tile placed (see `spineWithValueAt`). A sensor
 * tile is asked as the picker asks once it is placed: right after it when it is complete alone, else once its last
 * argument value is complete (`infixReadsCallResult`). False for a tile whose
 * type is not a struct.
 */
function placedValueReading(start: ValueStart, spine: AppendSpine, env: AppendEnv): PlacedValueReading {
  return (tileDef) => (accepted) => {
    const valueType = getTileOutputType(tileDef);
    if (valueType === undefined || env.types.get(valueType)?.coreType !== NativeType.Struct) return false;
    const node: Expr =
      tileDef.kind === "sensor"
        ? {
            nodeId: 0,
            kind: "sensor",
            tileDef: tileDef as BrainTileSensorDef,
            anons: List.empty(),
            parameters: List.empty(),
            modifiers: List.empty(),
            span: { from: 0, to: 0 },
          }
        : { nodeId: 0, kind: "empty" };
    const level = start.levelOf(node);
    if (node.kind !== "sensor" || callIsComplete(node, undefined, List.empty<Expr>(), env)) {
      const withValue = spineWithValueAt(spine, start.at, level, start.calls);
      return infixOperatorsReading(withValue, node, valueType, accepted, env).size() > 0;
    }
    const open = openCallAt(node, level);
    const calls = List.from(start.calls.toArray());
    calls.push(open);
    return infixReadsCallResult(open, spineWithValueAt(spine, start.at, level, calls), accepted, env);
  };
}

/**
 * The placement-valid infix operators of the catalogs that read `primary`, a
 * complete value or call result of `primaryType` standing where `accepted`
 * says, appended at the position of `spine`: each takes `primary` as its own
 * left operand (`infixBinding`), is one the picker offers over `primaryType`
 * (`operatorHasFirstOperandOverload`, the test of `suggestInfixOperators`),
 * and resolves over it to a result accepted there (see
 * `resolvesToResultAccepted`).
 */
function infixOperatorsReading(
  spine: AppendSpine,
  primary: Expr,
  primaryType: TypeId,
  accepted: AcceptedTypes,
  env: AppendEnv
): ReadonlyList<BrainTileOperatorDef> {
  const reading = List.empty<BrainTileOperatorDef>();
  for (let ci = 0; ci < env.catalogs.size(); ci++) {
    const allTiles = env.catalogs.get(ci).getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);
      if (tileDef.hidden || tileDef.deprecated || tileDef.kind !== "operator") continue;
      const opDef = tileDef as BrainTileOperatorDef;
      if (opDef.op.parse.fixity !== "infix" || !isPlacementValid(tileDef, env.context.ruleSide)) continue;
      if (infixBinding(spine, opDef)?.level.node !== primary) continue;
      if (!operatorHasFirstOperandOverload(opDef, primaryType)) continue;
      if (resolvesToResultAccepted(opDef.op, primaryType, accepted, env)) reading.push(opDef);
    }
  }
  return reading.asReadonly();
}

/**
 * Whether some right operand makes infix operator `op` resolve over a left
 * operand of `leftType` (`resolveBinaryOperator`, trying the right operand
 * types of its overloads, as `resolvesOverLeftOperand` does) to an overload
 * whose result is accepted where `accepted` says the value stands, as a value
 * of its type is (see `acceptedWhereStanding`).
 */
function resolvesToResultAccepted(
  op: IReadOnlyRegisteredOperator,
  leftType: TypeId,
  accepted: AcceptedTypes,
  env: AppendEnv
): boolean {
  const overloads = op.overloads();
  for (let i = 0; i < overloads.size(); i++) {
    const rightType = overloads.get(i).argTypes[1];
    if (rightType === undefined) continue;
    const typing = resolveBinaryOperator(op, leftType, rightType, env.conversions);
    if (typing !== undefined && acceptedWhereStanding(typing.overload.resultType, accepted, env.conversions)) {
      return true;
    }
  }
  return false;
}

/**
 * Suggests the remaining argument tiles of `open`, the innermost open call on
 * `spine`, whose result waits for an accessor at the append position, when a
 * later tile can make that result readable (see `resultStaysReadable`). The
 * tiles are its words and a value: that of `word`, the call's lone parameter
 * word at the position, or else its bare value (see `suggestOperand`).
 */
function suggestArgumentsBeforeAccessor(
  open: OpenCall,
  word: ParameterSlotExpr | undefined,
  spine: AppendSpine,
  env: AppendEnv,
  suggestOperand: (argTypes: ReadonlyList<TypeId>, everyValue: boolean, owner: OpenCall) => void
): void {
  const { catalogs, providersSeen, result } = env;
  const slots = availableSlotsOf(open.call);
  if (!resultStaysReadable(open, slots, spine, env)) return;
  suggestCallWords(slots, true, catalogs, providersSeen, result);
  const bareTypes = anonymousSlotTypes(slots, catalogs);
  if (word !== undefined) {
    const wordTypes = List.from([word.expr.tileDef.dataType]);
    suggestOperand(wordTypes, oneTakesEveryValue(wordTypes), open);
  } else if (bareTypes.size() > 0) {
    suggestOperand(bareTypes, bareValueTakesEveryValue(open.call, slots, catalogs), open);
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
 * Suggests tiles for an expression position outside an action call's argument,
 * classified against `context.expectedType` (see `classifyTypeCompatibility`).
 * With `valueOnly`, only value-producing tiles, no actuator and no nil literal;
 * with `allowNonInlineSensors` too, non-inline sensors join, as the parser
 * reads them as a prefix operator's operand. The tiles stand as an operator's
 * operand when `asOperand` is true; under the prefix operators `underPrefix`
 * (innermost first) they are their operand, and `asOperand` and the expected
 * type tell where the outermost of them stands (see `prefixOperatorOffered`).
 * With `readsPlaced`, a struct tile an infix operator reads there is offered
 * too. A tile needing a provider is offered when `providersSeen` passes it.
 */
function suggestExpressionTiles(
  context: InsertionContext,
  providersSeen: ProviderGate,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  availableWhenResult: TypeId | undefined,
  result: TileSuggestionResult,
  valueOnly = false,
  allowNonInlineSensors = false,
  asOperand = false,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator> = kNoPrefixOperators,
  readsPlaced?: PlacedValueReading
): void {
  const seen = new UniqueSet<string>();
  const hasPrecedingSibling = hasPrecedingSiblingRule(context.ruleDef);
  const expectedType = context.expectedType;
  const prefixExpectedTypes = constrainsNothing(expectedType) ? undefined : List.from([expectedType!]);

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
        if (!prefixOperatorOffered(opDef, prefixExpectedTypes, underPrefix, asOperand, conversions)) continue;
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

      // A tile needing a provider is valid only where it sees one.
      if (!providersSeen(tileDef)) continue;

      // A WHEN-result consumer is valid only where its required WHEN result is available.
      if (!whenResultConsumerEligible(tileDef, availableWhenResult, conversions)) continue;

      // A tile reading the rule above it is valid only where there is one.
      if (!precedingSiblingConsumerEligible(tileDef, hasPrecedingSibling)) continue;

      // Deduplicate across catalogs
      if (seen.has(tileDef.tileId)) continue;
      seen.add(tileDef.tileId);

      // Determine type compatibility
      const outputType = getTileOutputType(tileDef);
      const typeResult = classifyTypeCompatibility(
        outputType,
        expectedType,
        conversions,
        catalogs,
        asOperand,
        underPrefix,
        readsPlaced?.(tileDef)
      );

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
 * value, each in `exact` as `Unchecked`. A candidate's left operand is
 * `bindingFor(candidate)`; undefined drops the candidate. When that operand
 * has a type (see `valueTypeOf`), a candidate needs an overload taking it as
 * its first operand (see `operatorHasFirstOperandOverload`). The assignment
 * operator is offered only after an l-value, whatever its type. A tile
 * needing a provider is offered when `providersSeen` passes it.
 */
function suggestInfixOperators(
  context: InsertionContext,
  providersSeen: ProviderGate,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  result: TileSuggestionResult,
  bindingFor: (operator: BrainTileOperatorDef) => Expr | undefined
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

      const left = bindingFor(opDef);
      if (left === undefined) continue;

      // Assignment is gated by the l-value check alone; it never consults
      // operator overloads (the compiler lowers assignment to store
      // instructions for any type).
      if (
        opDef.op.id === CoreOpId.Assign &&
        !((left.kind === "variable" || left.kind === "fieldAccess") && isLValue(left))
      ) {
        continue;
      }

      if (!isPlacementValid(tileDef, context.ruleSide)) continue;

      if (!providersSeen(tileDef)) continue;

      if (seen.has(tileDef.tileId)) continue;
      seen.add(tileDef.tileId);

      const leftType = valueTypeOf(left, conversions, types);
      if (
        leftType !== undefined &&
        opDef.op.id !== CoreOpId.Assign &&
        !operatorHasFirstOperandOverload(opDef, leftType)
      ) {
        continue;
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
 * Suggests the accessor tiles that can follow a complete value expression of
 * the struct type `leftExprType`, those whose `structTypeId` it is: an
 * accessor binds at maximum precedence, like a postfix operator, and reads
 * the named field. `accepted` restricts the field types to those that fit
 * where the value stands (see `AcceptedTypes`, `classifyTypeCompatibility`):
 * through the prefix operators it stands under, and then one of its types
 * when `types` is given (an empty list admits none). A tile needing a provider
 * is offered when `providersSeen` passes it.
 */
function suggestAccessorTiles(
  context: InsertionContext,
  providersSeen: ProviderGate,
  catalogs: ReadonlyList<ITileCatalog>,
  types: ITypeRegistry,
  conversions: IConversionRegistry,
  result: TileSuggestionResult,
  leftExprType: TypeId | undefined,
  accepted: AcceptedTypes
): void {
  if (leftExprType === undefined) return;

  const typeDef = types.get(leftExprType);
  if (!typeDef || typeDef.coreType !== NativeType.Struct) return;

  const { types: acceptedTypes, asOperand, underPrefix } = accepted;
  const fits = (fieldType: TypeId, expectedType: TypeId | undefined) =>
    classifyTypeCompatibility(fieldType, expectedType, conversions, catalogs, asOperand, underPrefix) !== undefined;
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

      // Only an accessor whose field fits where the value stands is offered:
      // through its prefix operators, and then one accepted type when any are
      // given. An empty list means no value types are needed, so all accessors
      // are filtered out.
      if (acceptedTypes === undefined) {
        if (underPrefix.size() > 0 && !fits(accessorDef.fieldTypeId, undefined)) continue;
      } else {
        let fieldAccepted = false;
        for (let ai = 0; ai < acceptedTypes.size() && !fieldAccepted; ai++) {
          fieldAccepted = fits(accessorDef.fieldTypeId, acceptedTypes.get(ai));
        }
        if (!fieldAccepted) continue;
      }

      if (!isPlacementValid(tileDef, context.ruleSide)) continue;

      if (!providersSeen(tileDef)) continue;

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
 * Whether prefix operator `opDef` is offered where its expression stands as
 * the operand of `underPrefix` (innermost first), whose outermost expression
 * stands where one of `expectedTypes` is expected (as an operator's operand
 * when `asOperand`), undefined for no constraint. Under no prefix operator: an
 * overload's result type is one of `expectedTypes` exactly; a conversion is
 * not used. Under prefix operators: an overload's result type fits as their
 * operand (see `classifyUnderPrefix`).
 */
function prefixOperatorOffered(
  opDef: BrainTileOperatorDef,
  expectedTypes: ReadonlyList<TypeId> | undefined,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  asOperand: boolean,
  conversions: IConversionRegistry
): boolean {
  if (expectedTypes === undefined && underPrefix.size() === 0) return true;
  const allOverloads = opDef.op.overloads();
  for (let oi = 0; oi < allOverloads.size(); oi++) {
    const resultType = allOverloads.get(oi).resultType;
    if (underPrefix.size() === 0) {
      if (expectedTypes!.contains(resultType)) return true;
      continue;
    }
    if (expectedTypes === undefined) {
      if (classifyUnderPrefix(resultType, underPrefix, undefined, conversions, asOperand)) return true;
      continue;
    }
    for (let ei = 0; ei < expectedTypes.size(); ei++) {
      if (classifyUnderPrefix(resultType, underPrefix, expectedTypes.get(ei), conversions, asOperand)) return true;
    }
  }
  return false;
}

/**
 * Suggests the prefix operator tiles that pass placement checks and
 * `prefixOperatorOffered` (e.g., [negative] [1]), judged against
 * `expectedTypes`, or against no type when `anyResult` is true, as the operand
 * of `underPrefix` (innermost first), whose outermost expression stands as an
 * operator's operand when `asOperand` is true. A tile needing a provider is
 * offered when `providersSeen` passes it.
 */
function suggestPrefixOperatorsForValue(
  ruleSide: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>,
  expectedTypes: ReadonlyList<TypeId>,
  anyResult: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  asOperand: boolean,
  conversions: IConversionRegistry,
  result: TileSuggestionResult,
  providersSeen: ProviderGate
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

      if (!providersSeen(tileDef)) continue;

      if (seen.has(tileDef.tileId)) continue;

      if (!prefixOperatorOffered(opDef, anyResult ? undefined : expectedTypes, underPrefix, asOperand, conversions)) {
        continue;
      }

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
 * Anonymous slots are skipped. A word needing a provider is offered when
 * `providersSeen` passes it.
 */
function suggestCallWords(
  slots: ReadonlyList<BrainActionDeclaredArgSlot>,
  includeModifiers: boolean,
  catalogs: ReadonlyList<ITileCatalog>,
  providersSeen: ProviderGate,
  result: TileSuggestionResult
): void {
  for (let i = 0; i < slots.size(); i++) {
    const slot = slots.get(i);
    if (slot.argSpec.anonymous) continue;
    const argTileDef = findTileInCatalogs(slot.argSpec.tileId, catalogs);
    if (!argTileDef || (!includeModifiers && argTileDef.kind === "modifier")) continue;
    if (!providersSeen(argTileDef)) continue;
    result.exact.push({
      tileDef: argTileDef,
      compatibility: TileCompatibility.Exact,
      conversionCost: 0,
    });
  }
}

/**
 * Suggests the tiles that start an argument value: of every type when
 * `everyValue` is true, else fitting one of `expectedTypes` other than a type
 * that takes every value (see `takesEveryValue`): value tiles (see
 * `suggestExpressionsForAnonymousSlots`) when `offerValues` is true, with the
 * nil literal when `offerNil` is true too; prefix operators (see
 * `suggestPrefixOperatorsForValue`); and the open paren. `asOperand` and
 * `underPrefix` (innermost first) tell where they stand, and `readsPlaced`
 * whether an infix operator reads a struct tile there, as for
 * `classifyTypeCompatibility`. Tiles reading the rule above are offered only
 * with `hasPrecedingSibling`, a tile needing a provider when `providersSeen` passes it.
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
  providersSeen: ProviderGate,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator> = kNoPrefixOperators,
  readsPlaced?: PlacedValueReading
): void {
  const filled = everyValue ? expectedTypes : typesNotTakingEveryValue(expectedTypes);
  if (offerValues) {
    suggestExpressionsForAnonymousSlots(
      everyValue ? undefined : filled,
      asOperand,
      underPrefix,
      ruleSide,
      catalogs,
      conversions,
      types,
      availableWhenResult,
      hasPrecedingSibling,
      result,
      providersSeen,
      readsPlaced
    );
    if (offerNil) suggestNilLiteral(ruleSide, catalogs, result);
  }
  suggestPrefixOperatorsForValue(
    ruleSide,
    catalogs,
    filled,
    everyValue,
    underPrefix,
    asOperand,
    conversions,
    result,
    providersSeen
  );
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
 * begin an operand, or factory tiles, matching one of `expectedTypes`, each at
 * its best match, standing as an operator's operand when `asOperand` is true,
 * under the prefix operators `underPrefix` (see `classifyTypeCompatibility`).
 * With `expectedTypes` undefined: every one, exact at cost 0, as a target's
 * whole value; as an operand, or under a prefix operator, every one that fits
 * there, unchecked. A struct tile an infix operator reads there by
 * `readsPlaced` is classified as `classifyTypeCompatibility` says. Tiles
 * reading the rule above are offered only with `hasPrecedingSibling`; a tile
 * needing a provider when `providersSeen` passes it.
 */
function suggestExpressionsForAnonymousSlots(
  expectedTypes: ReadonlyList<TypeId> | undefined,
  asOperand: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  ruleSide: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  availableWhenResult: TypeId | undefined,
  hasPrecedingSibling: boolean,
  result: TileSuggestionResult,
  providersSeen: ProviderGate,
  readsPlaced?: PlacedValueReading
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
      // factory tile, which places one.
      if (tileDef.kind !== "factory" && !beginsOperand(tileDef)) continue;

      // Check placement
      if (!isPlacementValid(tileDef, ruleSide)) continue;

      // A tile needing a provider is valid only where it sees one.
      if (!providersSeen(tileDef)) continue;

      // A WHEN-result consumer is valid only where its required WHEN result is available.
      if (!whenResultConsumerEligible(tileDef, availableWhenResult, conversions)) continue;

      // A tile reading the rule above it is valid only where there is one.
      if (!precedingSiblingConsumerEligible(tileDef, hasPrecedingSibling)) continue;

      // Deduplicate
      if (seen.has(tileDef.tileId)) continue;

      const outputType = getTileOutputType(tileDef);
      if (!outputType) continue;

      // Undefined `expectedTypes` take every type: exactly as a target's whole
      // value, unchecked as an operand or under a prefix operator, where no tile
      // of the `any` type or the unknown type stands and the prefix operators
      // take the tile (see `classifyTypeCompatibility`); else find the best
      // match among them.
      let bestCompatibility: TileCompatibility | undefined =
        expectedTypes !== undefined
          ? undefined
          : asOperand || underPrefix.size() > 0
            ? classifyTypeCompatibility(
                outputType,
                undefined,
                conversions,
                catalogs,
                asOperand,
                underPrefix,
                readsPlaced?.(tileDef)
              )?.compatibility
            : TileCompatibility.Exact;
      let bestCost = 0;

      for (let ei = 0; expectedTypes !== undefined && ei < expectedTypes.size(); ei++) {
        const typeResult = classifyTypeCompatibility(
          outputType,
          expectedTypes.get(ei),
          conversions,
          catalogs,
          asOperand,
          underPrefix,
          readsPlaced?.(tileDef)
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
