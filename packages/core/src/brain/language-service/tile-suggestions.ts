import { createDefaultLocalizer } from "../../localization/localizer";
import { Dict } from "../../platform/dict";
import { List, type ReadonlyList } from "../../platform/list";
import { UniqueSet } from "../../platform/uniqueset";
import {
  CoreOpId,
  CoreTypeIds,
  CoreTypeNames,
  type IConversionRegistry,
  type IReadOnlyRegisteredOperator,
  type ITypeRegistry,
  isDeclaredArgSlot,
  NativeType,
  type TypeId,
} from "../../runtime";
import { isLValue } from "../compiler/lvalue";
import { beginsOperand, parseBrainTiles, parseBrainTilesOpenEnd, whenResultConsumerEligible } from "../compiler/parser";
import { needsProvider, providersMet, providersSeenAt, ruleSideSurroundings } from "../compiler/provider-scope";
import type {
  ActuatorExpr,
  AssignmentExpr,
  BinaryOpExpr,
  ErrorExpr,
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
import {
  declaresOptionalValue,
  type ParseMeter,
  type PlacementTrial,
  PlacementTrials,
  showsUnmendableProblem,
  trialValueTile,
} from "./placement-trial";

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
 * those tiles -- the whole side at its end, the tiles before the index for a
 * position in place of a tile or before it. Nothing at or behind the position
 * is read, and every parse the picker reads is of `tilesBefore`, alone or with
 * candidate tiles placed after them. Build it with `buildInsertionContext`.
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
   * The tiles before the position; omitted or empty when there are none. The
   * tiles offered are those valid after them. A tile that needs a provider (see
   * `needsProvider`) is offered only when, placed after them, it sees the
   * providers it needs (see `providersSeenAt`) there or in the surroundings of
   * `ruleSide` of `ruleDef` (see `ruleSideSurroundings`).
   */
  tilesBefore?: ReadonlyList<IBrainTileDef>;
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
 * give the rest; answers are memoized, and `meter`, when given, counts each parse.
 */
function providerGateAt(
  context: InsertionContext,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  meter: ParseMeter | undefined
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
    if (meter !== undefined) meter.parses++;
    const met = providersMet(tileDef, providersSeenAt(placed, exprs, before.size(), surroundings));
    memo.set(tileDef.tileId, met);
    return met;
  };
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
 * What a value is held to where it stands, by the type the value has there:
 * the type of the target it fills, or undefined where nothing takes a value of
 * that type. A target of one type for every value is `fixedTarget`; where a
 * bare value starts, the parser answers per type (see `bareValueTarget`).
 */
type ValueTarget = (valueType: TypeId) => TypeId | undefined;

/** The target that holds a value of every type to `typeId`. */
function fixedTarget(typeId: TypeId): ValueTarget {
  return () => typeId;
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
 * Classifies a tile's type compatibility where `fitting` says it stands: how
 * its type reaches a type accepted there, through the accessors offered after
 * it when `readable` (`fitting.reaches`), else as it is (`fitting.fits`); else
 * a struct `readByOperator` says an infix operator reads there
 * (`operatorRefinement`). An undefined target, or a type that constrains
 * nothing (`hasTypeConstraint`), constrains nothing. Returns undefined if the
 * tile is not compatible.
 */
function classifyTypeCompatibility(
  outputType: TypeId | undefined,
  fitting: Fitting,
  readable: boolean,
  readByOperator?: OperatorReadingAt
): TypeClassification | undefined {
  const { target, asOperand, underPrefix } = fitting;
  // An operand of the `any` type or the unknown type with no type to convert it to fits no operator.
  const untyped = outputType === CoreTypeIds.Any || (outputType !== undefined && isUnknownType(outputType));
  const byOperator = () => operatorRefinement(outputType, target, asOperand, underPrefix, readByOperator);
  const reach = readable ? fitting.reaches : fitting.fits;
  if (underPrefix.size() > 0) {
    if (outputType === undefined) return kUnchecked;
    if (untyped) return undefined;
    return reach(outputType) ?? byOperator();
  }
  const direct = target !== undefined && outputType !== undefined ? target(outputType) : undefined;
  const constrained = target !== undefined && (direct === undefined || hasTypeConstraint(direct));
  if (asOperand && untyped && !constrained) return undefined;
  // If no constraint or no output type, compatibility is unchecked
  if (!constrained || !outputType) return kUnchecked;
  return reach(outputType) ?? byOperator();
}

/** How a value of a type fits where it stands, or undefined where it does not; build it with `fitWhere`. */
type TypeFit = (valueType: TypeId) => TypeClassification | undefined;

/**
 * One way a value fits where it stands: held to `target`, as an operator's
 * operand when `asOperand`, under the prefix operators `underPrefix`
 * (innermost first). `fits` classifies a value of each type as it is
 * (`fitWhere`), `reaches` as it is or through the accessors offered after it
 * (`reachThroughAccessors`). Build it with `fittingAt` once for each way of
 * fitting an offer asks, before the tiles it classifies.
 */
interface Fitting {
  readonly target: ValueTarget | undefined;
  readonly asOperand: boolean;
  readonly underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>;
  readonly fits: TypeFit;
  readonly reaches: TypeFit;
}

/** The fitting of a value held to `target`, as an operand when `asOperand`, under `underPrefix`, in `env`. */
function fittingAt(
  target: ValueTarget | undefined,
  asOperand: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  env: AppendEnv
): Fitting {
  const fits = fitWhere(target, env.conversions, asOperand, underPrefix);
  return { target, asOperand, underPrefix, fits, reaches: reachThroughAccessors(fits, env.accessorsOf) };
}

/**
 * How a value fits standing where `target` holds it, as an operator's operand
 * when `asOperand`: under the prefix operators `underPrefix` (innermost first)
 * by `classifyUnderPrefix`; with no target, `Unchecked`; else by
 * `fitWhereStanding` against the type `target` gives it, undefined where it
 * gives none.
 */
function fitWhere(
  target: ValueTarget | undefined,
  conversions: IConversionRegistry,
  asOperand: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>
): TypeFit {
  if (underPrefix.size() > 0) {
    return (valueType) => classifyUnderPrefix(valueType, underPrefix, target, conversions, asOperand);
  }
  if (target === undefined) return () => kUnchecked;
  return (valueType) => {
    const expectedType = target(valueType);
    if (expectedType === undefined) return undefined;
    const fit = fitWhereStanding(valueType, expectedType, conversions, asOperand);
    return fit !== undefined ? classifyFit(fit) : undefined;
  };
}

/**
 * Whether an infix operator reads a struct value placed where a value starts,
 * standing where `accepted` says (see `placedValueReading`).
 */
type OperatorReadingAt = (accepted: AcceptedTypes) => boolean;

/** The class of a struct value one refinement step from an exact fit: a conversion costing 1. */
const kRefinedStep: TypeClassification = { compatibility: TileCompatibility.Conversion, cost: 1 };

/**
 * The class of a struct value of `structType` that `readByOperator` says an
 * infix operator reads where `target` holds it: `Unchecked` under prefix
 * operators whose outermost result nothing constrains (see
 * `constrainsNothing`), else a conversion costing 1, the class
 * `reachThroughAccessors` gives a struct one of whose fields fits as it is.
 * Undefined without `readByOperator` or when no operator reads it.
 */
function operatorRefinement(
  structType: TypeId | undefined,
  target: ValueTarget | undefined,
  asOperand: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  readByOperator: OperatorReadingAt | undefined
): TypeClassification | undefined {
  if (readByOperator === undefined) return undefined;
  const targets = target !== undefined ? List.from([target]) : undefined;
  if (!readByOperator({ targets, asOperand, underPrefix })) return undefined;
  const expectedType = target !== undefined && structType !== undefined ? target(structType) : undefined;
  const free = target === undefined || (expectedType !== undefined && constrainsNothing(expectedType));
  return underPrefix.size() > 0 && free ? kUnchecked : kRefinedStep;
}

/**
 * Classifies a value of `valueType` standing as the operand of `underPrefix`,
 * prefix operators innermost first, whose outermost expression stands where
 * `target` holds it (as an operator's operand when `asOperand`). Each operator
 * must resolve over the type it gets (`resolveUnaryOperator`), and the
 * outermost result must fit the type `target` gives it (`fitWhereStanding`).
 * `Unchecked` when no target, or a type that constrains nothing or takes every
 * value, constrains that result; else `Exact` when nothing converts, or a
 * conversion at the summed cost. Undefined when an operator does not resolve,
 * or the result is not taken or does not fit.
 */
function classifyUnderPrefix(
  valueType: TypeId,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  target: ValueTarget | undefined,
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
  if (target === undefined) return kUnchecked;
  const expectedType = target(typeId);
  if (expectedType === undefined) return undefined;
  if (constrainsNothing(expectedType)) return kUnchecked;
  const fit = fitWhereStanding(typeId, expectedType, conversions, asOperand);
  if (fit === undefined) return undefined;
  if (fit.kind === "converted") {
    converted = true;
    cost += conversionCost(fit.path);
  }
  return converted
    ? { compatibility: TileCompatibility.Conversion, cost }
    : { compatibility: TileCompatibility.Exact, cost: 0 };
}

/** Whether `expectedType` constrains nothing: it is undefined, the unknown type, or a type taking every value. */
function constrainsNothing(expectedType: TypeId | undefined): boolean {
  return !hasTypeConstraint(expectedType) || takesEveryValue(expectedType!);
}

/** The total cost of the conversions of `path`. */
function conversionCost(path: ReadonlyList<{ cost: number }>): number {
  let totalCost = 0;
  for (let i = 0; i < path.size(); i++) {
    totalCost += path.get(i).cost;
  }
  return totalCost;
}

/** A remembered answer of a `TypeFit`, undefined where the type does not fit. */
interface KnownFit {
  readonly fit: TypeClassification | undefined;
}

/**
 * `fits` refined through the accessors `accessorsOf` offers: a value of a
 * type fits as `fits` says, else through a path of accessors, each reading
 * the value the one before it gives, to a field type that fits -- `Unchecked`
 * when a field so reached is unchecked, else a conversion costing one per
 * accessor plus the field's cost on the cheapest path (`cheapestReach`).
 * Each type's answer, and each type's own fit, is computed once and
 * remembered. Undefined when no path reaches one; invariant 11 of
 * `tile-suggestions.instructions.md` states the rule.
 */
function reachThroughAccessors(fits: TypeFit, accessorsOf: OfferedAccessors): TypeFit {
  const ownFits = new Dict<TypeId, KnownFit>();
  const answers = new Dict<TypeId, KnownFit>();
  const own: TypeFit = (valueType) => {
    let known = ownFits.get(valueType);
    if (known === undefined) {
      known = { fit: fits(valueType) };
      ownFits.set(valueType, known);
    }
    return known.fit;
  };
  return (valueType) => {
    let known = answers.get(valueType);
    if (known === undefined) {
      known = { fit: own(valueType) ?? cheapestReach(valueType, own, accessorsOf) };
      answers.set(valueType, known);
    }
    return known.fit;
  };
}

/**
 * How a value of `start`, whose own type does not fit (`own`), reaches a type
 * that does through the accessors `accessorsOf` offers: a breadth-first walk
 * over types, each visited once, that goes on only from a type that does not
 * fit. `Unchecked` when it reaches an unchecked type; else a conversion at the
 * least accessor count plus that type's cost, or undefined when it reaches none.
 */
function cheapestReach(start: TypeId, own: TypeFit, accessorsOf: OfferedAccessors): TypeClassification | undefined {
  const steps = new Dict<TypeId, number>();
  steps.set(start, 0);
  const queue = List.from<TypeId>([start]);
  let bestCost: number | undefined;
  for (let qi = 0; qi < queue.size(); qi++) {
    const typeId = queue.get(qi);
    const step = steps.get(typeId)! + 1;
    const accessors = accessorsOf(typeId);
    for (let ai = 0; ai < accessors.size(); ai++) {
      const fieldType = accessors.get(ai).fieldTypeId;
      if (steps.has(fieldType)) continue;
      steps.set(fieldType, step);
      const field = own(fieldType);
      if (field === undefined) {
        queue.push(fieldType);
        continue;
      }
      if (field.compatibility === TileCompatibility.Unchecked) return kUnchecked;
      const cost = step + field.cost; // one per accessor plus the field's cost
      if (bestCost === undefined || cost < bestCost) bestCost = cost;
    }
  }
  return bestCost !== undefined ? { compatibility: TileCompatibility.Conversion, cost: bestCost } : undefined;
}

/** The accessor tiles offered after a value of a struct type, each reading a field of it; see `offeredAccessorsAt`. */
type OfferedAccessors = (structType: TypeId) => ReadonlyList<BrainTileAccessorDef>;

const kNoAccessorTiles: ReadonlyList<BrainTileAccessorDef> = List.empty<BrainTileAccessorDef>();

/**
 * The accessors offered at the position `context` describes: for a struct
 * type, the accessor tiles of `catalogs` reading a field of it that are not
 * hidden or deprecated, whose placement allows `context.ruleSide` and that
 * `providersSeen` passes placed at the position, each tile once, in catalog
 * order. The tiles are read once, and each type's answer is memoized.
 */
function offeredAccessorsAt(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  providersSeen: ProviderGate
): OfferedAccessors {
  let byStruct: Dict<TypeId, List<BrainTileAccessorDef>> | undefined;
  const offered = new Dict<TypeId, ReadonlyList<BrainTileAccessorDef>>();
  return (structType) => {
    const known = offered.get(structType);
    if (known !== undefined) return known;
    if (byStruct === undefined) byStruct = accessorsByStruct(context.ruleSide, catalogs);
    const candidates = byStruct.get(structType);
    const passed = candidates !== undefined ? candidates.filter((tileDef) => providersSeen(tileDef)) : kNoAccessorTiles;
    offered.set(structType, passed);
    return passed;
  };
}

/**
 * The accessor tiles of `catalogs` by the struct type they read, each tile
 * once, in catalog order: those not hidden or deprecated whose placement
 * allows `ruleSide`.
 */
function accessorsByStruct(
  ruleSide: RuleSide,
  catalogs: ReadonlyList<ITileCatalog>
): Dict<TypeId, List<BrainTileAccessorDef>> {
  const byStruct = new Dict<TypeId, List<BrainTileAccessorDef>>();
  const seen = new UniqueSet<string>();
  for (let ci = 0; ci < catalogs.size(); ci++) {
    const allTiles = catalogs.get(ci).getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);
      if (tileDef.hidden || tileDef.deprecated || tileDef.kind !== "accessor") continue;
      if (!isPlacementValid(tileDef, ruleSide) || seen.has(tileDef.tileId)) continue;
      seen.add(tileDef.tileId);
      const accessorDef = tileDef as BrainTileAccessorDef;
      let list = byStruct.get(accessorDef.structTypeId);
      if (list === undefined) {
        list = List.empty<BrainTileAccessorDef>();
        byStruct.set(accessorDef.structTypeId, list);
      }
      list.push(accessorDef);
    }
  }
  return byStruct;
}

/**
 * Whether a placed parameter value is unfinished: `ErrorExpr` for a value the
 * parser could not read, `EmptyExpr`, or an operator or assignment expression
 * whose last operand or value is missing.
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
 * Whether infix operator `op` resolves over a left operand of `leftType` with
 * a nil right operand and with a right operand of no other type of its
 * overloads (`resolveBinaryOperator`).
 */
function resolvesOnlyWithNil(
  op: IReadOnlyRegisteredOperator,
  leftType: TypeId,
  conversions: IConversionRegistry
): boolean {
  const overloads = op.overloads();
  let withNil = false;
  for (let i = 0; i < overloads.size(); i++) {
    const rightType = overloads.get(i).argTypes[1];
    if (rightType === undefined || resolveBinaryOperator(op, leftType, rightType, conversions) === undefined) continue;
    if (rightType !== CoreTypeIds.Nil) return false;
    withNil = true;
  }
  return withNil;
}

/**
 * Whether `operand` is a value no later tile makes the nil literal: one that
 * holds a tile, is not the nil literal, and stands in no group.
 */
function startsNonNilValue(operand: Expr): boolean {
  if (operand.kind === "empty" || operand.kind === "errorExpr" || operand.parenGroup !== undefined) return false;
  return !(operand.kind === "literal" && operand.tileDef.valueType === CoreTypeIds.Nil);
}

/**
 * Whether `expr`, read with `spine`, its append spine, holds a problem the
 * typing rule shows and no placed tile mends, each operand and value typed by
 * `checkedTypeOf`: an infix operator whose left operand's type no right operand
 * resolves (`resolvesOverLeftOperand`), or resolves only with nil while its
 * right operand is another value (`resolvesOnlyWithNil`, `startsNonNilValue`);
 * a closed operator expression (`openOperationsOf`) over whose operands' types
 * it does not resolve; or a closed argument value (`openArgumentValuesOf`)
 * other than nil its declared type in `catalogs` does not fit
 * (`fitValueToTarget`). The walk visits what `holdsUnmendableProblem` visits;
 * invariant 23 of `tile-suggestions.instructions.md` states the rule.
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
        if (leftType !== undefined && startsNonNilValue(node.right) && resolvesOnlyWithNil(op, leftType, conversions)) {
          return true;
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
 * Whether `value`, a complete value or call result standing where `accepted`
 * says, waits for a reader: it has a type (`valueTypeOf`) that is not accepted
 * there (see `acceptedWhereStanding`). The nil literal filling a target (as a
 * whole value, under no prefix operator) fills it as placed and does not wait.
 */
function waitsForReader(value: Expr, accepted: AcceptedTypes, env: AppendEnv): boolean {
  const valueType = valueTypeOf(value, env.conversions, env.types);
  if (valueType === undefined) return false;
  const fillsTarget = !accepted.asOperand && accepted.underPrefix.size() === 0;
  if (fillsTarget && isNilLiteralExpr(value, env.types)) return false;
  return !acceptedWhereStanding(valueType, accepted, env.conversions);
}

/**
 * Whether a complete value of `valueType` is accepted where `accepted` says it
 * stands: under prefix operators, when each takes it and their outermost
 * result fits one of the accepted targets, or any result when `targets` is
 * undefined (see `classifyUnderPrefix`); else when no target, or an empty
 * list, is given, or it fits the type one of them gives it, as it is or by a
 * conversion (see `fitWhereStanding`).
 */
function acceptedWhereStanding(valueType: TypeId, accepted: AcceptedTypes, conversions: IConversionRegistry): boolean {
  const targets = accepted.targets;
  const underPrefix = accepted.underPrefix;
  if (underPrefix.size() > 0) {
    const fits = (target: ValueTarget | undefined) =>
      classifyUnderPrefix(valueType, underPrefix, target, conversions, accepted.asOperand) !== undefined;
    if (targets === undefined) return fits(undefined);
    for (let i = 0; i < targets.size(); i++) {
      if (fits(targets.get(i))) return true;
    }
    return false;
  }
  if (targets === undefined || targets.size() === 0) return true;
  for (let i = 0; i < targets.size(); i++) {
    const expectedType = targets.get(i)(valueType);
    if (expectedType !== undefined && fitWhereStanding(valueType, expectedType, conversions, accepted.asOperand)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a complete value of `open`, an open call on `spine`, standing on
 * the append spine (one of `openValues`, see `openArgumentValuesOf`) waits for
 * a reader where it stands (see `valueWaitsForReader`), such as
 * `[me] [position]` in a Number slot, which awaits `[x]`.
 */
function hasValueWaitingForReader(
  open: OpenCall,
  openValues: ReadonlyList<Expr>,
  spine: AppendSpine,
  env: AppendEnv
): boolean {
  const actionExpr = open.call;
  const pending = (value: Expr | undefined) =>
    value !== undefined &&
    openValues.contains(value) &&
    isCompleteValueExpr(value) &&
    valueWaitsForReader(open, value, spine, env);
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
 * Whether `value`, a complete value of `open`, an open call on `spine`, waits
 * for a reader where it stands: `waitsForReader` with the targets
 * `openValueTargets` gives it, as a whole value under no prefix operator.
 */
function valueWaitsForReader(open: OpenCall, value: Expr, spine: AppendSpine, env: AppendEnv): boolean {
  const targets = openValueTargets(open, value, spine, env);
  return waitsForReader(value, { targets, asOperand: false, underPrefix: kNoPrefixOperators }, env);
}

/**
 * A value type no argument declares: the parser places a value of it in the
 * slot every value goes to, one of the `any` type where the outermost choice
 * holding the argument has one (see `takesEveryValue`).
 */
const kUndeclaredType: TypeId = "trial.undeclared";

/**
 * The type the anonymous argument filling slot `slotId` of the call whose tile
 * is `callTile` declares: the data type of its parameter tile in `catalogs`;
 * undefined when the slot is not a declared anonymous argument or its tile is
 * not a registered parameter.
 */
function anonymousSlotType(
  callTile: IBrainTileDef,
  slotId: number | undefined,
  catalogs: ReadonlyList<ITileCatalog>
): TypeId | undefined {
  if (slotId === undefined || (callTile.kind !== "sensor" && callTile.kind !== "actuator")) return undefined;
  const slotDef = (callTile as BrainTileSensorDef).action.callDef.argSlots.get(slotId);
  if (slotDef === undefined || !isDeclaredArgSlot(slotDef) || slotDef.argSpec.anonymous !== true) return undefined;
  const tileDef = findTileInCatalogs(slotDef.argSpec.tileId, catalogs);
  return tileDef?.kind === "parameter" ? (tileDef as BrainTileParameterDef).dataType : undefined;
}

/**
 * The type of the anonymous argument `trial` names, when it shows no problem
 * and names one of the calls whose tiles are at `calls` (any call when
 * `calls` is undefined); undefined otherwise.
 */
function bareValueSlotType(
  trial: PlacementTrial,
  calls: ReadonlyList<number> | undefined,
  env: AppendEnv
): TypeId | undefined {
  if (trial.call === undefined || trial.holdsProblem) return undefined;
  if (calls !== undefined && !calls.contains(trial.call)) return undefined;
  return anonymousSlotType(env.tiles.get(trial.call), trial.slotId, env.catalogs);
}

/**
 * The target of a bare value starting after the first `start` tiles before
 * the position for one of the calls whose tiles are at `calls` (any call when
 * undefined): a value of each type is held to the type of the anonymous
 * argument its trial names (see `PlacementTrials.ofValue`), and to none where
 * no such call takes it.
 */
function bareValueTarget(start: number, calls: ReadonlyList<number> | undefined, env: AppendEnv): ValueTarget {
  return (valueType) => bareValueSlotType(env.trials.ofValue(start, valueType), calls, env);
}

/**
 * Whether the argument a bare value starting after the first `start` tiles
 * before the position fills, for one of the calls whose tiles are at `calls`
 * (any call when undefined), takes every value (see `takesEveryValue`): the
 * parser places a value of a type no argument declares there (`kUndeclaredType`).
 */
function bareValueTakesEveryValue(start: number, calls: ReadonlyList<number> | undefined, env: AppendEnv): boolean {
  const slotType = bareValueSlotType(env.trials.ofValue(start, kUndeclaredType), calls, env);
  return slotType !== undefined && takesEveryValue(slotType);
}

/**
 * The targets of `value`, a value of `open`, an open call on `spine`, as it
 * may end: the parameter's type for a parameter's value; for a bare value, the
 * type of the anonymous argument a value of each type starting where it starts
 * goes to, in the call or a call around it (see `bareValueTarget`), for each
 * type `readableValueTypes` gives. Empty when no argument of the call holds
 * `value`.
 */
function openValueTargets(open: OpenCall, value: Expr, spine: AppendSpine, env: AppendEnv): ReadonlyList<ValueTarget> {
  const call = open.call;
  for (let i = 0; i < call.parameters.size(); i++) {
    const word = call.parameters.get(i).expr;
    if (word.kind === "parameter" && word.value === value) return List.from([fixedTarget(word.tileDef.dataType)]);
  }
  for (let i = 0; i < call.anons.size(); i++) {
    const anon = call.anons.get(i);
    if (anon.expr !== value) continue;
    const target = bareValueTarget(anon.at, undefined, env);
    let asked = false;
    let types: ReadableTypes | undefined;
    return List.from<ValueTarget>([
      (valueType) => {
        const held = target(valueType);
        if (held === undefined) return undefined;
        if (!asked) {
          types = readableValueTypes(open, anon.at, spine, env);
          asked = true;
        }
        return types === undefined || types(valueType) ? held : undefined;
      },
    ]);
  }
  return List.empty<ValueTarget>();
}

/**
 * Whether the argument `value`, a value of `open`, an open call on `spine`,
 * fills as it may end takes every value (see `takesEveryValue`): a parameter
 * of such a type, or the anonymous argument a value of every type starting
 * where `value` starts goes to (see `bareValueTakesEveryValue`) where
 * `readableValueTypes` gives every type.
 */
function openValueTakesEveryValue(open: OpenCall, value: Expr, spine: AppendSpine, env: AppendEnv): boolean {
  const call = open.call;
  for (let i = 0; i < call.parameters.size(); i++) {
    const word = call.parameters.get(i).expr;
    if (word.kind === "parameter" && word.value === value) return takesEveryValue(word.tileDef.dataType);
  }
  for (let i = 0; i < call.anons.size(); i++) {
    const anon = call.anons.get(i);
    if (anon.expr !== value) continue;
    return (
      bareValueTakesEveryValue(anon.at, undefined, env) && readableValueTypes(open, anon.at, spine, env) === undefined
    );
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
 * no tiles or opening parentheses alone, else what `suggestAppendTiles` finds
 * in each live reading of those tiles (see `liveReadings`), together. Nothing
 * is offered where their open-end parse shows a problem no placed tile mends
 * (`showsUnmendableProblem`); a reading offers nothing where the typing rule
 * shows one (`holdsUnmendableTypingProblem`) or a call's result waits for a
 * reader and does not stay readable at the position (`resultStaysReadable`).
 * `meter`, when given, counts the parses made.
 */
export function suggestTiles(
  context: InsertionContext,
  catalogs: ReadonlyList<ITileCatalog>,
  services: BrainServices,
  meter?: ParseMeter
): TileSuggestionResult {
  const { conversions } = services.shared;
  const { types } = services.runtime;
  const result: TileSuggestionResult = {
    exact: List.empty(),
    withConversion: List.empty(),
  };
  const tiles = context.tilesBefore ?? List.empty<IBrainTileDef>();
  // The providers a tile placed here sees gate the tiles that need one.
  const providersSeen = providerGateAt(context, conversions, types, meter);
  const env: AppendEnv = {
    context,
    providersSeen,
    catalogs,
    conversions,
    types,
    // The WHEN-result type available at this insertion point gates tiles that
    // declare `consumesWhenResult()`; a tile requiring an unavailable type is
    // not offered.
    availableWhenResult: availableWhenResultType(context.ruleDef, context.ruleSide, conversions, types),
    result,
    tiles,
    unclosedParenDepth: countUnclosedParens(tiles),
    trials: new PlacementTrials(tiles, conversions, types, meter),
    accessorsOf: offeredAccessorsAt(context, catalogs, providersSeen),
  };

  if (tiles.size() === 0) {
    suggestExpressionTiles(env, context.expectedType);
    return result;
  }
  for (const { expr, turnedAway } of liveReadings(tiles, conversions, types, meter).toArray()) {
    // A problem the typing rule shows, in the reading or in the value it
    // holds, leaves nothing to offer in the reading.
    const spine = buildAppendSpine(expr, turnedAway);
    // A value its tier turned away that no open call can hold leaves nothing to offer.
    if (turnedAway !== undefined && !holdsTurnedAwayValue(spine)) continue;
    if (holdsUnmendableTypingProblem(expr, spine, catalogs, conversions, types)) continue;
    const held = turnedAway?.expr;
    if (held !== undefined && holdsUnmendableTypingProblem(held, spine, catalogs, conversions, types)) continue;
    // An error node left standing is the missing operand of the innermost of
    // the opening parentheses that are the only tiles.
    if (expr.kind === "errorExpr") {
      suggestExpressionTiles(env, context.expectedType, false, false, false, kNoPrefixOperators, undefined, true);
    } else {
      suggestAppendTiles(expr, spine, env);
    }
  }
  dedupeSuggestions(result);
  return result;
}

/**
 * A reading of the tiles before a position: a parse's first expression, and
 * the side's surplus when it holds a value its tier turned away
 * (`ErrorExpr.turnedAway`), which the reading offers readers of.
 */
interface Reading {
  readonly expr: Expr;
  readonly turnedAway: ErrorExpr | undefined;
}

/**
 * The readings of `tiles`, a side's tiles before a position, that the picker
 * offers after. Where their open-end parse (`parseBrainTilesOpenEnd`) shows a
 * problem (`showsUnmendableProblem`): that parse's expression with its surplus
 * when the surplus holds a value its tier turned away, whatever else the
 * expression shows (each reader is then offered by a trial, which shows such
 * a problem), else none. Otherwise that parse's expression, and the default
 * parse's (`parseBrainTiles`) too where it shows no problem and is another
 * tree, which completes a call the open end keeps waiting another way.
 */
function liveReadings(
  tiles: ReadonlyList<IBrainTileDef>,
  conversions: IConversionRegistry,
  types: ITypeRegistry,
  meter: ParseMeter | undefined
): ReadonlyList<Reading> {
  const readings = List.empty<Reading>();
  const opened = parseBrainTilesOpenEnd(tiles, conversions, types, kSuggestionParseLocalizer).exprs;
  const closed = parseBrainTiles(tiles, conversions, types, kSuggestionParseLocalizer).exprs;
  if (meter !== undefined) meter.parses += 2;
  if (showsUnmendableProblem(opened, tiles.size())) {
    const surplus = opened.size() > 1 ? opened.get(1) : undefined;
    if (surplus?.kind === "errorExpr" && surplus.turnedAway === true) {
      readings.push({ expr: opened.get(0), turnedAway: surplus });
    }
    return readings;
  }
  readings.push({ expr: opened.get(0), turnedAway: undefined });
  if (!showsUnmendableProblem(closed, tiles.size()) && !sameTree(opened.get(0), closed.get(0))) {
    readings.push({ expr: closed.get(0), turnedAway: undefined });
  }
  return readings;
}

/** Whether `a` and `b` are the same tree: the same nodes, tiles, spans and marks, ignoring node ids. */
function sameTree(a: Expr | undefined, b: Expr | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.kind !== b.kind || a.parenGroup !== b.parenGroup || a.unclosedAtTile !== b.unclosedAtTile) return false;
  if (a.kind === "empty" || b.kind === "empty") return true;
  if (a.span.from !== b.span.from || a.span.to !== b.span.to) return false;
  const sameSlots = (x: ReadonlyList<SlotExpr>, y: ReadonlyList<SlotExpr>): boolean => {
    if (x.size() !== y.size()) return false;
    for (let i = 0; i < x.size(); i++) {
      const p = x.get(i);
      const q = y.get(i);
      if (p.slotId !== q.slotId || p.at !== q.at || !sameTree(p.expr, q.expr)) return false;
    }
    return true;
  };
  switch (a.kind) {
    case "errorExpr": {
      const other = b as typeof a;
      return a.code === other.code && sameTree(a.expr, other.expr) && sameTree(a.trailing, other.trailing);
    }
    case "binaryOp": {
      const other = b as typeof a;
      return a.operator === other.operator && sameTree(a.left, other.left) && sameTree(a.right, other.right);
    }
    case "unaryOp": {
      const other = b as typeof a;
      return a.operator === other.operator && sameTree(a.operand, other.operand);
    }
    case "assignment": {
      const other = b as typeof a;
      return sameTree(a.target, other.target) && sameTree(a.value, other.value);
    }
    case "parameter": {
      const other = b as typeof a;
      return a.tileDef === other.tileDef && sameTree(a.value, other.value);
    }
    case "fieldAccess": {
      const other = b as typeof a;
      return a.accessor === other.accessor && sameTree(a.object, other.object);
    }
    case "sensor":
    case "actuator": {
      const other = b as typeof a;
      return (
        a.tileDef === other.tileDef &&
        a.incomplete === other.incomplete &&
        sameSlots(a.anons, other.anons) &&
        sameSlots(a.parameters, other.parameters) &&
        sameSlots(a.modifiers, other.modifiers)
      );
    }
    case "literal":
    case "variable":
    case "output":
    case "modifier":
      return a.tileDef === (b as typeof a).tileDef;
    default: {
      const _exhaustive: never = a;
      return false;
    }
  }
}

// ---- Append Position ----

/** The context, provider gate, catalogs, registries, result, tiles and trials the suggesters of one question share. */
interface AppendEnv {
  readonly context: InsertionContext;
  readonly providersSeen: ProviderGate;
  readonly catalogs: ReadonlyList<ITileCatalog>;
  readonly conversions: IConversionRegistry;
  readonly types: ITypeRegistry;
  readonly availableWhenResult: TypeId | undefined;
  readonly result: TileSuggestionResult;
  /** The tiles before the position (see `InsertionContext.tilesBefore`). */
  readonly tiles: ReadonlyList<IBrainTileDef>;
  /** The number of unmatched opening parentheses among `tiles` (see `countUnclosedParens`). */
  readonly unclosedParenDepth: number;
  /** The trials over `tiles`, each made once (see `PlacementTrials`). */
  readonly trials: PlacementTrials;
  /** The accessor tiles offered after a value of each struct type (see `offeredAccessorsAt`). */
  readonly accessorsOf: OfferedAccessors;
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

/** Whether a level of `spine` holds a value its tier turned away (`SpineLevel.turnedAwayAt`). */
function holdsTurnedAwayValue(spine: AppendSpine): boolean {
  for (let i = 0; i < spine.levels.size(); i++) {
    if (spine.levels.get(i).turnedAwayAt !== undefined) return true;
  }
  return false;
}

/**
 * Whether the expression of the level at index `at` of `spine` is the whole
 * value of a level holding a value its tier turned away (`turnedAwayAt`), or
 * the whole inside of groups that are.
 */
function standsTurnedAway(spine: AppendSpine, at: number): boolean {
  if (at < 0) return false;
  const standing = enclosingLevel(spine, at, kStandingLevelKinds);
  if (standing === undefined || standing.turnedAwayAt === undefined) return false;
  return isWholeValueOf(spine, spine.levels.indexOf(standing), at);
}

/**
 * Whether `open`, an open call on `spine`, can be closed: the parse of its
 * reading does not mark it `incomplete`, no parameter word must get a value
 * first or holds an unfinished one (`awaitedWord` is the word lone at the
 * append position, if any; see `hasParametersNeedingValues`), and no value of
 * it in `openValues` waits for a reader (see `hasValueWaitingForReader`).
 */
function callIsComplete(
  open: OpenCall,
  awaitedWord: ParameterSlotExpr | undefined,
  openValues: ReadonlyList<Expr>,
  spine: AppendSpine,
  env: AppendEnv
): boolean {
  return (
    open.call.incomplete !== true &&
    !hasParametersNeedingValues(open.call, awaitedWord) &&
    !hasValueWaitingForReader(open, openValues, spine, env)
  );
}

/**
 * The value types accepted where an expression stands (see `acceptedTypesAt`).
 * `underPrefix` lists the prefix operators the expression is the operand of,
 * innermost first, with nothing but groups between them; `targets` and
 * `asOperand` describe where the outermost of them stands, or the expression
 * itself when it stands under none: a value is accepted by one of `targets`
 * (see `ValueTarget`), and `targets` is undefined when nothing restricts it.
 * `asOperand` tells whether it stands as an operator's operand rather than as
 * the whole value of an argument or of an assignment, or of a group that is
 * (see `fitWhereStanding`).
 */
interface AcceptedTypes {
  readonly targets: ReadonlyList<ValueTarget> | undefined;
  readonly asOperand: boolean;
  readonly underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>;
}

/** What is accepted where nothing restricts an expression. */
const kNothingRestricts: AcceptedTypes = { targets: undefined, asOperand: false, underPrefix: kNoPrefixOperators };

/**
 * What is accepted where an expression ending at the append position stands,
 * when it is the node of the level at index `from` of `spine`, or the operand
 * of the prefix operators `inner` (innermost first) there: the prefix
 * operators it stands under, `inner` and then those of the prefix operand
 * levels out to the first standing level; and there, where the outermost of
 * them stands, the targets of the argument holding it (`openValueTargets`),
 * the right-operand type of the infix operator whose right operand it is
 * (`rightOperandType`; an overload taking nil on the right counts for the nil
 * literal alone), or the assignment target's type. Undefined targets at the
 * side's expression, or for an open right operand.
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
  if (standing === undefined) return { targets: undefined, asOperand: false, underPrefix };
  const asOperand = !isWholeValueOf(spine, standingAt, outerAt);
  if (standing.kind === "argumentValue" && standing.turnedAwayAt !== undefined) {
    // A value its tier turned away stands where a bare value starts, for any open call.
    return { targets: List.from([bareValueTarget(standing.turnedAwayAt, undefined, env)]), asOperand, underPrefix };
  }
  if (standing.kind === "argumentValue" && standing.owner !== undefined) {
    return { targets: openValueTargets(standing.owner, standing.node, spine, env), asOperand, underPrefix };
  }
  const parent = standingAt > 0 ? spine.levels.get(standingAt - 1).node : undefined;
  if (standing.kind === "rightOperand" && parent?.kind === "binaryOp") {
    const takesNil = isNilLiteralExpr(standing.node, env.types);
    const rhsType = rightOperandType(parent, env.conversions, env.types, !takesNil);
    return {
      targets: rhsType !== undefined ? List.from([fixedTarget(rhsType)]) : undefined,
      asOperand: true,
      underPrefix,
    };
  }
  if (standing.kind === "assignedValue" && parent?.kind === "assignment") {
    const targetType = assignmentTargetType(parent.target);
    const targets = targetType !== undefined ? List.from([fixedTarget(targetType)]) : undefined;
    return { targets, asOperand, underPrefix };
  }
  return { targets: undefined, asOperand: false, underPrefix };
}

/**
 * Suggests the tiles that start the operand missing at the append position,
 * where the leaf of `spine` is a hole or an empty open group, typed by the
 * operator expecting it (`incompleteExprExpectedType`), or, where its overloads
 * share no right-operand type, by the types it resolves over
 * (`resolvingTarget`); under prefix operators, by them (`acceptedTypesAt`). In
 * an argument value: an argument's operand starts (`suggestOperandStart`);
 * elsewhere the value-producing expression tiles (`suggestExpressionTiles`),
 * statement-level sensors among them under a prefix operator. The nil literal
 * joins where `missingOperandTakesNil` holds, and in an empty group that is an
 * argument's whole value.
 */
function suggestMissingOperand(spine: AppendSpine, env: AppendEnv): void {
  const leaf = spine.leaf;
  if (leaf.kind !== "hole" && leaf.kind !== "emptyGroup") return;
  const { context, catalogs, conversions, types, result } = env;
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
  // A right operand whose type the overloads do not agree on holds a value of
  // each type to that type where the operator resolves over it.
  const resolving =
    parent?.kind === "binaryOp" && expectedType === undefined ? resolvingTarget(parent, env) : undefined;
  // In an argument value the operand takes the operator's type, the types the
  // operator resolves over, or else the argument's targets; an argument that
  // takes every value constrains nothing, and an operand inside it is offered
  // as at the side's root.
  if (region.kind === "argumentValue" && region.owner !== undefined) {
    const owner = region.owner;
    const wholeValue =
      !(leaf.kind === "hole" && leaf.parent !== undefined) &&
      isWholeValueOf(spine, spine.levels.indexOf(region), leafAt);
    const targets =
      expectedType !== undefined
        ? List.from([fixedTarget(expectedType)])
        : resolving !== undefined
          ? List.from([resolving])
          : openValueTargets(owner, region.node, spine, env);
    // In an empty group that is the argument's whole value, the nil literal is
    // held to its own type as every value there is: for a bare value, by the
    // trial of a value of the nil type where the bare value starts.
    const groupTakesNil =
      leaf.kind === "emptyGroup" &&
      region.node === leaf.level.node &&
      targets.toArray().some((target) => target(CoreTypeIds.Nil) !== undefined);
    suggestOperandStart(targets, env, {
      everyValue:
        expectedType === undefined &&
        resolving === undefined &&
        openValueTakesEveryValue(owner, region.node, spine, env),
      offerNil: takesNil || groupTakesNil,
      asOperand: underPrefix.size() > 0 ? prefixed.asOperand : !wholeValue,
      underPrefix,
      readsPlaced,
      wholeGroup: leaf.kind === "emptyGroup",
    });
    return;
  }
  // Elsewhere it takes the operator's type, the types the operator resolves
  // over, or else `context.expectedType`.
  const assignedValue = enclosingLevel(spine, leafAt, kAssignedValueKinds);
  const wholeAssignedValue =
    leaf.kind === "hole"
      ? leaf.parent?.kind === "assignment"
      : assignedValue !== undefined && isWholeValueOf(spine, spine.levels.indexOf(assignedValue), leafAt);
  suggestExpressionTiles(
    env,
    expectedType ?? context.expectedType,
    true,
    parent?.kind === "unaryOp",
    underPrefix.size() > 0 ? prefixed.asOperand : !wholeAssignedValue,
    underPrefix,
    readsPlaced,
    leaf.kind === "emptyGroup",
    resolving
  );
  if (takesNil) suggestNilLiteral(context.ruleSide, catalogs, result);
}

/**
 * The target of the missing right operand of `operation`, an infix operator
 * whose overloads share no right-operand type over its left operand's type: a
 * value of each type is held to its own type where the operator resolves over
 * the two (`resolveBinaryOperator`), and to none elsewhere. Undefined where the
 * left operand has no type.
 */
function resolvingTarget(operation: BinaryOpExpr, env: AppendEnv): ValueTarget | undefined {
  const leftType = valueTypeOf(operation.left, env.conversions, env.types);
  if (leftType === undefined) return undefined;
  const op = operation.operator.op;
  return (valueType) =>
    resolveBinaryOperator(op, leftType, valueType, env.conversions) !== undefined ? valueType : undefined;
}

/**
 * Suggests the tiles valid after `expr`, a reading of the tiles before the
 * position, read from `spine`, its append spine: none while an open call's
 * result waits for a reader and does not stay readable there
 * (`resultStaysReadable`); else a missing operand's start; for a value or call
 * result waiting for a reader, only its readers and what may stand before
 * them; otherwise a lone parameter word's value, the arguments the open calls
 * take, as their trials place them, from those inside the innermost unclosed
 * group up to the first whose value or result waits for a reader; the infix
 * operators an enclosing expression takes, accessors, close paren.
 */
function suggestAppendTiles(expr: Expr, spine: AppendSpine, env: AppendEnv): void {
  const { context, providersSeen, catalogs, conversions, types, result } = env;
  const leaf = spine.leaf;

  // The parameter word lone at the end of the innermost call, whose value an operand appended here starts.
  const word = leaf.kind === "callEnd" ? leaf.word : undefined;
  const awaitedWordOf = (call: ActuatorExpr | SensorExpr) =>
    leaf.kind === "callEnd" && leaf.call.call === call ? word : undefined;
  const openValues = openArgumentValuesOf(spine);
  const isComplete = (open: OpenCall) => callIsComplete(open, awaitedWordOf(open.call), openValues, spine, env);
  const resultWaitsForReader = (open: OpenCall) =>
    waitsForReader(open.call, acceptedTypesAt(spine, spine.levels.indexOf(open.enclosing), env), env);
  // The closing parenthesis of the innermost unclosed group passes `open` when
  // `open` is complete and its result does not wait for a reader where it
  // stands, or `open` is the whole content of that group and a reader reads the
  // closed group: a closing parenthesis around more than the call would end a
  // waiting result unread.
  const walksPast = (open: OpenCall) =>
    isComplete(open) && (!resultWaitsForReader(open) || callReadAsClosedGroup(open, spine, env));

  // An open call whose result waits for a reader takes a tile into its
  // arguments only where that result stays readable at the position (see
  // `resultStaysReadable`). Right after its own last tile, with the call
  // complete, its readers read the result.
  for (let i = 0; i < spine.calls.size(); i++) {
    const open = spine.calls.get(i);
    const readsResultNext = leaf.kind === "callEnd" && leaf.call === open && isComplete(open);
    if (readsResultNext || !resultWaitsForReader(open)) continue;
    if (!resultStaysReadable(open, spine, env)) return;
  }

  // A reading that holds a value its tier turned away offers only the readers
  // of that whole value and what may stand before them, below.
  const heldValue = holdsTurnedAwayValue(spine);
  if (leaf.kind !== "callEnd" && leaf.kind !== "value") {
    if (!heldValue) suggestMissingOperand(spine, env);
    return;
  }
  // The expression an accessor appended here reads, and the level it stands at.
  let primary: Expr | undefined;
  let primaryAt = -1;
  if (leaf.kind === "value") {
    primary = leaf.expr;
    primaryAt = spine.levels.indexOf(leaf.level);
  } else if (leaf.call.enclosing.kind !== "statementRoot" && isComplete(leaf.call)) {
    primary = leaf.call.call;
    primaryAt = spine.levels.indexOf(leaf.call.enclosing);
  }
  const primaryType = primary !== undefined ? valueTypeOf(primary, conversions, types) : undefined;
  const accepted = primary !== undefined ? acceptedTypesAt(spine, primaryAt, env) : kNothingRestricts;
  // A value or call result that waits for a reader where it stands, or, in a
  // reading that holds one, the whole value its tier turned away, whatever its
  // type, takes its accessors, restricted to the accepted types, and the infix
  // operators that read it, or the prefix operator expression over it, as their
  // own left operand with an accepted result, and only the tiles that may stand
  // before them: the close paren where a reader reads the closed group, and the
  // innermost call's own argument tiles.
  const waiting =
    primary !== undefined &&
    primaryType !== undefined &&
    (heldValue ? standsTurnedAway(spine, primaryAt) : waitsForReader(primary, accepted, env));
  if (primary !== undefined && primaryType !== undefined && waiting) {
    const offeredBefore = result.exact.size() + result.withConversion.size();
    suggestAccessorTiles(env, result, primaryType, accepted);
    const reading = infixOperatorsReading(spine, primary, primaryType, accepted, env);
    suggestInfixOperators(context, providersSeen, catalogs, conversions, types, result, (op) =>
      reading.contains(op) ? infixBinding(spine, op)?.level.node : undefined
    );
    // With no accessor or infix operator reading the expression, nothing is offered.
    if (result.exact.size() + result.withConversion.size() > offeredBefore) {
      // The closing parenthesis of an unclosed group holding exactly the
      // waiting expression, under the prefix operators over it, is offered
      // where a reader reads the closed group.
      if (readsGroupAround(spine, primary, primaryType, env)) suggestCloseParenIfNeeded(env);
      if (leaf.kind === "callEnd") {
        suggestArgumentsBeforeReader(leaf.call, word, spine, env);
      }
    }
    return;
  }
  if (heldValue) return;

  // An argument tile goes into a call whose result waits for a reader only
  // where the call stays readable with it placed (see `readableWith`); the
  // call is the one the tile's trial names, or for the value of a lone
  // parameter word, that word's call.
  const keepsOf = new Dict<number, ArgumentKeeps>();
  const keepsFor = (callAt: number | undefined): ArgumentKeeps | undefined => {
    if (callAt === undefined) return undefined;
    const known = keepsOf.get(callAt);
    if (known !== undefined) return known;
    const open = spine.calls.find((call) => call.call.span.from === callAt);
    if (open === undefined || !resultWaitsForReader(open)) return undefined;
    const keeps = readableWith(open, spine, env);
    keepsOf.set(callAt, keeps);
    return keeps;
  };

  // A parameter word lone at the end takes its value: a value placed right
  // after it is the word's value, never a bare value.
  if (leaf.kind === "callEnd" && word !== undefined) {
    const keeps = keepsFor(leaf.call.call.span.from);
    const kept = (valueType: TypeId) => keeps?.value(valueType) ?? true;
    suggestValueStart(wordValueStart(word, leaf.call, spine, env), kept, () => kept(kUndeclaredType), env);
  }

  // The open calls inside the innermost unclosed group, innermost first, up to
  // the first one whose value waits for a reader, or whose result does where
  // the call does not stand directly in that group (such a call is the last
  // of them anyway): their words are offered where their trials
  // place them (see `suggestArgumentWords`), but those of a call whose value
  // waits, and a bare value starts for one of them (see
  // `suggestBareValueStart`). Each tile is judged by its own trial; after a
  // lone parameter word, a word's trial shows the lone word stranded unless an
  // option of a choice takes it without its value.
  const segment = segmentCalls(spine);
  const argumentCalls = List.empty<OpenCall>();
  const wordCalls = List.empty<OpenCall>();
  for (let i = segment.size() - 1; i >= 0; i--) {
    const open = segment.get(i);
    const valuePending = hasValueWaitingForReader(open, openValues, spine, env);
    argumentCalls.push(open);
    if (!valuePending) wordCalls.push(open);
    if (valuePending || (open.enclosing.kind !== "group" && resultWaitsForReader(open))) break;
  }
  const valueCalls = argumentCalls;
  suggestArgumentWords(wordCalls, env, (tileDef, trial) => keepsFor(trial.call)?.word(tileDef, trial) ?? true);
  if (word === undefined) {
    const keptBy = (valueType: TypeId) => keepsFor(env.trials.ofValue(env.tiles.size(), valueType).call);
    suggestBareValueStart(
      valueCalls,
      spine,
      env,
      (valueType) => keptBy(valueType)?.value(valueType) ?? true,
      () => keptBy(kUndeclaredType)?.everyValue ?? true
    );
  }

  // Each infix operator an enclosing expression takes, typed by the expression
  // it binds to, when every call it ends is complete and none it ends but its
  // left operand leaves a result waiting for a reader where it stands (see
  // `waitsForReader`), which no reader can then follow; the assignment
  // operator only where that expression stands outside every argument value.
  suggestInfixOperators(context, providersSeen, catalogs, conversions, types, result, (op) => {
    const binding = infixBinding(spine, op);
    if (binding === undefined) return undefined;
    for (let i = 0; i < binding.closes.size(); i++) {
      const closed = binding.closes.get(i);
      if (!isComplete(closed)) return undefined;
      if (closed.call !== binding.level.node && resultWaitsForReader(closed)) return undefined;
    }
    if (op.op.id === CoreOpId.Assign && insideArgumentValue(spine, binding.level)) return undefined;
    return binding.level.node;
  });

  // The accessors of the value, or of the innermost call's result when that call
  // is complete and an enclosing expression takes it, restricted to the accepted types.
  if (primary !== undefined) {
    suggestAccessorTiles(env, result, primaryType, accepted);
  }

  // The close paren when the walk goes past every call inside the open group, or
  // when `expr` is a closed group with unclosed parentheses before it.
  let walksPastSegment = true;
  for (let i = 0; i < segment.size(); i++) {
    if (!walksPast(segment.get(i))) walksPastSegment = false;
  }
  if (spine.groupBarrier >= 0 ? walksPastSegment : expr.parenGroup === "closed") {
    suggestCloseParenIfNeeded(env);
  }
}

/** The tile indices of the calls of `calls`. */
function callTilesOf(calls: ReadonlyList<OpenCall>): ReadonlyList<number> {
  const at = List.empty<number>();
  for (let i = 0; i < calls.size(); i++) at.push(calls.get(i).call.span.from);
  return at.asReadonly();
}

/** The tile of a sensor or actuator call. */
type CallTile = (ActuatorExpr | SensorExpr)["tileDef"];

/**
 * The distinct word tiles, in `catalogs`, of the modifiers and parameters the
 * call whose tile is `callTile` declares, in the order of their first slots.
 */
function declaredWords(callTile: CallTile, catalogs: ReadonlyList<ITileCatalog>): ReadonlyList<IBrainTileDef> {
  const words = List.empty<IBrainTileDef>();
  const seen = new UniqueSet<string>();
  const argSlots = callTile.action.callDef.argSlots;
  for (let i = 0; i < argSlots.size(); i++) {
    const slot = argSlots.get(i);
    if (!isDeclaredArgSlot(slot) || slot.argSpec.anonymous === true || seen.has(slot.argSpec.tileId)) continue;
    seen.add(slot.argSpec.tileId);
    const tileDef = findTileInCatalogs(slot.argSpec.tileId, catalogs);
    if (tileDef !== undefined) words.push(tileDef);
  }
  return words.asReadonly();
}

/**
 * Suggests, as exact matches, the modifier and parameter words the calls of
 * `calls` declare that one of those calls takes when placed at the position:
 * the word's trial (see `PlacementTrials.of`) names one of them and shows no
 * problem, and `keeps` holds of it where given. A word needing a provider is
 * offered when the provider gate passes it.
 */
function suggestArgumentWords(
  calls: ReadonlyList<OpenCall>,
  env: AppendEnv,
  keeps?: (word: IBrainTileDef, trial: PlacementTrial) => boolean
): void {
  const at = callTilesOf(calls);
  const asked = new UniqueSet<string>();
  for (let c = 0; c < calls.size(); c++) {
    const words = declaredWords(calls.get(c).call.tileDef, env.catalogs);
    for (let i = 0; i < words.size(); i++) {
      const tileDef = words.get(i);
      if (asked.has(tileDef.tileId)) continue;
      asked.add(tileDef.tileId);
      if (!env.providersSeen(tileDef)) continue;
      const trial = env.trials.of(tileDef);
      if (trial.call === undefined || trial.holdsProblem || !at.contains(trial.call)) continue;
      if (keeps !== undefined && !keeps(tileDef, trial)) continue;
      env.result.exact.push({ tileDef, compatibility: TileCompatibility.Exact, conversionCost: 0 });
    }
  }
}

/**
 * Suggests the tiles that start a bare value at the position for one of the
 * calls of `calls` on `spine` (see `bareValueStartAt`), a value of each type
 * where `keeps` holds of it: a value tile and a prefix operator by the trial
 * of a value of its own type, every value where the argument a value of a
 * type no argument declares goes to takes every value and `everyValueKept`
 * holds, the nil literal by its own trial, and the open paren where a value
 * of a type some anonymous argument declares, or of none, starts.
 */
function suggestBareValueStart(
  calls: ReadonlyList<OpenCall>,
  spine: AppendSpine,
  env: AppendEnv,
  keeps: (valueType: TypeId) => boolean,
  everyValueKept: () => boolean
): void {
  const start = bareValueStartAt(calls, spine, env);
  if (start !== undefined) suggestValueStart(start, keeps, everyValueKept, env);
}

/** Whether `target` holds a value of one of `types` to some type. */
function someTypeTaken(types: ReadonlyList<TypeId>, target: ValueTarget): boolean {
  for (let i = 0; i < types.size(); i++) {
    if (target(types.get(i)) !== undefined) return true;
  }
  return false;
}

/**
 * A bare value starting at the position (see `bareValueStartAt`): the target
 * of a value of each type, whether a value of a type no argument declares goes
 * to an argument that takes every value, whether an infix operator reads a
 * placed struct tile, and the types a group's value may have there.
 */
interface BareValueStart {
  readonly target: ValueTarget;
  readonly everyValue: boolean;
  readonly readsPlaced: PlacedValueReading;
  readonly groupTypes: ReadonlyList<TypeId>;
}

/**
 * A bare value starting at the position for one of the calls of `calls` on
 * `spine`, each type asked by its own trial (see `bareValueTarget`); undefined
 * where none of them declares an anonymous argument, so no trial runs there.
 * `readsPlaced` asks from the call the trial of a value of the tile's own type
 * names, else from the innermost call; where the parser places the value an
 * accessor or operator makes of the tile in another call, the two can differ.
 * `groupTypes` are those of `bareValueTypes`.
 */
function bareValueStartAt(
  calls: ReadonlyList<OpenCall>,
  spine: AppendSpine,
  env: AppendEnv
): BareValueStart | undefined {
  if (!declaresAnonymousArgument(calls)) return undefined;
  const groupTypes = bareValueTypes(calls, env.catalogs);
  const at = callTilesOf(calls);
  const start = env.tiles.size();
  const ownerOf = (tileDef: IBrainTileDef): OpenCall => {
    const valueType = getTileOutputType(tileDef);
    const trial = valueType !== undefined ? env.trials.ofValue(start, valueType) : undefined;
    const index = trial?.call !== undefined ? at.indexOf(trial.call) : -1;
    return calls.get(index >= 0 ? index : 0);
  };
  return {
    target: bareValueTarget(start, at, env),
    everyValue: bareValueTakesEveryValue(start, at, env),
    readsPlaced: (tileDef) => placedValueReading(argumentValueStart(spine, ownerOf(tileDef)), spine, env)(tileDef),
    groupTypes,
  };
}

/** Whether one of the calls of `calls` declares an anonymous argument. */
function declaresAnonymousArgument(calls: ReadonlyList<OpenCall>): boolean {
  for (let c = 0; c < calls.size(); c++) {
    const argSlots = calls.get(c).call.tileDef.action.callDef.argSlots;
    for (let i = 0; i < argSlots.size(); i++) {
      const slot = argSlots.get(i);
      if (isDeclaredArgSlot(slot) && slot.argSpec.anonymous === true) return true;
    }
  }
  return false;
}

/** The distinct types of the anonymous arguments the calls of `calls` declare (see `anonymousSlotType`). */
function declaredAnonymousTypes(calls: ReadonlyList<OpenCall>, catalogs: ReadonlyList<ITileCatalog>): List<TypeId> {
  const types = List.empty<TypeId>();
  for (let c = 0; c < calls.size(); c++) {
    const callTile = calls.get(c).call.tileDef;
    const argSlots = callTile.action.callDef.argSlots;
    for (let i = 0; i < argSlots.size(); i++) {
      const typeId = anonymousSlotType(callTile, i, catalogs);
      if (typeId !== undefined && !types.contains(typeId)) types.push(typeId);
    }
  }
  return types;
}

/** The types a bare value of one of `calls` is asked by: the declared anonymous types and `kUndeclaredType`. */
function bareValueTypes(calls: ReadonlyList<OpenCall>, catalogs: ReadonlyList<ITileCatalog>): ReadonlyList<TypeId> {
  const types = declaredAnonymousTypes(calls, catalogs);
  types.push(kUndeclaredType);
  return types.asReadonly();
}

/**
 * Where the value `open`, an open call on `spine`, waits for at the position
 * starts: the value of its parameter word lone at the position, or its last
 * value on the spine where that value is not settled -- unfinished (see
 * `isCompleteValueExpr`), holding an open group or call (`opensInsideValue`),
 * or a bare value that waits for a reader (`valueWaitsForReader`). `typeId` is
 * the parameter's type for a parameter's value, undefined for a bare value.
 * Undefined when the call waits for no such value.
 */
function pendingValueOf(
  open: OpenCall,
  spine: AppendSpine,
  env: AppendEnv
): { start: number; typeId: TypeId | undefined } | undefined {
  const leaf = spine.leaf;
  if (leaf.kind === "callEnd" && leaf.call === open && leaf.word !== undefined) {
    return { start: leaf.word.at + 1, typeId: leaf.word.expr.tileDef.dataType };
  }
  const at = spine.levels.indexOf(open.enclosing) + 1;
  const level = at < spine.levels.size() ? spine.levels.get(at) : undefined;
  if (level === undefined || level.owner !== open) return undefined;
  const unfinished = !isCompleteValueExpr(level.node) || opensInsideValue(spine, at);
  const call = open.call;
  for (let i = 0; i < call.parameters.size(); i++) {
    const slot = call.parameters.get(i);
    if (slot.expr.kind === "parameter" && slot.expr.value === level.node) {
      return unfinished ? { start: slot.at + 1, typeId: slot.expr.tileDef.dataType } : undefined;
    }
  }
  for (let i = 0; i < call.anons.size(); i++) {
    const slot = call.anons.get(i);
    if (slot.expr !== level.node) continue;
    const pending = unfinished || valueWaitsForReader(open, level.node, spine, env);
    return pending ? { start: slot.at, typeId: undefined } : undefined;
  }
  return undefined;
}

/**
 * Whether a group or a call stands open inside the argument value whose level
 * is at index `at` of `spine`: an unclosed group level after it, or an open
 * call whose enclosing level is it or one after it.
 */
function opensInsideValue(spine: AppendSpine, at: number): boolean {
  if (spine.groupBarrier > at) return true;
  for (let i = 0; i < spine.calls.size(); i++) {
    if (spine.levels.indexOf(spine.calls.get(i).enclosing) >= at) return true;
  }
  return false;
}

/**
 * Whether a reader reads `value`, a complete value or call result of
 * `valueType` that is the whole content of the unclosed group whose level is
 * at index `groupAt` of `spine`, once that group is closed: an accessor of its
 * type whose field is accepted where the closed group stands, or an infix
 * operator that takes the closed group as its own left operand with an
 * accepted result (`infixOperatorsReading` on the spine with the group closed,
 * see `spineWithValueAt`). Inside an argument value that only arithmetic
 * extends, a comparison reads the value inside the group and not after it.
 */
function readsClosedGroup(
  spine: AppendSpine,
  groupAt: number,
  value: Expr,
  valueType: TypeId,
  env: AppendEnv
): boolean {
  if (groupAt < 1) return false;
  const calls = List.empty<OpenCall>();
  for (let i = 0; i < spine.calls.size(); i++) {
    const open = spine.calls.get(i);
    if (spine.levels.indexOf(open.enclosing) < groupAt) calls.push(open);
  }
  const closed = spineWithValueAt(spine, groupAt - 2, spine.levels.get(groupAt - 1), calls);
  const accepted = acceptedTypesAt(closed, groupAt - 1, env);
  const accessors: TileSuggestionResult = { exact: List.empty(), withConversion: List.empty() };
  suggestAccessorTiles(env, accessors, valueType, accepted);
  if (accessors.exact.size() + accessors.withConversion.size() > 0) return true;
  return infixOperatorsReading(closed, value, valueType, accepted, env).size() > 0;
}

/**
 * Whether `value`, a complete value or call result of `valueType` on `spine`,
 * under the prefix operators over it with no group between them (see
 * `prefixedValues`), is the whole content of an unclosed group whose closed
 * form a reader reads (see `readsClosedGroup`).
 */
function readsGroupAround(spine: AppendSpine, value: Expr, valueType: TypeId, env: AppendEnv): boolean {
  const reads = prefixedValues(spine, value, valueType, env.conversions);
  const outer = reads.get(reads.size() - 1);
  if (outer.at < 0) return false;
  const level = spine.levels.get(outer.at);
  if (level.kind !== "group" || level.node !== outer.expr) return false;
  return readsClosedGroup(spine, outer.at, outer.expr, outer.type, env);
}

/**
 * Whether `open`, an open call on `spine`, under the prefix operators over it,
 * is the whole content of an unclosed group whose closed form a reader reads
 * (see `readsGroupAround`).
 */
function callReadAsClosedGroup(open: OpenCall, spine: AppendSpine, env: AppendEnv): boolean {
  const resultType = valueTypeOf(open.call, env.conversions, env.types);
  if (resultType === undefined) return false;
  return readsGroupAround(spine, open.call, resultType, env);
}

/**
 * Whether `open`, an open call on `spine` whose result waits for a reader,
 * stays readable at the position: the call is the whole content of an
 * unclosed group whose closed form a reader reads (`callReadAsClosedGroup`);
 * the call takes a word that ends it (`takesEndingWord`), tried at the
 * position where no value is pending (`pendingValueOf`), after a value of a
 * parameter's type standing for a pending parameter's value, and for a
 * pending bare value where some type of `bareValueTypes` keeps the call
 * readable (`readableValueTypes`); or an infix operator reads its result
 * (`infixReadsCallResult`).
 */
function resultStaysReadable(open: OpenCall, spine: AppendSpine, env: AppendEnv): boolean {
  if (callReadAsClosedGroup(open, spine, env)) return true;
  const pending = pendingValueOf(open, spine, env);
  if (pending === undefined) {
    if (takesEndingWord(callAtOf(open), (word) => env.trials.of(word), env)) return true;
  } else if (pending.typeId !== undefined) {
    const typeId = pending.typeId;
    const trialOf = (word: IBrainTileDef) => env.trials.ofAfterValue(pending.start, typeId, word);
    if (takesEndingWord(callAtOf(open), trialOf, env)) return true;
  } else {
    const types = readableValueTypes(open, pending.start, spine, env);
    const asked = bareValueTypes(List.from([open]), env.catalogs).toArray();
    if (types === undefined || asked.some((valueType) => types(valueType))) return true;
  }
  return infixReadsCallResult(open, spine, acceptedTypesAt(spine, spine.levels.indexOf(open.enclosing), env), env);
}

/** A call a word may end: its tile, at index `at` of the tiles its trials parse. */
interface CallAt {
  readonly tileDef: CallTile;
  readonly at: number;
}

/** The tile of the open call `open` and where it stands. */
function callAtOf(open: OpenCall): CallAt {
  return { tileDef: open.call.tileDef, at: open.call.span.from };
}

/**
 * Whether `trial`, the trial of the word tile `word`, places it in `call` with
 * no problem as a word the call ends with: a modifier, or the word of a
 * parameter that declares `optionalValue`, with which as its last tile the
 * call is complete (`PlacementTrial.callComplete`).
 */
function endsCall(call: CallAt, word: IBrainTileDef, trial: PlacementTrial): boolean {
  if (trial.call !== call.at || trial.holdsProblem || trial.slotId === undefined || !trial.callComplete) return false;
  if (word.kind === "modifier") return true;
  const slot = call.tileDef.action.callDef.argSlots.get(trial.slotId);
  return slot !== undefined && isDeclaredArgSlot(slot) && slot.argSpec.optionalValue === true;
}

/**
 * Whether `call` takes a word that ends it (see `endsCall`): one of its
 * declared words, each tried once by `trialOf`, which places it where the
 * question stands.
 */
function takesEndingWord(call: CallAt, trialOf: (word: IBrainTileDef) => PlacementTrial, env: AppendEnv): boolean {
  const words = declaredWords(call.tileDef, env.catalogs);
  for (let i = 0; i < words.size(); i++) {
    if (endsCall(call, words.get(i), trialOf(words.get(i)))) return true;
  }
  return false;
}

/**
 * Whether accessors may read `tileDef` placed where a value starts (see
 * `reachThroughAccessors`): not for a struct-valued sensor whose result does
 * not stay readable once placed. It stays readable when the value is the
 * whole content of an unclosed group (`wholeGroup`), which can close before
 * the accessor; when the parse reads the call complete alone
 * (`PlacementTrials.placedCallComplete`); or when one word placed right after
 * its tile ends it (`takesEndingWord`). A sensor whose ending word another
 * tile must precede is the limit of invariant 22 of
 * `tile-suggestions.instructions.md`.
 */
function accessorsMayRead(tileDef: IBrainTileDef, env: AppendEnv, wholeGroup: boolean): boolean {
  if (wholeGroup || tileDef.kind !== "sensor") return true;
  const outputType = getTileOutputType(tileDef);
  if (outputType === undefined || env.types.get(outputType)?.coreType !== NativeType.Struct) return true;
  if (env.trials.placedCallComplete(tileDef)) return true;
  const placed: CallAt = { tileDef: tileDef as BrainTileSensorDef, at: env.tiles.size() };
  return takesEndingWord(placed, (word) => env.trials.ofAfter([tileDef], word), env);
}

/** An argument value with no tile placed: the one a call's next tiles start. */
const kUnplacedValue: Expr = { nodeId: 0, kind: "empty" };

/**
 * Whether some infix operator reads the result of `open`, an open call on
 * `spine` standing where `accepted` says (see `infixOperatorsReading`), once
 * the call's last argument value is complete. That value stands at the
 * argument value level the call owns on `spine`, or at the one its next value
 * opens (see `spineWithValueAt`). `throughPrefix` is as for
 * `infixOperatorsReading`.
 */
function infixReadsCallResult(
  open: OpenCall,
  spine: AppendSpine,
  accepted: AcceptedTypes,
  env: AppendEnv,
  throughPrefix = true
): boolean {
  const resultType = valueTypeOf(open.call, env.conversions, env.types);
  if (resultType === undefined) return false;
  const enclosingAt = spine.levels.indexOf(open.enclosing);
  const owned = enclosingAt + 1 < spine.levels.size() ? spine.levels.get(enclosingAt + 1) : undefined;
  const valueLevel = owned !== undefined && owned.owner === open ? owned : argumentValueLevel(open, kUnplacedValue);
  const calls = spine.calls.slice(0, spine.calls.indexOf(open) + 1);
  const afterValue = spineWithValueAt(spine, enclosingAt, valueLevel, calls);
  return infixOperatorsReading(afterValue, open.call, resultType, accepted, env, throughPrefix).size() > 0;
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
 * spine as it stands with the tile placed (see `spineWithValueAt`), of the
 * tile itself and no prefix operator expression over it. A sensor tile is
 * asked as the picker asks once it is placed: right after it when the parse
 * reads it complete with no argument (see `PlacementTrials.placedCallComplete`),
 * else once its last argument value is complete (`infixReadsCallResult`).
 * False for a tile whose type is not a struct.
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
    if (node.kind !== "sensor" || env.trials.placedCallComplete(tileDef)) {
      const withValue = spineWithValueAt(spine, start.at, level, start.calls);
      return infixOperatorsReading(withValue, node, valueType, accepted, env, false).size() > 0;
    }
    const open = openCallAt(node, level);
    const calls = List.from(start.calls.toArray());
    calls.push(open);
    return infixReadsCallResult(open, spineWithValueAt(spine, start.at, level, calls), accepted, env, false);
  };
}

/**
 * The placement-valid infix operators of the catalogs that read `primary`, a
 * complete value or call result of `primaryType` standing where `accepted`
 * says, appended at the position of `spine`: each takes as its own left
 * operand (`infixBinding`) `primary` or, `throughPrefix`, a prefix operator
 * expression over it (`prefixedValues`), is one the picker offers over that
 * expression's type (`operatorHasFirstOperandOverload`, as
 * `suggestInfixOperators` tests), and resolves over it to a result accepted
 * where that expression stands (`resolvesToResultAccepted`); or it is the
 * assignment operator and `assignmentReads` holds.
 */
function infixOperatorsReading(
  spine: AppendSpine,
  primary: Expr,
  primaryType: TypeId,
  accepted: AcceptedTypes,
  env: AppendEnv,
  throughPrefix = true
): ReadonlyList<BrainTileOperatorDef> {
  const prefixed = prefixedValues(spine, primary, primaryType, env.conversions);
  const reads = throughPrefix ? prefixed : prefixed.slice(0, 1);
  const reading = List.empty<BrainTileOperatorDef>();
  for (let ci = 0; ci < env.catalogs.size(); ci++) {
    const allTiles = env.catalogs.get(ci).getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);
      if (tileDef.hidden || tileDef.deprecated || tileDef.kind !== "operator") continue;
      const opDef = tileDef as BrainTileOperatorDef;
      if (opDef.op.parse.fixity !== "infix" || !isPlacementValid(tileDef, env.context.ruleSide)) continue;
      const binding = infixBinding(spine, opDef);
      const read = binding !== undefined ? prefixedValueAt(reads, binding.level.node) : undefined;
      if (binding === undefined || read === undefined) continue;
      // The prefix operators over the expression read stand over the operator's result.
      const standing: AcceptedTypes = { ...accepted, underPrefix: accepted.underPrefix.slice(read.depth) };
      if (opDef.op.id === CoreOpId.Assign) {
        if (assignmentReads(read.expr, binding.level, spine, standing, env)) reading.push(opDef);
        continue;
      }
      if (!operatorHasFirstOperandOverload(opDef, read.type)) continue;
      if (resolvesToResultAccepted(opDef.op, read.type, standing, env)) reading.push(opDef);
    }
  }
  return reading.asReadonly();
}

/**
 * A complete value or call result as an infix operator appended after it may
 * read it: `expr`, the value itself or a prefix operator expression over it
 * with no group between them; `depth`, the number of those prefix operators;
 * `type`, its type (`resolveUnaryOperator` over the value's type); and `at`,
 * the index of the spine level whose node `expr` is, -1 where none is.
 */
interface PrefixedValue {
  readonly expr: Expr;
  readonly depth: number;
  readonly type: TypeId;
  readonly at: number;
}

/**
 * The readings of `value`, of `valueType`, ending at the position of `spine`
 * (see `PrefixedValue`), innermost first: `value`, then each prefix operator
 * expression over it out through `prefixOperand` levels, as far as each
 * operator resolves over the type it gets (the first operators
 * `acceptedTypesAt` lists for `value`).
 */
function prefixedValues(
  spine: AppendSpine,
  value: Expr,
  valueType: TypeId,
  conversions: IConversionRegistry
): ReadonlyList<PrefixedValue> {
  let at = spine.levels.size() - 1;
  while (at >= 0 && spine.levels.get(at).node !== value) at--;
  const reads = List.from<PrefixedValue>([{ expr: value, depth: 0, type: valueType, at }]);
  let typeId = valueType;
  while (at > 0 && spine.levels.get(at).kind === "prefixOperand") {
    const operation = spine.levels.get(at - 1).node;
    if (operation.kind !== "unaryOp") break;
    const typing = resolveUnaryOperator(operation.operator.op, typeId, conversions);
    if (typing === undefined) break;
    typeId = typing.overload.resultType;
    at--;
    reads.push({ expr: operation, depth: reads.size(), type: typeId, at });
  }
  return reads.asReadonly();
}

/** The reading of `reads` whose expression is `expr`, or undefined. */
function prefixedValueAt(reads: ReadonlyList<PrefixedValue>, expr: Expr): PrefixedValue | undefined {
  for (let i = 0; i < reads.size(); i++) {
    if (reads.get(i).expr === expr) return reads.get(i);
  }
  return undefined;
}

/**
 * Whether the assignment operator, binding at `level` of `spine`, reads
 * `primary` standing where `accepted` says: `primary` is an l-value (a
 * variable or a field access, `isLValue`), `level` stands outside every
 * argument value (`insideArgumentValue`), and the target's type
 * (`assignmentTargetType`) takes every value (`takesEveryValue`) or is
 * accepted where `primary` stands (`acceptedWhereStanding`).
 */
function assignmentReads(
  primary: Expr,
  level: SpineLevel,
  spine: AppendSpine,
  accepted: AcceptedTypes,
  env: AppendEnv
): boolean {
  if ((primary.kind !== "variable" && primary.kind !== "fieldAccess") || !isLValue(primary)) return false;
  if (insideArgumentValue(spine, level)) return false;
  const targetType = assignmentTargetType(primary);
  if (targetType === undefined) return false;
  return takesEveryValue(targetType) || acceptedWhereStanding(targetType, accepted, env.conversions);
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
 * `spine`, whose result waits for a reader at the append position, when that
 * result stays readable there (see `resultStaysReadable`): the
 * words it takes there (see `suggestArgumentWords`) and a value, that of
 * `word`, its lone parameter word, or else its bare value (`bareValueStartAt`),
 * each where the call stays readable with it placed (`readableWith`).
 */
function suggestArgumentsBeforeReader(
  open: OpenCall,
  word: ParameterSlotExpr | undefined,
  spine: AppendSpine,
  env: AppendEnv
): void {
  if (!resultStaysReadable(open, spine, env)) return;
  const keeps = readableWith(open, spine, env);
  const calls = List.from([open]);
  suggestArgumentWords(calls, env, keeps.word);
  const start = word !== undefined ? wordValueStart(word, open, spine, env) : bareValueStartAt(calls, spine, env);
  const everyValueKept = () => (word !== undefined ? keeps.value(kUndeclaredType) : keeps.everyValue);
  if (start !== undefined) suggestValueStart(start, keeps.value, everyValueKept, env);
}

/** Whether a value of a type keeps a call readable (see `readableValueTypes`). */
type ReadableTypes = (valueType: TypeId) => boolean;

/**
 * The types the value of `open`, an open call on `spine`, may take where it
 * starts after the first `start` tiles, standing for the whole bare value or
 * parameter's value (invariant 22 of `tile-suggestions.instructions.md`):
 * every type (undefined) where the call's result does not wait for a reader,
 * or a closed group or an infix operator reads it (`callReadAsClosedGroup`,
 * `infixReadsCallResult`); else each type after a finished value of which the
 * call takes a word that ends it (`takesEndingWord`, tried by
 * `PlacementTrials.ofAfterValue`). `openValueTargets`,
 * `openValueTakesEveryValue`, `readableWith` and `resultStaysReadable` read it.
 */
function readableValueTypes(
  open: OpenCall,
  start: number,
  spine: AppendSpine,
  env: AppendEnv
): ReadableTypes | undefined {
  const accepted = acceptedTypesAt(spine, spine.levels.indexOf(open.enclosing), env);
  if (!waitsForReader(open.call, accepted, env)) return undefined;
  if (callReadAsClosedGroup(open, spine, env) || infixReadsCallResult(open, spine, accepted, env)) return undefined;
  const call = callAtOf(open);
  return (valueType) => takesEndingWord(call, (word) => env.trials.ofAfterValue(start, valueType, word), env);
}

/**
 * What keeps `open`, an open call on `spine` whose result waits for a reader,
 * readable with one of its argument tiles placed at the position (see
 * `ArgumentKeeps`): a value by the types `readableValueTypes` gives from the
 * position, every value alike where they are every type; a word where they
 * are every type, where it ends the call (`endsCall`), or where the call takes
 * a word that ends it right after the word, or for a parameter word right
 * after a value of its type (`takesEndingWord`).
 */
function readableWith(open: OpenCall, spine: AppendSpine, env: AppendEnv): ArgumentKeeps {
  const types = readableValueTypes(open, env.tiles.size(), spine, env);
  const call = callAtOf(open);
  return {
    word: (tileDef, trial) => {
      if (types === undefined || endsCall(call, tileDef, trial)) return true;
      const valueOf = tileDef.kind === "parameter" ? (tileDef as BrainTileParameterDef).dataType : undefined;
      const placed = valueOf !== undefined ? [tileDef, trialValueTile(valueOf)] : [tileDef];
      return takesEndingWord(call, (ending) => env.trials.ofAfter(placed, ending), env);
    },
    value: (valueType) => types === undefined || types(valueType),
    everyValue: types === undefined,
  };
}

/**
 * What may be placed as an argument (see `readableWith`): `word`, a word tile
 * with its trial; `value`, a value of a type; and `everyValue`, whether a
 * value of every type may be, so that every value tile is offered at once
 * where a bare value takes every value; where it is false, each type is asked
 * of `value`.
 */
interface ArgumentKeeps {
  readonly word: (tileDef: IBrainTileDef, trial: PlacementTrial) => boolean;
  readonly value: (valueType: TypeId) => boolean;
  readonly everyValue: boolean;
}

/** The start of the value of `word`, the parameter word of `open` lone at the end of `spine`: a value of its type. */
function wordValueStart(word: ParameterSlotExpr, open: OpenCall, spine: AppendSpine, env: AppendEnv): BareValueStart {
  const wordType = word.expr.tileDef.dataType;
  return {
    target: fixedTarget(wordType),
    everyValue: takesEveryValue(wordType),
    readsPlaced: placedValueReading(argumentValueStart(spine, open), spine, env),
    groupTypes: List.from([kUndeclaredType]),
  };
}

/**
 * Suggests the tiles that start the value `start` describes, each value of a
 * type where `keeps` holds of the type: value tiles and prefix operators of
 * its target, every value where it takes every value and `everyValueKept`
 * holds, the nil literal by its target, and the open paren where a value of
 * one of its group types starts.
 */
function suggestValueStart(
  start: BareValueStart,
  keeps: (valueType: TypeId) => boolean,
  everyValueKept: () => boolean,
  env: AppendEnv
): void {
  const target: ValueTarget = (valueType) => {
    const held = start.target(valueType);
    return held !== undefined && keeps(valueType) ? held : undefined;
  };
  suggestOperandStart(List.from([target]), env, {
    everyValue: start.everyValue && everyValueKept(),
    offerNil: target(CoreTypeIds.Nil) !== undefined,
    readsPlaced: start.readsPlaced,
    offerOpenParen: someTypeTaken(start.groupTypes, target),
  });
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
 * Does nothing when no parenthesis among the tiles before the position is
 * unclosed (`AppendEnv.unclosedParenDepth`).
 */
function suggestCloseParenIfNeeded(env: AppendEnv): void {
  const { context, catalogs, result } = env;
  if (env.unclosedParenDepth <= 0) return;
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
 * classified against `target`, else `expectedType` (see
 * `classifyTypeCompatibility`). With `valueOnly`, only value-producing tiles,
 * no actuator and no nil literal; with `allowNonInlineSensors` too, non-inline
 * sensors join. The tiles stand as an operator's operand when `asOperand` is
 * true; under the prefix operators `underPrefix` (innermost first) they are
 * their operand (see `prefixOperatorOffered`). With `readsPlaced`, a struct
 * tile an infix operator reads there is offered too; `wholeGroup` tells the
 * value is the whole content of an unclosed group (see `accessorsMayRead`).
 */
function suggestExpressionTiles(
  env: AppendEnv,
  expectedType: TypeId | undefined,
  valueOnly = false,
  allowNonInlineSensors = false,
  asOperand = false,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator> = kNoPrefixOperators,
  readsPlaced?: PlacedValueReading,
  wholeGroup = false,
  target?: ValueTarget
): void {
  const { context, providersSeen, catalogs, conversions, availableWhenResult, result } = env;
  const seen = new UniqueSet<string>();
  const hasPrecedingSibling = hasPrecedingSiblingRule(context.ruleDef);
  const fitting = fittingAt(
    target ?? (expectedType !== undefined ? fixedTarget(expectedType) : undefined),
    asOperand,
    underPrefix,
    env
  );
  const prefixTargets =
    target !== undefined
      ? List.from([target])
      : constrainsNothing(expectedType)
        ? undefined
        : List.from([fixedTarget(expectedType!)]);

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
        if (!prefixOperatorOffered(opDef, prefixTargets, underPrefix, asOperand, conversions)) continue;
      }

      // In value-only mode (sub-expression position), skip non-inline sensors
      // unless explicitly allowed. Non-inline sensors are normally parsed via
      // parseActionCall at the top level, but they can also appear as operands
      // of prefix operators (e.g., [not] [see]). The allowNonInlineSensors flag
      // enables them in those positions.
      // Inside unclosed parentheses, non-inline sensors are always excluded
      // regardless of other flags -- only inline sensors are valid in grouped
      // expressions (parens are parsed via Pratt NUD, not parseActionCall).
      const insideParens = env.unclosedParenDepth > 0;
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
        fitting,
        accessorsMayRead(tileDef, env, wholeGroup),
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
 * the struct type `leftExprType`, those `env.accessorsOf` offers after it: an
 * accessor binds at maximum precedence, like a postfix operator, and reads
 * the named field. `accepted` restricts them to those whose field type
 * reaches a type accepted where the value stands (`Fitting.reaches`): through
 * the prefix operators it stands under, and then one of its targets when
 * `targets` is given (an empty list admits none).
 */
function suggestAccessorTiles(
  env: AppendEnv,
  result: TileSuggestionResult,
  leftExprType: TypeId | undefined,
  accepted: AcceptedTypes
): void {
  if (leftExprType === undefined) return;

  const typeDef = env.types.get(leftExprType);
  if (!typeDef || typeDef.coreType !== NativeType.Struct) return;

  const { targets, asOperand, underPrefix } = accepted;
  const fittings =
    targets !== undefined
      ? targets.map((target) => fittingAt(target, asOperand, underPrefix, env))
      : List.from([fittingAt(undefined, asOperand, underPrefix, env)]);
  const accessors = env.accessorsOf(leftExprType);
  for (let i = 0; i < accessors.size(); i++) {
    const tileDef = accessors.get(i);
    let reaches = false;
    for (let fi = 0; fi < fittings.size() && !reaches; fi++) {
      reaches = fittings.get(fi).reaches(tileDef.fieldTypeId) !== undefined;
    }
    if (!reaches) continue;
    result.exact.push({
      tileDef,
      compatibility: TileCompatibility.Exact,
      conversionCost: 0,
    });
  }
}

// ---- Prefix Operator Position ----

/**
 * Whether prefix operator `opDef` is offered where its expression stands as
 * the operand of `underPrefix` (innermost first), whose outermost expression
 * stands where one of `targets` holds it (as an operator's operand when
 * `asOperand`), undefined for no constraint. Under no prefix operator: a
 * target holds a value of an overload's result type to that type exactly, or
 * to a type that takes every value (`takesEveryValue`); a conversion is not
 * used. Under prefix operators: an overload's result type fits as their
 * operand (see `classifyUnderPrefix`).
 */
function prefixOperatorOffered(
  opDef: BrainTileOperatorDef,
  targets: ReadonlyList<ValueTarget> | undefined,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  asOperand: boolean,
  conversions: IConversionRegistry
): boolean {
  if (targets === undefined && underPrefix.size() === 0) return true;
  const allOverloads = opDef.op.overloads();
  for (let oi = 0; oi < allOverloads.size(); oi++) {
    const resultType = allOverloads.get(oi).resultType;
    if (underPrefix.size() === 0) {
      for (let ei = 0; ei < targets!.size(); ei++) {
        const held = targets!.get(ei)(resultType);
        if (held === resultType || (held !== undefined && takesEveryValue(held))) return true;
      }
      continue;
    }
    if (targets === undefined) {
      if (classifyUnderPrefix(resultType, underPrefix, undefined, conversions, asOperand)) return true;
      continue;
    }
    for (let ei = 0; ei < targets.size(); ei++) {
      if (classifyUnderPrefix(resultType, underPrefix, targets.get(ei), conversions, asOperand)) return true;
    }
  }
  return false;
}

/**
 * Suggests the prefix operator tiles that pass placement checks and
 * `prefixOperatorOffered` (e.g., [negative] [1]), judged against `targets`,
 * or against no target when `anyResult` is true, as the operand of
 * `underPrefix` (innermost first), whose outermost expression stands as an
 * operator's operand when `asOperand` is true. A tile needing a provider is
 * offered when the provider gate passes it.
 */
function suggestPrefixOperatorsForValue(
  targets: ReadonlyList<ValueTarget>,
  anyResult: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  asOperand: boolean,
  env: AppendEnv
): void {
  const { context, catalogs, conversions, result, providersSeen } = env;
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

      if (!isPlacementValid(tileDef, context.ruleSide)) continue;

      if (!providersSeen(tileDef)) continue;

      if (seen.has(tileDef.tileId)) continue;

      if (!prefixOperatorOffered(opDef, anyResult ? undefined : targets, underPrefix, asOperand, conversions)) {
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

// ---- Argument Value Position ----

/**
 * How `suggestOperandStart` offers the tiles that start a value: of every type
 * (`everyValue`), with the nil literal (`offerNil`), and with the open paren
 * unless `offerOpenParen` is false. They stand as an operator's operand when
 * `asOperand` is true, under the prefix operators `underPrefix` (innermost
 * first); `readsPlaced` and `wholeGroup` are as for `suggestExpressionTiles`.
 */
interface OperandStartOptions {
  readonly everyValue: boolean;
  readonly offerNil: boolean;
  readonly asOperand?: boolean;
  readonly underPrefix?: ReadonlyList<IReadOnlyRegisteredOperator>;
  readonly readsPlaced?: PlacedValueReading;
  readonly wholeGroup?: boolean;
  readonly offerOpenParen?: boolean;
}

/**
 * Suggests the tiles that start an argument value, as `options` say (see
 * `OperandStartOptions`): of every type, or else fitting one of `targets`,
 * value tiles (see `suggestExpressionsForAnonymousSlots`), the nil literal,
 * prefix operators (see `suggestPrefixOperatorsForValue`) and the open paren.
 */
function suggestOperandStart(targets: ReadonlyList<ValueTarget>, env: AppendEnv, options: OperandStartOptions): void {
  const { everyValue, offerNil, asOperand = false, underPrefix = kNoPrefixOperators } = options;
  suggestExpressionsForAnonymousSlots(
    everyValue ? undefined : targets,
    asOperand,
    underPrefix,
    env,
    options.readsPlaced,
    options.wholeGroup ?? false
  );
  if (offerNil) suggestNilLiteral(env.context.ruleSide, env.catalogs, env.result);
  suggestPrefixOperatorsForValue(targets, everyValue, underPrefix, asOperand, env);
  if (options.offerOpenParen !== false) suggestOpenParen(env.context.ruleSide, env.catalogs, env.result);
}

/**
 * Suggests the value-producing expression tiles (never the nil literal) that
 * begin an operand, or factory tiles, matching one of `targets` at the best
 * match (exact, the cheapest conversion, unchecked), standing as an operator's
 * operand when `asOperand` is true, under the prefix operators `underPrefix`
 * (see `classifyTypeCompatibility`, which also classifies a struct tile
 * `readsPlaced` reads). With `targets` undefined: every one, exact at cost 0,
 * as a target's whole value; as an operand, or under a prefix operator, every
 * one that fits there, unchecked. A tile reading the rule above is offered
 * only where there is one, and a tile needing a provider only where the
 * provider gate passes it.
 */
function suggestExpressionsForAnonymousSlots(
  targets: ReadonlyList<ValueTarget> | undefined,
  asOperand: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  env: AppendEnv,
  readsPlaced?: PlacedValueReading,
  wholeGroup = false
): void {
  const { context, catalogs, conversions, availableWhenResult, result, providersSeen } = env;
  const ruleSide = context.ruleSide;
  const hasPrecedingSibling = hasPrecedingSiblingRule(context.ruleDef);
  const seen = new UniqueSet<string>();
  const unconstrained = fittingAt(undefined, asOperand, underPrefix, env);
  const fittings = targets?.map((target) => fittingAt(target, asOperand, underPrefix, env));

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

      // Undefined `targets` take every type: exactly as a target's whole
      // value, unchecked as an operand or under a prefix operator, where no tile
      // of the `any` type or the unknown type stands and the prefix operators
      // take the tile (see `classifyTypeCompatibility`); else find the best
      // match among them.
      let bestCompatibility: TileCompatibility | undefined =
        targets !== undefined
          ? undefined
          : asOperand || underPrefix.size() > 0
            ? classifyTypeCompatibility(
                outputType,
                unconstrained,
                accessorsMayRead(tileDef, env, wholeGroup),
                readsPlaced?.(tileDef)
              )?.compatibility
            : TileCompatibility.Exact;
      let bestCost = 0;

      for (let ei = 0; fittings !== undefined && ei < fittings.size(); ei++) {
        const typeResult = classifyTypeCompatibility(
          outputType,
          fittings.get(ei),
          accessorsMayRead(tileDef, env, wholeGroup),
          readsPlaced?.(tileDef)
        );
        if (!typeResult) continue;

        if (typeResult.compatibility === TileCompatibility.Exact) {
          bestCompatibility = TileCompatibility.Exact;
          bestCost = 0;
          break; // Can't do better than exact
        }

        // A target that constrains nothing where the tile stands takes it
        // unchecked, the class an exact match or a conversion another target
        // gives outranks.
        if (typeResult.compatibility === TileCompatibility.Unchecked) {
          if (bestCompatibility === undefined) bestCompatibility = TileCompatibility.Unchecked;
          continue;
        }

        if (
          typeResult.compatibility === TileCompatibility.Conversion &&
          (bestCompatibility !== TileCompatibility.Conversion || typeResult.cost < bestCost)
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

/** The control-flow id of `tileDef`, or undefined for a tile that is not a control-flow tile. */
function controlFlowIdOf(tileDef: IBrainTileDef): string | undefined {
  return tileDef.kind === "controlFlow" ? (tileDef as BrainTileControlFlowDef).cfId : undefined;
}

/**
 * Counts the number of unmatched open parentheses in a tile sequence.
 * Returns 0 when all parens are balanced. `suggestTiles` reads it of the
 * tiles before the position to offer the close paren tile and to restrict
 * non-inline sensors and actuators inside grouped expressions.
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
