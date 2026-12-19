import { createDefaultLocalizer } from "../../localization/localizer";
import { Dict } from "../../platform/dict";
import { List, type ReadonlyList } from "../../platform/list";
import { UniqueSet } from "../../platform/uniqueset";
import {
  CoreOpId,
  CoreTypeIds,
  type IConversionRegistry,
  type IReadOnlyRegisteredOperator,
  type ITypeRegistry,
  isDeclaredArgSlot,
  NativeType,
  type TypeId,
} from "../../runtime";
import { isLValue } from "../compiler/lvalue";
import * as parser from "../compiler/parser";
import * as providerScope from "../compiler/provider-scope";
import type {
  AssignmentExpr,
  BinaryOpExpr,
  CallExpr,
  ErrorExpr,
  Expr,
  ParameterExpr,
  SensorExpr,
  ShaperExpr,
  SlotExpr,
  UnaryOpExpr,
} from "../compiler/types";
import { callSpanOf, isChainShaper } from "../compiler/types";
import type { ValueFit } from "../compiler/value-type";
import * as typeRule from "../compiler/value-type";
import { availableWhenResultType } from "../compiler/when-result";
import {
  CoreControlFlowId,
  type IBrainRuleDef,
  type IBrainTileDef,
  type ITileCatalog,
  isActionTileDef,
  isHeadOnlyTileDef,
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
import type { BrainTileShaperDef } from "../tiles/shapers";
import type { BrainTileVariableDef } from "../tiles/variables";
import type { AppendSpine, OpenCall, SpineLeaf, SpineLevel, SpineLevelKind } from "./append-spine";
import * as appendSpine from "./append-spine";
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
 * definition alone: for a shaper that produces a value, the type it produces.
 * Returns undefined for tiles whose output type depends on context
 * (operators, control flow) and for a shaper that produces a bit.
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
    case "shaper": {
      const { signature } = tileDef as BrainTileShaperDef;
      return signature.produces === "value" ? signature.outputType : undefined;
    }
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
  const surroundings = providerScope.ruleSideSurroundings(context.ruleDef, context.ruleSide);
  const before = context.tilesBefore ?? List.empty<IBrainTileDef>();
  // Read over no parse, every provider before the position counts: what any placed tile can see at most.
  const reachable = providerScope.providersSeenAt(before, List.empty<Expr>(), before.size(), surroundings);
  const memo = new Dict<string, boolean>();
  return (tileDef) => {
    if (!providerScope.needsProvider(tileDef) || providerScope.providersMet(tileDef, surroundings)) return true;
    if (!providerScope.providersMet(tileDef, reachable)) return false;
    const known = memo.get(tileDef.tileId);
    if (known !== undefined) return known;
    const placed = List.from(before.toArray());
    placed.push(tileDef);
    const exprs = parser.parseBrainTiles(placed, conversions, types, kSuggestionParseLocalizer).exprs;
    if (meter !== undefined) meter.parses++;
    const met = providerScope.providersMet(
      tileDef,
      providerScope.providersSeenAt(placed, exprs, before.size(), surroundings)
    );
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
  return expectedType !== undefined && !typeRule.isUnknownType(expectedType);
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
  if (!asOperand) return typeRule.fitValueToTarget(valueType, expectedType, conversions);
  if (valueType === expectedType && valueType !== CoreTypeIds.Any) return { kind: "asIs" };
  const path = typeRule.registeredConversionPath(valueType, expectedType, conversions);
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

/** Whether `target` holds a value of `valueType` to that type exactly, or to a type that takes every value. */
function holdsExactly(target: ValueTarget, valueType: TypeId): boolean {
  const held = target(valueType);
  return held === valueType || (held !== undefined && typeRule.takesEveryValue(held));
}

/** Whether one of `targets` holds a value of a type exactly (see `holdsExactly`). */
function heldExactlyBy(targets: ReadonlyList<ValueTarget>): TypeCarried {
  return (valueType) => targets.toArray().some((target) => holdsExactly(target, valueType));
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
 * it when `readable` (`fitting.reaches`), else as it is or carried on by an
 * operator (`fitting.fits`). A sensor the parse does not read complete alone
 * (`readsCall`) fits only where its type reaches as its call ends
 * (`CallReading.carried`), or through accessors to a field its `fieldCarried`
 * passes. An undefined target, or a type that constrains nothing
 * (`hasTypeConstraint`), constrains nothing. Returns undefined if the tile is
 * not compatible.
 */
function classifyTypeCompatibility(
  outputType: TypeId | undefined,
  fitting: Fitting,
  readable: boolean,
  env: AppendEnv,
  readsCall?: () => CallReading | undefined
): TypeClassification | undefined {
  const { target, asOperand, underPrefix } = fitting;
  // An operand of the `any` type or the unknown type with no type to convert it to fits no operator.
  const untyped = outputType === CoreTypeIds.Any || (outputType !== undefined && typeRule.isUnknownType(outputType));
  const reach = (valueType: TypeId): TypeClassification | undefined => {
    // What a call reaches as it ends is a part of what its type reaches from where it stands.
    const reached = (readable ? fitting.reaches : fitting.fits)(valueType);
    const call = reached !== undefined ? readsCall?.() : undefined;
    if (call === undefined) return reached;
    const own = fitting.asIs(valueType);
    // The parse is asked only where the type does not fit as it is or the call, as it ends, does not reach.
    if ((own !== undefined && call.carried(valueType)) || call.completeAlone()) return reached;
    const fields = call.fieldCarried();
    const throughFields =
      fields !== undefined
        ? fittingAt(target, asOperand, underPrefix, env, fields, fitting.stands).throughAccessors(valueType)
        : undefined;
    if (throughFields !== undefined) return throughFields;
    return call.carried(valueType) ? (own ?? carriedClass(valueType, target, underPrefix)) : undefined;
  };
  if (underPrefix.size() > 0) {
    if (outputType === undefined) return kUnchecked;
    if (untyped) return undefined;
    return reach(outputType);
  }
  const direct = target !== undefined && outputType !== undefined ? target(outputType) : undefined;
  const constrained = target !== undefined && (direct === undefined || hasTypeConstraint(direct));
  if (asOperand && untyped && !constrained) return undefined;
  // If no constraint or no output type, compatibility is unchecked
  if (!constrained || !outputType) return kUnchecked;
  return reach(outputType);
}

/** How a value of a type fits where it stands, or undefined where it does not; build it with `fitWhere`. */
type TypeFit = (valueType: TypeId) => TypeClassification | undefined;

/** Whether a value of a type reaches a taken type where it stands (see `reaches`). */
type TypeCarried = (valueType: TypeId) => boolean;

/** Whether a value of a type stands placed whole where a value starts (see `standsFrom`). */
type TypeStands = (valueType: TypeId) => boolean;

/**
 * One way a value fits where it stands: held to `target`, as an operator's
 * operand when `asOperand`, under the prefix operators `underPrefix`
 * (innermost first). `asIs` classifies a type as it is (`fitWhere`); `fits`
 * as it is, else carried on by an operator (`carriedClass`); `reaches` as
 * `fits`, else through the accessors offered after it (`throughAccessors`;
 * `readThroughAccessors` only whether a path reaches). With `stands`, a type
 * that does not fit as it is reaches only where `stands` passes it (it stands
 * as placed), and so does each type an accessor path goes on from. Build it
 * with `fittingAt` once per way of fitting, before the tiles it classifies.
 */
interface Fitting {
  readonly target: ValueTarget | undefined;
  readonly asOperand: boolean;
  readonly underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>;
  readonly stands: TypeStands | undefined;
  readonly asIs: TypeFit;
  readonly fits: TypeFit;
  readonly reaches: TypeFit;
  readonly throughAccessors: TypeFit;
  readonly readThroughAccessors: TypeCarried;
}

/**
 * The fitting of a value held to `target`, as an operand when `asOperand`,
 * under `underPrefix`, in `env`; a value of a type `carried` passes that does
 * not fit as it is fits as carried on, where `stands`, when given, passes it
 * too (see `Fitting`).
 */
function fittingAt(
  target: ValueTarget | undefined,
  asOperand: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  env: AppendEnv,
  carried?: TypeCarried,
  stands?: TypeStands
): Fitting {
  const asIs = fitWhere(target, env.conversions, asOperand, underPrefix);
  const standing = (valueType: TypeId) => stands === undefined || stands(valueType);
  const fits: TypeFit =
    carried === undefined
      ? asIs
      : (valueType) =>
          asIs(valueType) ??
          (carried(valueType) && standing(valueType) ? carriedClass(valueType, target, underPrefix) : undefined);
  const { reaches, throughAccessors, readThroughAccessors } = reachThroughAccessors(fits, env.accessorsOf, stands);
  return { target, asOperand, underPrefix, stands, asIs, fits, reaches, throughAccessors, readThroughAccessors };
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

/** The class of a value one refinement step from an exact fit: a conversion costing 1. */
const kRefinedStep: TypeClassification = { compatibility: TileCompatibility.Conversion, cost: 1 };

/**
 * The class of a value of `valueType` that an infix operator carries on where
 * `target` holds it: `Unchecked` under prefix operators whose outermost result
 * nothing constrains (see `constrainsNothing`), else a conversion costing 1,
 * the class `reachThroughAccessors` gives a struct one of whose fields fits as
 * it is.
 */
function carriedClass(
  valueType: TypeId,
  target: ValueTarget | undefined,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>
): TypeClassification {
  const expectedType = target !== undefined ? target(valueType) : undefined;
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
    const typing = typeRule.resolveUnaryOperator(underPrefix.get(i), typeId, conversions);
    if (typing === undefined) return undefined;
    if (typing.converted !== undefined) {
      converted = true;
      cost += conversionCost(
        typeRule.registeredConversionPath(typing.converted.from, typing.converted.to, conversions)!
      );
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
  return !hasTypeConstraint(expectedType) || typeRule.takesEveryValue(expectedType!);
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

/** `fit` with each type's answer computed once and remembered. */
function remembered(fit: TypeFit): TypeFit {
  const answers = new Dict<TypeId, KnownFit>();
  return (valueType) => {
    let known = answers.get(valueType);
    if (known === undefined) {
      known = { fit: fit(valueType) };
      answers.set(valueType, known);
    }
    return known.fit;
  };
}

/**
 * `fits` refined through the accessors `accessorsOf` offers: `reaches` takes a
 * value of a type as `fits` says, else as `throughAccessors` does, through a
 * path of accessors, each reading the value the one before it gives, to a
 * field type that fits -- `Unchecked` when a field so reached is unchecked,
 * else a conversion costing one per accessor plus the field's cost on the
 * cheapest path (`cheapestReach`, over types `stands` passes, when given);
 * `readThroughAccessors` says only whether some path reaches, stopping at the
 * first field type that fits. Each answer is computed once and remembered.
 * Invariant 11 of `tile-suggestions.instructions.md` states the rule.
 */
function reachThroughAccessors(
  fits: TypeFit,
  accessorsOf: OfferedAccessors,
  stands?: TypeStands
): { readonly reaches: TypeFit; readonly throughAccessors: TypeFit; readonly readThroughAccessors: TypeCarried } {
  const own = remembered(fits);
  const throughAccessors = remembered((valueType) => cheapestReach(valueType, own, accessorsOf, stands));
  const firstFit = remembered((valueType) => cheapestReach(valueType, own, accessorsOf, stands, true));
  return {
    reaches: (valueType) => own(valueType) ?? throughAccessors(valueType),
    throughAccessors,
    readThroughAccessors: (valueType) => firstFit(valueType) !== undefined,
  };
}

/**
 * How a value of `start`, whose own type does not fit (`own`), reaches a type
 * that does through the accessors `accessorsOf` offers: a breadth-first walk
 * over types, each visited once, that goes on only from a type that does not
 * fit and that `stands`, when given, passes. `Unchecked` when it reaches an
 * unchecked type; else a conversion at the least accessor count plus that
 * type's cost, or undefined when it reaches none. With `firstFit`, the walk
 * ends at the first field type that fits: `Unchecked` or a conversion at its
 * accessor count plus its cost.
 */
function cheapestReach(
  start: TypeId,
  own: TypeFit,
  accessorsOf: OfferedAccessors,
  stands: TypeStands | undefined,
  firstFit = false
): TypeClassification | undefined {
  if (stands !== undefined && !stands(start)) return undefined;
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
        if (stands === undefined || stands(fieldType)) queue.push(fieldType);
        continue;
      }
      if (field.compatibility === TileCompatibility.Unchecked) return kUnchecked;
      const cost = step + field.cost; // one per accessor plus the field's cost
      if (firstFit) return { compatibility: TileCompatibility.Conversion, cost };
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
function hasParametersNeedingValues(actionExpr: CallExpr, awaitedWord: ParameterSlotExpr | undefined): boolean {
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
  call: CallExpr,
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
    if (rightType === undefined || typeRule.resolveBinaryOperator(op, leftType, rightType, conversions) === undefined)
      continue;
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
 * Whether `expr`, read with `spine`, holds a problem the typing rule shows
 * and no placed tile mends, each operand typed by `checkedTypeOf`: an infix
 * operator no right operand resolves over its left operand's type, or only nil
 * does while its right operand is another value outside a group; a closed
 * operator expression (`openOperationsOf`) not resolving over its operands; a
 * closed argument value (`openArgumentValuesOf`) but nil whose declared type in
 * `catalogs` does not fit it; a shaper that cannot read its operand; or an
 * accessor over a value of a known type other than its struct. Invariant 23 of
 * `tile-suggestions.instructions.md` states the rule.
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
  const typeOf = (operand: Expr) => typeRule.checkedTypeOf(operand, conversions, types);
  const unfitting = (call: CallExpr, slotId: number, value: Expr): boolean => {
    if (openValues.contains(value) || typeRule.isNilLiteral(value, types)) return false;
    const valueType = typeOf(value);
    const argumentType = declaredArgumentType(call, slotId, catalogs);
    if (valueType === undefined || argumentType === undefined) return false;
    return typeRule.fitValueToTarget(valueType, argumentType, conversions) === undefined;
  };
  // The signal stands before the shaper's call, off the spine: no placed tile changes it.
  const unreadOperand = (shaper: ShaperExpr): boolean => {
    const operandType = typeOf(shaper.signal);
    if (operandType === undefined) return false;
    const operandIsNil = typeRule.isNilLiteral(shaper.signal, types);
    const signature = shaper.tileDef.signature;
    return typeRule.typeShaperOperand(signature, operandType, operandIsNil, conversions, types) === "failed";
  };
  const holds = (node: Expr): boolean => {
    switch (node.kind) {
      case "binaryOp": {
        const op = node.operator.op;
        const leftType = typeOf(node.left);
        if (leftType !== undefined && !typeRule.resolvesOverLeftOperand(op, leftType, conversions)) return true;
        const rightType = open.contains(node) ? undefined : typeOf(node.right);
        if (leftType !== undefined && rightType !== undefined) {
          if (typeRule.resolveBinaryOperator(op, leftType, rightType, conversions) === undefined) return true;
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
          typeRule.resolveUnaryOperator(node.operator.op, operandType, conversions) === undefined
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
        if (typeRule.resolveFieldAccess(node.accessor, typeOf(node.object), types).baseMismatch) return true;
        return holds(node.object);
      case "shaper":
      case "sensor":
      case "actuator":
        if (node.kind === "shaper" && (unreadOperand(node) || holds(node.signal))) return true;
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
 * there (see `acceptedWhereStanding`). The nil literal under no prefix
 * operator does not wait where it fills a target, which it fills as placed,
 * or stands as an infix operator's right operand that takes it
 * (`AcceptedTypes.takesNilLiteral`).
 */
function waitsForReader(value: Expr, accepted: AcceptedTypes, env: AppendEnv): boolean {
  const valueType = typeRule.valueTypeOf(value, env.conversions, env.types);
  if (valueType === undefined) return false;
  const nilTaken = !accepted.asOperand || accepted.takesNilLiteral === true;
  if (nilTaken && accepted.underPrefix.size() === 0 && typeRule.isNilLiteral(value, env.types)) return false;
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
  if (slotId === undefined || !isActionTileDef(callTile)) return undefined;
  const slotDef = callTile.action.callDef.argSlots.get(slotId);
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
  return slotType !== undefined && typeRule.takesEveryValue(slotType);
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
    if (word.kind === "parameter" && word.value === value) return typeRule.takesEveryValue(word.tileDef.dataType);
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
    case "shaper":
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
 * What the value of an assignment is held to (see `assignedValueTarget`):
 * `holds`, the target of a value of each type; `takesNilLiteral`, whether the
 * nil literal standing as the whole value is taken; and `takesSome`, whether a
 * value of some type is.
 */
interface AssignedValueTarget {
  readonly holds: ValueTarget;
  readonly takesNilLiteral: boolean;
  readonly takesSome: () => boolean;
}

/**
 * What the value of an assignment to a target of `targetType` is held to,
 * where `settlesAs` says whether a result of a type settles where the
 * assignment stands: the target's type for a value the target takes neither
 * as it is nor by a conversion (for its reach to judge) and for one whose
 * stored type (`resolveAssignment`) settles; none for any other. The nil
 * literal stores the target's type; a target that takes every value takes
 * some value where a value tile's type settles (`valueTileTypes`). Invariant
 * 10 of `tile-suggestions.instructions.md` states the rule.
 */
function assignedValueTarget(targetType: TypeId, settlesAs: TypeCarried, env: AppendEnv): AssignedValueTarget {
  const settled = new Dict<TypeId, boolean>();
  const settlesKnown = (storedType: TypeId): boolean => {
    let known = settled.get(storedType);
    if (known === undefined) {
      known = settlesAs(storedType);
      settled.set(storedType, known);
    }
    return known;
  };
  const holds: ValueTarget = (valueType) => {
    const typing = typeRule.resolveAssignment(targetType, valueType, false, env.conversions);
    return typing.mismatch || settlesKnown(typing.storedType) ? targetType : undefined;
  };
  const takesNilLiteral = settlesKnown(targetType);
  const takesSome = () =>
    takesNilLiteral || (typeRule.takesEveryValue(targetType) && valueTileTypes(env).toArray().some(settlesKnown));
  return { holds, takesNilLiteral, takesSome };
}

/**
 * What the value of `assignment`, the node of the level at index
 * `assignmentAt` of `spine`, is held to (`assignedValueTarget`, its result
 * settling as `settles` says there); undefined where the target has no type.
 */
function assignedValueTargetOf(
  assignment: AssignmentExpr,
  assignmentAt: number,
  spine: AppendSpine,
  env: AppendEnv
): AssignedValueTarget | undefined {
  const targetType = assignmentTargetType(assignment.target);
  if (targetType === undefined) return undefined;
  return assignedValueTarget(targetType, (storedType) => settles(spine, assignmentAt, storedType, undefined, env), env);
}

/**
 * The types of the value tiles of the catalogs the side allows, not hidden
 * or deprecated, each once, in catalog order; read once per question.
 */
function valueTileTypes(env: AppendEnv): ReadonlyList<TypeId> {
  const known = env.reach.valueTypes;
  if (known !== undefined) return known;
  const valueTypes = List.empty<TypeId>();
  for (let ci = 0; ci < env.catalogs.size(); ci++) {
    const allTiles = env.catalogs.get(ci).getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);
      if (tileDef.hidden || tileDef.deprecated || !isValueProducingTile(tileDef)) continue;
      if (!isPlacementValid(tileDef, env.context.ruleSide)) continue;
      const outputType = getTileOutputType(tileDef);
      if (outputType !== undefined && !valueTypes.contains(outputType)) valueTypes.push(outputType);
    }
  }
  env.reach.valueTypes = valueTypes.asReadonly();
  return env.reach.valueTypes;
}

/**
 * What the right operand of an infix operator is held to (see
 * `rightOperandTarget`): `holds`, the target of a value of each type, and
 * `takesNilLiteral`, whether the nil literal standing as the whole operand is
 * taken there, whatever `holds` gives the nil type.
 */
interface RightOperandTarget {
  readonly holds: ValueTarget;
  readonly takesNilLiteral: boolean;
}

/**
 * What the right operand of `operation`, an infix operator that is the node
 * of the level at index `opAt` of `spine`, is held to over its left operand's
 * type (`valueTypeOf`): a value of a type over which, with that type, the
 * operator resolves (`resolveBinaryOperator`) to a result that reaches where
 * `operation` stands (`reaches`, holding `held`), to the one right type the
 * overloads share (`sharedRightOperandType`) where it fits that type, else to
 * its own type; every other value to none. The nil literal is taken by an
 * overload taking the left operand's type with nil on the right whose result
 * reaches. Undefined where the left operand has no type. Invariant 8 of
 * `tile-suggestions.instructions.md` states the rule.
 */
function rightOperandTarget(
  operation: BinaryOpExpr,
  opAt: number,
  spine: AppendSpine,
  env: AppendEnv,
  held?: SpineLevel
): RightOperandTarget | undefined {
  const leftType = typeRule.valueTypeOf(operation.left, env.conversions, env.types);
  if (leftType === undefined) return undefined;
  const op = operation.operator.op;
  const floor = appendSpine.rightOperandFloor(op.parse.precedence);
  const resultReaches = (resultType: TypeId, holding?: SpineLevel) =>
    reaches(spine, opAt, resultType, floor, undefined, env, holding);
  const takes = (valueType: TypeId) => {
    const typing = typeRule.resolveBinaryOperator(op, leftType, valueType, env.conversions);
    return typing !== undefined && resultReaches(typing.overload.resultType, held);
  };
  const nilOverload = op.get([leftType, CoreTypeIds.Nil]);
  const takesNilLiteral = nilOverload !== undefined && resultReaches(nilOverload.resultType);
  const shared = sharedRightOperandType(op, leftType, env.conversions);
  const holds: ValueTarget = (valueType) => {
    if (!takes(valueType)) return undefined;
    const toShared = shared !== undefined && fitWhereStanding(valueType, shared, env.conversions, true) !== undefined;
    return toShared ? shared : valueType;
  };
  return { holds, takesNilLiteral };
}

/**
 * The one right-operand type the overloads of `op` taking `leftType` exactly
 * as their left operand share, an overload taking nil on the right counting
 * only where no other takes `leftType`; for `and` and `or`, the type each
 * operand converts to (`shortCircuitOperandType`) where `leftType` resolves
 * with it. Undefined where no overload takes `leftType` or they disagree.
 */
function sharedRightOperandType(
  op: IReadOnlyRegisteredOperator,
  leftType: TypeId,
  conversions: IConversionRegistry
): TypeId | undefined {
  const operandType = typeRule.shortCircuitOperandType(op);
  if (operandType !== undefined && typeRule.resolveBinaryOperator(op, leftType, operandType, conversions)) {
    return operandType;
  }
  const overloads = op.overloads();
  let shared: TypeId | undefined;
  let nilTaken = false;
  for (let i = 0; i < overloads.size(); i++) {
    const overload = overloads.get(i);
    const rightType = overload.argTypes[1];
    if (overload.argTypes[0] !== leftType || rightType === undefined) continue;
    if (rightType === CoreTypeIds.Nil) {
      nilTaken = true;
    } else if (shared === undefined) {
      shared = rightType;
    } else if (shared !== rightType) {
      return undefined;
    }
  }
  return shared ?? (nilTaken ? CoreTypeIds.Nil : undefined);
}

/**
 * Whether an overload of `opDef` takes `operandType` exactly as its first
 * operand: the left operand of an infix operator, or the operand of a prefix
 * operator. A conversion to that type does not count.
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
 * in each live reading of those tiles (`liveReadings`), the value shapers
 * whose output is usable there (`suggestValueShapers`) and the bit shapers the
 * trailing chain takes there (`suggestChainShapers`). Nothing is offered where
 * the open-end parse shows a problem no placed tile mends; a reading offers
 * nothing where `offeringSpine` refuses it or a call result waits for a reader
 * and cannot stay readable (`resultStaysReadable`). `meter` counts the parses.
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
  const readings = tiles.size() > 0 ? liveReadings(tiles, conversions, types, meter) : List.empty<Reading>();
  // A reading that holds a value its tier turned away is the only reading.
  const heldFrom = readings.size() > 0 ? readings.get(0).turnedAway?.span.from : undefined;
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
    precedingSibling: hasPrecedingSiblingRule(context.ruleDef),
    result,
    tiles,
    unclosedParenDepth: countUnclosedParens(tiles),
    trials: new PlacementTrials(tiles, conversions, types, meter, heldFrom),
    accessorsOf: offeredAccessorsAt(context, catalogs, providersSeen),
    reach: { operators: undefined, valueTypes: undefined, results: new Dict(), answers: new Dict() },
  };

  if (tiles.size() === 0) {
    suggestExpressionTiles(env, context.expectedType);
    return result;
  }
  for (const { expr, turnedAway } of readings.toArray()) {
    // A DO side's trailing chain, which the placement check reports, offers nothing.
    if (isChainShaper(expr) && context.ruleSide !== RuleSide.When) continue;
    const spine = offeringSpine(expr, turnedAway, env);
    if (spine === undefined) continue;
    // An error node left standing is the missing operand of the innermost of
    // the opening parentheses that are the only tiles.
    if (expr.kind === "errorExpr") {
      suggestExpressionTiles(env, context.expectedType, false, false, kNoPrefixOperators, undefined, true);
    } else {
      suggestAppendTiles(expr, spine, env);
    }
  }
  suggestValueShapers(env);
  suggestChainShapers(env);
  dedupeSuggestions(result);
  return result;
}

/**
 * The append spine of `expr`, a reading of the tiles before the position or of
 * those tiles with a candidate placed, walked into the value `turnedAway`
 * holds; undefined where the reading offers nothing, a problem no placed tile
 * mends: a head-only sensor off the head of a WHEN side, a held value no open
 * call holds (`holdsTurnedAwayValue`), or a problem the typing rule shows in
 * the reading or in that value (`holdsUnmendableTypingProblem`).
 */
function offeringSpine(expr: Expr, turnedAway: ErrorExpr | undefined, env: AppendEnv): AppendSpine | undefined {
  const { context, catalogs, conversions, types, tiles } = env;
  if (context.ruleSide === RuleSide.When && holdsHeadOnlySensorOffHead(tiles, expr, turnedAway)) return undefined;
  const spine = appendSpine.buildAppendSpine(expr, turnedAway);
  if (turnedAway !== undefined && !holdsTurnedAwayValue(spine)) return undefined;
  if (holdsUnmendableTypingProblem(expr, spine, catalogs, conversions, types)) return undefined;
  const held = turnedAway?.expr;
  if (held !== undefined && holdsUnmendableTypingProblem(held, spine, catalogs, conversions, types)) return undefined;
  return spine;
}

/**
 * Whether `tileDef` may stand in the rule `env` describes: a tile that reads
 * the WHEN result only where one of the type it needs is available
 * (`whenResultConsumerEligible`), and a tile that reads the rule above it only
 * where there is one (`precedingSiblingConsumerEligible`).
 */
function ruleGatesPass(tileDef: IBrainTileDef, env: AppendEnv): boolean {
  return (
    parser.whenResultConsumerEligible(tileDef, env.availableWhenResult, env.conversions) &&
    precedingSiblingConsumerEligible(tileDef, env.precedingSibling)
  );
}

/**
 * Whether the shaper `tileDef` passes the gates every shaper offer asks: it is
 * allowed on the side, sees the providers it needs placed at the position
 * (`providersSeen`), and the rule gives what it reads (`ruleGatesPass`).
 */
function shaperGatesPass(tileDef: IBrainTileDef, env: AppendEnv): boolean {
  return isPlacementValid(tileDef, env.context.ruleSide) && env.providersSeen(tileDef) && ruleGatesPass(tileDef, env);
}

/**
 * Offer the value shapers of the catalogs that, each placed at the position,
 * read the operand before it and leave an output usable where it stands
 * (`placedShaperFit`): each that is not hidden or deprecated, passes the
 * shaper gates (`shaperGatesPass`) and may join its run (`joinsRun`).
 * Invariant 27 of `tile-suggestions.instructions.md` states the rule.
 */
function suggestValueShapers(env: AppendEnv): void {
  const { catalogs, result } = env;
  for (let ci = 0; ci < catalogs.size(); ci++) {
    const all = catalogs.get(ci).getAll();
    for (let ti = 0; ti < all.size(); ti++) {
      const tileDef = all.get(ti);
      if (tileDef.kind !== "shaper" || tileDef.hidden || tileDef.deprecated) continue;
      if ((tileDef as BrainTileShaperDef).signature.produces !== "value") continue;
      if (!shaperGatesPass(tileDef, env)) continue;
      const fit = placedShaperFit(tileDef, env);
      if (fit === undefined) continue;
      const suggestion: TileSuggestion = { tileDef, compatibility: fit.compatibility, conversionCost: fit.cost };
      if (fit.compatibility === TileCompatibility.Conversion) result.withConversion.push(suggestion);
      else result.exact.push(suggestion);
    }
  }
}

/**
 * How the output of `shaper`, a value shaper tile, fits once placed at the
 * position, read off the open-end parse of the tiles with it placed
 * (`PlacementTrials.treeOf`): as any value standing where its call stands
 * (`classifyTypeCompatibility`), taken, carried on, or read by accessors, a
 * call not complete alone read as it ends (`callReading`). Undefined where
 * that parse shows a problem no tile mends, `offeringSpine` refuses it, the
 * shaper may not join its run (`joinsRun`), it ends an incomplete call
 * (`endsIncompleteCall`), or its output fits nowhere.
 */
function placedShaperFit(shaper: IBrainTileDef, env: AppendEnv): TypeClassification | undefined {
  if (!standsAsPlaced(env.trials.of(shaper))) return undefined;
  const exprs = env.trials.treeOf(shaper);
  const surplus = exprs.size() > 1 ? exprs.get(1) : undefined;
  const turnedAway = surplus?.kind === "errorExpr" && surplus.turnedAway === true ? surplus : undefined;
  const spine = offeringSpine(exprs.get(0), turnedAway, env);
  if (spine === undefined || spine.leaf.kind !== "callEnd") return undefined;
  const open = spine.leaf.call;
  if (open.call.kind === "shaper" && !joinsRun(open.call, shaper as BrainTileShaperDef)) return undefined;
  const at = spine.levels.indexOf(open.enclosing);
  if (endsIncompleteCall(spine, at)) return undefined;
  const wholeGroup = open.enclosing.kind === "group";
  const completeAlone = () => open.call.incomplete !== true;
  const placed: PlacedCall = {
    spine,
    at,
    standIn: undefined,
    held: appendSpine.argumentValueLevel(open, kUnplacedValue),
    closedCarries: wholeGroup ? carriedAt(spine, at - 1, undefined, env) : undefined,
    completeAlone,
  };
  const reading = callReading(shaper, placed, env);
  const readable = accessorsMayRead(shaper, env, wholeGroup, completeAlone);
  const { targets, asOperand, underPrefix, stands } = acceptedTypesAt(spine, at, env);
  const carried = carriedAt(spine, at, undefined, env);
  const fittings =
    targets !== undefined
      ? targets.map((target) => fittingAt(target, asOperand, underPrefix, env, carried, stands))
      : List.from([fittingAt(undefined, asOperand, underPrefix, env, carried)]);
  const outputType = getTileOutputType(shaper);
  for (let i = 0; i < fittings.size(); i++) {
    const fit = classifyTypeCompatibility(outputType, fittings.get(i), readable, env, () => reading);
    if (fit !== undefined) return fit;
  }
  return undefined;
}

/**
 * Whether a value shaper whose call stands at the level at index `at` of
 * `spine` ends an incomplete call: the level is of the `arithmetic` mode, a
 * sensor's or a shaper's argument value, which a value shaper ends (V2), and
 * the call owning that value is incomplete, so no tile after the shaper
 * completes it. The spine holds there only a value its tier turned away
 * (`SpineLevel.turnedAwayAt`); under a complete call that value is the
 * holder's, and the shaper reads it.
 */
function endsIncompleteCall(spine: AppendSpine, at: number): boolean {
  if (spine.levels.get(at).mode !== "arithmetic") return false;
  const value = appendSpine.enclosingLevel(spine, at, kArgumentValueKinds);
  return value?.owner?.call.incomplete === true;
}

/**
 * Offer, on a WHEN side, the bit shapers of the catalogs, those that read and
 * produce a bit, where the side's trailing chain takes one at the position
 * (`chainLinkPlaced`): each that is not hidden or deprecated, passes the
 * shaper gates (`shaperGatesPass`) and may join its run (`joinsRun`).
 */
function suggestChainShapers(env: AppendEnv): void {
  const { context, catalogs, result } = env;
  if (context.ruleSide !== RuleSide.When) return;
  let asked = false;
  let link: ShaperExpr | undefined;
  for (let ci = 0; ci < catalogs.size(); ci++) {
    const all = catalogs.get(ci).getAll();
    for (let ti = 0; ti < all.size(); ti++) {
      const tileDef = all.get(ti);
      if (tileDef.kind !== "shaper" || tileDef.hidden || tileDef.deprecated) continue;
      const shaper = tileDef as BrainTileShaperDef;
      if (shaper.signature.reads !== "bit" || shaper.signature.produces !== "bit") continue;
      if (!shaperGatesPass(tileDef, env)) continue;
      if (!asked) {
        link = chainLinkPlaced(tileDef, env);
        asked = true;
      }
      if (link === undefined) return;
      // `link` is the trial of the first bit shaper met; the run below its call is the same for every bit shaper.
      if (!joinsRun(link, shaper)) continue;
      result.exact.push({ tileDef, compatibility: TileCompatibility.Exact, conversionCost: 0 });
    }
  }
}

/**
 * The link the trailing chain makes of the bit shaper `shaper` placed at the
 * position, the root of the open-end parse of the tiles before it with
 * `shaper` after them; undefined where that parse shows a problem no tile
 * mends (`showsUnmendableProblem`), its root is not that shaper, it holds a
 * head-only sensor off the head, or the typing rule shows a problem in it
 * (`holdsUnmendableTypingProblem`). The signal stands off the append spine, so
 * all of it is judged closed. The parser takes a shaper into the chain by what
 * it reads and produces, so one answer holds for every bit shaper.
 */
function chainLinkPlaced(shaper: IBrainTileDef, env: AppendEnv): ShaperExpr | undefined {
  const { catalogs, conversions, types, tiles } = env;
  const exprs = env.trials.treeOf(shaper);
  if (showsUnmendableProblem(exprs, tiles.size() + 1)) return undefined;
  const root = exprs.get(0);
  if (root.kind !== "shaper" || root.tileDef !== shaper) return undefined;
  if (parser.headOnlySensorsOffHead(tiles, exprs).size() > 0) return undefined;
  if (holdsUnmendableTypingProblem(root, appendSpine.buildAppendSpine(root), catalogs, conversions, types)) {
    return undefined;
  }
  return root;
}

/**
 * Whether `shaper` may join the run below `placed`, the shaper call a trial
 * placed at the position (in the trailing chain, the trial of any bit
 * shaper): the shapers each reading the one before it, from `placed`'s signal
 * down to the first operand that is no shaper. A shaper that can repeat
 * (`canRepeat`) always may; any other where that run does not hold its tile.
 * A group is no node, so parentheses directly around a shaper do not end the
 * run. Invariant 26 of `tile-suggestions.instructions.md` states the rule.
 */
function joinsRun(placed: ShaperExpr, shaper: BrainTileShaperDef): boolean {
  if (shaper.canRepeat) return true;
  for (let below = placed.signal; below.kind === "shaper"; below = below.signal) {
    if (below.tileDef.tileId === shaper.tileId) return false;
  }
  return true;
}

/**
 * Whether `expr`, a reading of `tiles`, or `turnedAway`, the surplus that
 * reading carries, contains a head-only sensor call off the side's head
 * (`headOnlySensorsOffHead`).
 */
function holdsHeadOnlySensorOffHead(
  tiles: ReadonlyList<IBrainTileDef>,
  expr: Expr,
  turnedAway: ErrorExpr | undefined
): boolean {
  const exprs = turnedAway !== undefined ? List.from<Expr>([expr, turnedAway]) : List.from<Expr>([expr]);
  return parser.headOnlySensorsOffHead(tiles, exprs).size() > 0;
}

/**
 * Whether `tileDef` may start a value at the position `env` describes: a
 * head-only sensor only at the side's head (`isSideHead`), every other tile
 * anywhere.
 */
function mayStandAtPosition(tileDef: IBrainTileDef, env: AppendEnv): boolean {
  return !isHeadOnlyTileDef(tileDef) || parser.isSideHead(env.tiles, env.tiles.size());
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
  const opened = parser.parseBrainTilesOpenEnd(tiles, conversions, types, kSuggestionParseLocalizer).exprs;
  const closed = parser.parseBrainTiles(tiles, conversions, types, kSuggestionParseLocalizer).exprs;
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
    case "actuator":
    case "shaper": {
      const other = b as typeof a;
      return (
        a.tileDef === other.tileDef &&
        a.incomplete === other.incomplete &&
        (a.kind !== "shaper" || sameTree(a.signal, (other as typeof a).signal)) &&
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
  /** Whether the rule has a rule above it at its own nesting level (see `hasPrecedingSiblingRule`). */
  readonly precedingSibling: boolean;
  readonly result: TileSuggestionResult;
  /** The tiles before the position (see `InsertionContext.tilesBefore`). */
  readonly tiles: ReadonlyList<IBrainTileDef>;
  /** The number of unmatched opening parentheses among `tiles` (see `countUnclosedParens`). */
  readonly unclosedParenDepth: number;
  /** The trials over `tiles`, each made once (see `PlacementTrials`). */
  readonly trials: PlacementTrials;
  /** The accessor tiles offered after a value of each struct type (see `offeredAccessorsAt`). */
  readonly accessorsOf: OfferedAccessors;
  /** The infix operators the reach reads and its answers, for this question (see `reaches`). */
  readonly reach: ReachMemo;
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
  return appendSpine.enclosingLevel(spine, spine.levels.indexOf(level), kArgumentValueKinds) !== undefined;
}

/**
 * Whether the innermost unclosed group of `spine` may close in a reading that
 * holds a value its tier turned away: its level stands after the level that
 * holds the value. A group opened before the held value holds the call that
 * turned it away. True in a reading that holds no such value.
 */
function groupOpensInsideHeldValue(spine: AppendSpine): boolean {
  for (let i = 0; i < spine.levels.size(); i++) {
    if (spine.levels.get(i).turnedAwayAt !== undefined) return spine.groupBarrier > i;
  }
  return true;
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
  const standing = appendSpine.enclosingLevel(spine, at, kStandingLevelKinds);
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
  /**
   * Whether the nil literal standing as an infix operator's whole right operand
   * is taken (see `rightOperandTarget`); absent where the expression stands as
   * no right operand, or as one with no target.
   */
  readonly takesNilLiteral?: boolean;
  /**
   * Where the expression is the whole bare value of an argument under no
   * prefix operator, whether a value of a type stands placed whole where that
   * value starts (`standsFrom`); absent elsewhere.
   */
  readonly stands?: TypeStands;
}

/** What is accepted where nothing restricts an expression. */
const kNothingRestricts: AcceptedTypes = { targets: undefined, asOperand: false, underPrefix: kNoPrefixOperators };

/**
 * What is accepted where an expression ending at the append position stands,
 * when it is the node of the level at index `from` of `spine`, or the operand
 * of the prefix operators `inner` (innermost first) there: the prefix
 * operators it stands under, `inner` and then those of the levels out to the
 * first standing level, and there the target of the infix operator whose
 * right operand it is (`rightOperandTarget`, holding `held` where no group
 * stands between) or the level's own (`standingTargets`); undefined targets
 * at the side's expression or where the right operand's target is. For an
 * argument's whole bare value, whether a type stands placed where it starts
 * (`AcceptedTypes.stands`).
 */
function acceptedTypesAt(
  spine: AppendSpine,
  from: number,
  env: AppendEnv,
  inner: ReadonlyList<IReadOnlyRegisteredOperator> = kNoPrefixOperators,
  held?: SpineLevel
): AcceptedTypes {
  const standing = appendSpine.enclosingLevel(spine, from, kStandingLevelKinds);
  const standingAt = standing !== undefined ? spine.levels.indexOf(standing) : -1;
  // A prefix operand level's node is the operand of the prefix operator its outer level holds.
  const underPrefix = List.from(inner.toArray());
  let outerAt = from;
  let holding = held;
  for (let i = from; i > standingAt && i > 0; i--) {
    const operation = spine.levels.get(i - 1).node;
    if (spine.levels.get(i).kind === "group") holding = undefined;
    if (spine.levels.get(i).kind === "prefixOperand" && operation.kind === "unaryOp") {
      underPrefix.push(operation.operator.op);
      outerAt = i - 1;
    }
  }
  if (standing === undefined) return { targets: undefined, asOperand: false, underPrefix };
  const parent = standingAt > 0 ? spine.levels.get(standingAt - 1).node : undefined;
  if (standing.kind === "rightOperand" && parent?.kind === "binaryOp") {
    const target = rightOperandTarget(parent, standingAt - 1, spine, env, holding);
    if (target === undefined) return { targets: undefined, asOperand: true, underPrefix };
    return {
      targets: List.from([target.holds]),
      asOperand: true,
      underPrefix,
      takesNilLiteral: target.takesNilLiteral,
    };
  }
  const holdsValue = standing.kind === "argumentValue" || standing.kind === "assignedValue";
  const asOperand = holdsValue && !isWholeValueOf(spine, standingAt, outerAt);
  const targets = standingTargets(spine, standingAt, env);
  const bareStart =
    standing.kind === "argumentValue" && !asOperand && underPrefix.size() === 0
      ? bareValueStartOf(standing)
      : undefined;
  if (bareStart === undefined) return { targets, asOperand, underPrefix };
  return { targets, asOperand, underPrefix, stands: standsFrom(bareStart, env) };
}

/**
 * Where the value of `level`, an argument value level, starts when it is a
 * bare value: where the value its tier turned away starts (`turnedAwayAt`),
 * or at the anonymous argument of its owner that holds it; undefined for a
 * parameter's value.
 */
function bareValueStartOf(level: SpineLevel): number | undefined {
  if (level.turnedAwayAt !== undefined) return level.turnedAwayAt;
  const anons = level.owner?.call.anons;
  for (let i = 0; anons !== undefined && i < anons.size(); i++) {
    if (anons.get(i).expr === level.node) return anons.get(i).at;
  }
  return undefined;
}

/**
 * Whether a value of a type stands placed whole after the first `start` tiles
 * before the position, where a bare value starts: the trial of a value of that
 * type there (`PlacementTrials.ofValue`, the trial `bareValueTarget` reads)
 * shows no problem no tile mends, or its parse holds the value
 * (`PlacementTrial.holdsValue`). Invariant 11 of
 * `tile-suggestions.instructions.md` states where it is asked.
 */
function standsFrom(start: number, env: AppendEnv): TypeStands {
  return (valueType) => standsAsPlaced(env.trials.ofValue(start, valueType));
}

/**
 * Whether the value a trial places, from the first tile it places, stands as
 * placed: the trial shows no problem no tile mends, or its parse holds the
 * value its tier turned away with no problem inside it
 * (`PlacementTrial.holdsValue`).
 */
function standsAsPlaced(trial: PlacementTrial): boolean {
  return !trial.holdsProblem || trial.holdsValue;
}

/**
 * The targets of the level at index `at` of `spine`, a standing level other
 * than a right operand: for an argument value, those of the argument holding
 * it (`openValueTargets`), or where a bare value starts for a value its tier
 * turned away; for an assigned value, what its assignment holds it to
 * (`assignedValueTarget`); undefined, nothing restricting, at the side's
 * expression.
 */
function standingTargets(spine: AppendSpine, at: number, env: AppendEnv): ReadonlyList<ValueTarget> | undefined {
  const standing = spine.levels.get(at);
  if (standing.kind === "argumentValue" && standing.turnedAwayAt !== undefined) {
    // A value its tier turned away stands where a bare value starts, for any open call.
    return List.from([bareValueTarget(standing.turnedAwayAt, undefined, env)]);
  }
  if (standing.kind === "argumentValue" && standing.owner !== undefined) {
    return openValueTargets(standing.owner, standing.node, spine, env);
  }
  const parent = at > 0 ? spine.levels.get(at - 1).node : undefined;
  if (standing.kind === "assignedValue" && parent?.kind === "assignment") {
    const assigned = assignedValueTargetOf(parent, at - 1, spine, env);
    return assigned !== undefined ? List.from([assigned.holds]) : undefined;
  }
  return undefined;
}

/**
 * Where a value starting at the missing operand of the leaf of `spine`, at
 * index `leafAt` and whose operation is `parent`, stands as an assigned value
 * (right after the assignment operator, or under prefix operators and in
 * groups there): what its assignment holds it to (`assignedValueTarget`);
 * undefined anywhere else.
 */
function assignedValueStartingAt(
  spine: AppendSpine,
  leafAt: number,
  parent: BinaryOpExpr | AssignmentExpr | UnaryOpExpr | undefined,
  env: AppendEnv
): AssignedValueTarget | undefined {
  if (parent?.kind === "assignment") return assignedValueTargetOf(parent, leafAt, spine, env);
  if (parent?.kind === "binaryOp") return undefined;
  const standing = appendSpine.enclosingLevel(spine, leafAt, kStandingLevelKinds);
  const standingAt = standing !== undefined ? spine.levels.indexOf(standing) : -1;
  const assignment = standingAt > 0 ? spine.levels.get(standingAt - 1).node : undefined;
  if (standing?.kind !== "assignedValue" || assignment?.kind !== "assignment") return undefined;
  return assignedValueTargetOf(assignment, standingAt - 1, spine, env);
}

// ---- Operator Reach ----

/**
 * A level standing in for a value not yet placed where a value starts, and
 * `targets`, what the place holds that value to as the caller reads it (see
 * `AcceptedTypes.targets`): the reach reads a stand-in's targets from here,
 * never off the spine.
 */
interface StandIn {
  readonly level: SpineLevel;
  readonly targets: ReadonlyList<ValueTarget> | undefined;
}

/** What the reach and the assignments it reads remember within one question (see `reaches`). */
interface ReachMemo {
  /** The infix operator tiles offered at the position, once read (see `offeredInfixOperators`). */
  operators: ReadonlyList<BrainTileOperatorDef> | undefined;
  /** The types of the value tiles of the catalogs, once read (see `valueTileTypes`). */
  valueTypes: ReadonlyList<TypeId> | undefined;
  /** The result types of an operator over a left operand's type, by operator tile and type (see `operatorResults`). */
  readonly results: Dict<string, ReadonlyList<TypeId>>;
  /**
   * The answers of `reaches` asked without `settlesAs`, by the level asked at,
   * then by the value type, bound and held level.
   */
  readonly answers: Dict<SpineLevel, Dict<string, boolean>>;
}

/**
 * A state of the reach: an expression of `valueType` that an infix operator
 * below `below` binds to whole, unless `held`, the argument value level of a
 * call open at the expression's end, takes the operator (see `reaches`).
 */
interface ReachState {
  readonly valueType: TypeId;
  readonly below: number | undefined;
  readonly held: SpineLevel | undefined;
}

/**
 * The infix operator tiles of the catalogs the picker offers at the position
 * by tile alone: not hidden or deprecated, allowed on the side, and passed by
 * the provider gate, each once, in catalog order; read once per question.
 */
function offeredInfixOperators(env: AppendEnv): ReadonlyList<BrainTileOperatorDef> {
  const known = env.reach.operators;
  if (known !== undefined) return known;
  const operators = List.empty<BrainTileOperatorDef>();
  const seen = new UniqueSet<string>();
  for (let ci = 0; ci < env.catalogs.size(); ci++) {
    const allTiles = env.catalogs.get(ci).getAll();
    for (let ti = 0; ti < allTiles.size(); ti++) {
      const tileDef = allTiles.get(ti);
      if (tileDef.hidden || tileDef.deprecated || tileDef.kind !== "operator" || seen.has(tileDef.tileId)) continue;
      const opDef = tileDef as BrainTileOperatorDef;
      if (opDef.op.parse.fixity !== "infix" || !isPlacementValid(tileDef, env.context.ruleSide)) continue;
      if (!env.providersSeen(tileDef)) continue;
      seen.add(tileDef.tileId);
      operators.push(opDef);
    }
  }
  env.reach.operators = operators.asReadonly();
  return env.reach.operators;
}

/**
 * The result types infix operator `opDef` resolves to over a left operand of
 * `leftType` and a right operand of the right type of each of its overloads
 * (`resolveBinaryOperator`), remembered per question.
 */
function operatorResults(opDef: BrainTileOperatorDef, leftType: TypeId, env: AppendEnv): ReadonlyList<TypeId> {
  const key = `${opDef.tileId}|${leftType}`;
  const known = env.reach.results.get(key);
  if (known !== undefined) return known;
  const results = List.empty<TypeId>();
  const overloads = opDef.op.overloads();
  for (let i = 0; i < overloads.size(); i++) {
    const rightType = overloads.get(i).argTypes[1];
    if (rightType === undefined) continue;
    const typing = typeRule.resolveBinaryOperator(opDef.op, leftType, rightType, env.conversions);
    if (typing !== undefined && !results.contains(typing.overload.resultType)) results.push(typing.overload.resultType);
  }
  env.reach.results.set(key, results.asReadonly());
  return results.asReadonly();
}

/**
 * Whether infix operator `opDef`, over a left operand of `leftType`, resolves
 * over some right operand to a result that reaches at the level at index `at`
 * of `spine`, where its expression stands (see `reaches`). The operator ends
 * every call open in its left operand, so the result holds no level.
 */
function operatorReaches(
  spine: AppendSpine,
  at: number,
  opDef: BrainTileOperatorDef,
  leftType: TypeId,
  env: AppendEnv
): boolean {
  const results = operatorResults(opDef, leftType, env);
  const floor = appendSpine.rightOperandFloor(opDef.op.parse.precedence);
  for (let i = 0; i < results.size(); i++) {
    if (reaches(spine, at, results.get(i), floor, undefined, env)) return true;
  }
  return false;
}

/**
 * Whether a complete expression of `valueType`, the node of the level at index
 * `at` of `spine`, reaches a type taken there: it settles where it stands
 * (`settles`, the targets of `standIn` standing for its level's; with
 * `settlesAs`, only a type it accepts), or an infix operator but assignment
 * the picker offers there binds to it whole below `below` (undefined: none),
 * not inside `held` (the argument value level of a call open at its end,
 * `levelTakesOperator`), takes its type exactly as first operand, and over
 * some right operand gives a type that reaches with no level held. Breadth
 * first, each state once, answers without `settlesAs` remembered per
 * question; "The Tile Picker Against the Rules", `docs/devs/call-spec-matching.md`.
 */
function reaches(
  spine: AppendSpine,
  at: number,
  valueType: TypeId,
  below: number | undefined,
  standIn: StandIn | undefined,
  env: AppendEnv,
  held?: SpineLevel,
  settlesAs?: TypeCarried
): boolean {
  const level = spine.levels.get(at);
  let answers = env.reach.answers.get(level);
  if (answers === undefined) {
    answers = new Dict<string, boolean>();
    env.reach.answers.set(level, answers);
  }
  const key = reachKey({ valueType, below, held });
  const known = settlesAs === undefined ? answers.get(key) : undefined;
  if (known !== undefined) return known;
  const operators = offeredInfixOperators(env);
  const seen = new UniqueSet<string>();
  const queue = List.from<ReachState>([{ valueType, below, held }]);
  let found = false;
  for (let qi = 0; qi < queue.size() && !found; qi++) {
    const state = queue.get(qi);
    const stateKey = reachKey(state);
    if (seen.has(stateKey)) continue;
    seen.add(stateKey);
    const mayStand = settlesAs === undefined || settlesAs(state.valueType);
    if (mayStand && settles(spine, at, state.valueType, standIn, env, state.held)) {
      found = true;
      continue;
    }
    for (let oi = 0; oi < operators.size(); oi++) {
      const opDef = operators.get(oi);
      const precedence = opDef.op.parse.precedence;
      if (opDef.op.id === CoreOpId.Assign || (state.below !== undefined && precedence >= state.below)) continue;
      if (!appendSpine.levelTakesOperator(level, opDef) || !operatorHasFirstOperandOverload(opDef, state.valueType))
        continue;
      if (state.held !== undefined && appendSpine.levelTakesOperator(state.held, opDef)) continue;
      const results = operatorResults(opDef, state.valueType, env);
      const floor = appendSpine.rightOperandFloor(precedence);
      for (let ri = 0; ri < results.size(); ri++) {
        queue.push({ valueType: results.get(ri), below: floor, held: undefined });
      }
    }
  }
  if (settlesAs === undefined) answers.set(key, found);
  return found;
}

/** The memo key of a reach state: its type, bound, and what of a held level decides which operators it takes. */
function reachKey(state: ReachState): string {
  const held = state.held !== undefined ? `${state.held.mode}${state.held.minPrecedence}` : "";
  return `${state.valueType}|${state.below ?? ""}|${held}`;
}

/**
 * Whether a complete expression of `valueType`, the node of the level at
 * index `at` of `spine`, is taken where it stands: as a right operand, when
 * the operator resolves over its left operand's type and `valueType`
 * (`resolveBinaryOperator`) to a result that reaches where the operator's
 * expression stands (any value where the left operand has no type); as a
 * prefix operator's operand, the same by `resolveUnaryOperator`, both with
 * `held` (see `reaches`); inside an unclosed group, when the closed group
 * reaches where it stands (`closedGroupSettles`); else as a whole value of a
 * type accepted there (`acceptedWhereStanding`), the targets of `standIn`
 * standing for those of its level.
 */
function settles(
  spine: AppendSpine,
  at: number,
  valueType: TypeId,
  standIn: StandIn | undefined,
  env: AppendEnv,
  held?: SpineLevel
): boolean {
  const level = spine.levels.get(at);
  const parent = at > 0 ? spine.levels.get(at - 1).node : undefined;
  if (level.kind === "rightOperand" && parent?.kind === "binaryOp") {
    const leftType = typeRule.valueTypeOf(parent.left, env.conversions, env.types);
    if (leftType === undefined) return true;
    const typing = typeRule.resolveBinaryOperator(parent.operator.op, leftType, valueType, env.conversions);
    const resultType = typing?.overload.resultType;
    return resultType !== undefined && reaches(spine, at - 1, resultType, level.minPrecedence, standIn, env, held);
  }
  if (level.kind === "prefixOperand" && parent?.kind === "unaryOp") {
    const typing = typeRule.resolveUnaryOperator(parent.operator.op, valueType, env.conversions);
    const resultType = typing?.overload.resultType;
    return resultType !== undefined && reaches(spine, at - 1, resultType, level.minPrecedence, standIn, env, held);
  }
  if (level.kind === "group" && at > 0) return closedGroupSettles(spine, at, valueType, standIn, env);
  const targets = standIn?.level === level ? standIn.targets : standingTargets(spine, at, env);
  return acceptedWhereStanding(
    valueType,
    { targets, asOperand: false, underPrefix: kNoPrefixOperators },
    env.conversions
  );
}

/**
 * Whether the content of the unclosed group whose level is at index `groupAt`
 * of `spine`, of `valueType`, closed, reaches where the group stands: the
 * closed group, a primary, reaches there with no bound and holding no call
 * (its closing parenthesis ends every call inside it), or, a struct, an
 * accessor the picker offers after it reads a field whose type reaches there,
 * through further accessors too (`reachThroughAccessors`). `standIn` is as
 * for `reaches`.
 */
function closedGroupSettles(
  spine: AppendSpine,
  groupAt: number,
  valueType: TypeId,
  standIn: StandIn | undefined,
  env: AppendEnv
): boolean {
  const closedReaches = carriedAt(spine, groupAt - 1, standIn, env);
  if (closedReaches(valueType)) return true;
  const fieldFits: TypeFit = (fieldType) => (closedReaches(fieldType) ? kRefinedStep : undefined);
  return reachThroughAccessors(fieldFits, env.accessorsOf).throughAccessors(valueType) !== undefined;
}

/**
 * Whether the content of the innermost unclosed group of `spine`, closed,
 * reaches where the group stands: the nil literal filling a target or taken
 * as an infix operator's whole right operand (see `waitsForReader`), content
 * of no type, or content of a type the closed group settles with (see
 * `settles`).
 */
function closedGroupReaches(spine: AppendSpine, env: AppendEnv): boolean {
  const groupAt = spine.groupBarrier;
  const content = spine.levels.get(groupAt).node;
  if (
    typeRule.isNilLiteral(content, env.types) &&
    !waitsForReader(content, acceptedTypesAt(spine, groupAt, env), env)
  ) {
    return true;
  }
  const contentType = typeRule.valueTypeOf(content, env.conversions, env.types);
  return contentType === undefined || settles(spine, groupAt, contentType, undefined, env);
}

/**
 * Suggests the tiles that start the operand missing at the leaf of `spine`, a
 * hole or an empty open group: an operand start in an argument value
 * (`suggestOperandStart`), else the expression tiles. It is held to the
 * target of the infix operator whose right operand it starts, right after it
 * or under prefix operators and in groups there (`rightOperandTarget`), or of
 * the assignment whose value it starts (`assignedValueTarget`; nothing where
 * no value is taken), each with the nil literal where it takes it as the whole
 * value; else to the argument holding it or the context's expected type.
 * Under prefix operators the outermost of them is so held (`acceptedTypesAt`).
 */
function suggestMissingOperand(spine: AppendSpine, env: AppendEnv): void {
  const leaf = spine.leaf;
  if (leaf.kind !== "hole" && leaf.kind !== "emptyGroup") return;
  const { context, catalogs, result } = env;
  const leafAt = spine.levels.indexOf(leaf.level);
  const region = appendSpine.enclosingLevel(spine, leafAt, kValueRegionKinds);
  if (region === undefined) return;
  // The prefix operators the operand stands under, with nothing but groups
  // between them, and where the outermost of them stands; an infix operator's
  // right operand and an assignment's value stand under none.
  const parent = leaf.kind === "hole" ? leaf.parent : undefined;
  const prefixed =
    parent === undefined || parent.kind === "unaryOp"
      ? acceptedTypesAt(spine, leafAt, env, parent !== undefined ? List.from([parent.operator.op]) : undefined)
      : kNothingRestricts;
  const underPrefix = prefixed.underPrefix;
  const placed = placedValueAt(missingOperandStart(spine, leaf), spine, env);
  // The infix operator whose right operand starts here, and what it holds that operand to.
  const opAt =
    parent?.kind === "binaryOp" ? leafAt : parent?.kind === "assignment" ? -1 : rightOperandStandingAt(spine, leafAt);
  const operation = opAt >= 0 ? (spine.levels.get(opAt).node as BinaryOpExpr) : undefined;
  const rightTarget = operation !== undefined ? rightOperandTarget(operation, opAt, spine, env) : undefined;
  // An operator none of whose results reaches where it stands takes no right operand.
  if (operation !== undefined && rightTarget !== undefined) {
    const leftType = typeRule.valueTypeOf(operation.left, env.conversions, env.types)!;
    if (!operatorReaches(spine, opAt, operation.operator, leftType, env)) return;
  }
  const operandTakesNil = underPrefix.size() === 0 && rightTarget?.takesNilLiteral === true;
  // In an argument value the operand takes the right operand's target, or else
  // the targets of the level holding it (`standingTargets`, the held value's
  // own for a value its tier turned away); an argument that takes every value
  // constrains nothing, and an operand inside it is offered as at the side's root.
  if (region.kind === "argumentValue" && region.owner !== undefined) {
    const regionAt = spine.levels.indexOf(region);
    const wholeValue = !(leaf.kind === "hole" && leaf.parent !== undefined) && isWholeValueOf(spine, regionAt, leafAt);
    const target = rightTarget?.holds;
    const targets =
      target !== undefined ? List.from([target]) : (standingTargets(spine, regionAt, env) ?? List.empty());
    // In an empty group that is the argument's whole value, the nil literal is
    // held to its own type as every value there is: for a bare value, by the
    // trial of a value of the nil type where the bare value starts.
    const groupTakesNil =
      leaf.kind === "emptyGroup" &&
      region.node === leaf.level.node &&
      targets.toArray().some((held) => held(CoreTypeIds.Nil) !== undefined);
    const bareStart = wholeValue ? bareValueStartOf(region) : undefined;
    suggestOperandStart(targets, env, {
      everyValue: target === undefined && openValueTakesEveryValue(region.owner, region.node, spine, env),
      offerNil: operandTakesNil || groupTakesNil,
      asOperand: underPrefix.size() > 0 ? prefixed.asOperand : !wholeValue,
      underPrefix,
      placed,
      wholeGroup: leaf.kind === "emptyGroup",
      stands: bareStart !== undefined ? standsFrom(bareStart, env) : undefined,
    });
    return;
  }
  // Elsewhere it takes the right operand's target, the assigned value's, or
  // else `context.expectedType`; where the assignment takes no value (its
  // target's type does not settle and, a target that takes every value, no
  // value tile's type does), nothing is offered.
  const assigned = operation === undefined ? assignedValueStartingAt(spine, leafAt, parent, env) : undefined;
  if (assigned !== undefined && !assigned.takesSome()) return;
  const assignedValue = appendSpine.enclosingLevel(spine, leafAt, kAssignedValueKinds);
  const wholeAssignedValue =
    leaf.kind === "hole"
      ? leaf.parent?.kind === "assignment"
      : assignedValue !== undefined && isWholeValueOf(spine, spine.levels.indexOf(assignedValue), leafAt);
  const target = rightTarget?.holds ?? assigned?.holds;
  const standingType = assigned === undefined ? context.expectedType : undefined;
  // What the reach makes of a placed value, held to the target the value tiles are fitted to.
  const fittingTarget = target ?? (standingType !== undefined ? fixedTarget(standingType) : undefined);
  const placedHere = placed(fittingTarget !== undefined ? List.from([fittingTarget]) : undefined);
  suggestExpressionTiles(
    env,
    standingType,
    true,
    underPrefix.size() > 0 ? prefixed.asOperand : !wholeAssignedValue,
    underPrefix,
    placedHere,
    leaf.kind === "emptyGroup",
    target
  );
  const takesNil = operandTakesNil || (wholeAssignedValue && assigned?.takesNilLiteral === true);
  // The nil literal stores an assignment's target type, never the nil type: as the whole assigned value
  // it settles by `takesNilLiteral` alone, and is otherwise taken only where an operator carries it on.
  const nilPlaced =
    wholeAssignedValue && assigned !== undefined
      ? placed(
          List.from<ValueTarget>([
            (valueType) => (valueType === CoreTypeIds.Nil ? undefined : assigned.holds(valueType)),
          ])
        )
      : placedHere;
  const nilCarried = fittingTarget !== undefined && underPrefix.size() === 0 && nilPlaced.carries(CoreTypeIds.Nil);
  if (takesNil || nilCarried) suggestNilLiteral(context.ruleSide, catalogs, result);
}

/**
 * The index of the level of `spine` whose node is the infix operator whose
 * right operand is the standing level (see `acceptedTypesAt`) of the level at
 * index `from`, out through prefix operand levels and groups; -1 where that
 * level is no right operand.
 */
function rightOperandStandingAt(spine: AppendSpine, from: number): number {
  const standing = appendSpine.enclosingLevel(spine, from, kStandingLevelKinds);
  if (standing === undefined || standing.kind !== "rightOperand") return -1;
  const standingAt = spine.levels.indexOf(standing);
  return standingAt > 0 && spine.levels.get(standingAt - 1).node.kind === "binaryOp" ? standingAt - 1 : -1;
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
  const { conversions, types, result } = env;
  const leaf = spine.leaf;

  // The parameter word lone at the end of the innermost call, whose value an operand appended here starts.
  const word = leaf.kind === "callEnd" ? leaf.word : undefined;
  const awaitedWordOf = (call: CallExpr) => (leaf.kind === "callEnd" && leaf.call.call === call ? word : undefined);
  const openValues = openArgumentValuesOf(spine);
  const isComplete = (open: OpenCall) => callIsComplete(open, awaitedWordOf(open.call), openValues, spine, env);
  // Whether the result of `open` waits where the call stands, judged with the
  // argument value its end holds: as it stands (see `heldAtEnd`), or `held`.
  const resultWaitsForReader = (open: OpenCall, held = heldAtEnd(open, awaitedWordOf(open.call), spine)) =>
    waitsForReader(open.call, acceptedTypesAt(spine, spine.levels.indexOf(open.enclosing), env, undefined, held), env);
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

  if (leaf.kind !== "callEnd" && leaf.kind !== "value") {
    suggestMissingOperand(spine, env);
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
  const primaryType = primary !== undefined ? typeRule.valueTypeOf(primary, conversions, types) : undefined;
  const accepted = primary !== undefined ? acceptedTypesAt(spine, primaryAt, env) : kNothingRestricts;
  // A value or call result that waits for a reader where it stands, or the
  // whole value its tier turned away whatever its type, takes its accessors,
  // restricted to the accepted types, and the infix operators that read it, or
  // the prefix operator expression over it, as their own left operand with an
  // accepted result, and only the tiles that may stand before them: the close
  // paren where a reader reads the closed group, and the innermost call's own
  // argument tiles.
  const waiting =
    primary !== undefined &&
    primaryType !== undefined &&
    (standsTurnedAway(spine, primaryAt) || waitsForReader(primary, accepted, env));
  if (primary !== undefined && primaryType !== undefined && waiting) {
    const offeredBefore = result.exact.size() + result.withConversion.size();
    suggestAccessorTiles(env, result, primaryType, accepted, carriedAt(spine, primaryAt, undefined, env));
    const reading = infixOperatorsReading(spine, primary, primaryType, accepted, env);
    suggestInfixOperators(env, (op) =>
      reading.contains(op) ? appendSpine.infixBinding(spine, op)?.level.node : undefined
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

  // An argument tile goes into a call whose result, with its argument value
  // held (`heldValueLevel`), waits for a reader only where the call stays
  // readable with it placed (see `readableWith`); the call is the one the
  // tile's trial names, or for the value of a lone parameter word, that
  // word's call.
  const keepsOf = new Dict<number, ArgumentKeeps>();
  const keepsFor = (callAt: number | undefined): ArgumentKeeps | undefined => {
    if (callAt === undefined) return undefined;
    const known = keepsOf.get(callAt);
    if (known !== undefined) return known;
    const open = spine.calls.find((call) => callSpanOf(call.call).from === callAt);
    if (open === undefined || !resultWaitsForReader(open, heldValueLevel(open, spine))) return undefined;
    const keeps = readableWith(open, spine, env);
    keepsOf.set(callAt, keeps);
    return keeps;
  };

  // A parameter word lone at the end takes its value: a value placed right
  // after it is the word's value, never a bare value.
  if (leaf.kind === "callEnd" && word !== undefined) {
    const keeps = keepsFor(callSpanOf(leaf.call.call).from);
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
  const segment = appendSpine.segmentCalls(spine);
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
  // it binds to, when every call it ends is complete; when no call it ends,
  // other than the one it takes as its own left operand (the call, or a prefix
  // operator expression over it with no group between them, `prefixedValues`),
  // leaves a result waiting for a reader where it stands (`waitsForReader`),
  // since no reader can follow once it is placed; and, where the expression it
  // binds to has a type, when over some right operand its result reaches where
  // it binds (`operatorReaches`). The assignment operator is offered only where
  // that expression stands outside every argument value.
  const readsAsLeftOperand = (closed: OpenCall, left: Expr): boolean => {
    if (closed.call === left) return true;
    const callType = typeRule.valueTypeOf(closed.call, conversions, types);
    return (
      callType !== undefined &&
      prefixedValueAt(prefixedValues(spine, closed.call, callType, conversions), left) !== undefined
    );
  };
  suggestInfixOperators(env, (op) => {
    const binding = appendSpine.infixBinding(spine, op);
    if (binding === undefined) return undefined;
    for (let i = 0; i < binding.closes.size(); i++) {
      const closed = binding.closes.get(i);
      if (!isComplete(closed)) return undefined;
      if (!readsAsLeftOperand(closed, binding.level.node) && resultWaitsForReader(closed)) return undefined;
    }
    if (op.op.id === CoreOpId.Assign) return insideArgumentValue(spine, binding.level) ? undefined : binding.level.node;
    const boundType = typeRule.valueTypeOf(binding.level.node, conversions, types);
    if (boundType === undefined || !operatorHasFirstOperandOverload(op, boundType)) return binding.level.node;
    const boundAt = spine.levels.indexOf(binding.level);
    return operatorReaches(spine, boundAt, op, boundType, env) ? binding.level.node : undefined;
  });

  // The accessors of the value, or of the innermost call's result when that call
  // is complete and an enclosing expression takes it, restricted to the accepted types.
  if (primary !== undefined) {
    suggestAccessorTiles(env, result, primaryType, accepted, carriedAt(spine, primaryAt, undefined, env));
  }

  // The close paren when the walk goes past every call inside the open group
  // and the group's content, closed, reaches where the group stands, or when
  // `expr` is a closed group with unclosed parentheses before it; in a reading
  // that holds a value its tier turned away, only for a group opened inside it.
  let walksPastSegment = true;
  for (let i = 0; i < segment.size(); i++) {
    if (!walksPast(segment.get(i))) walksPastSegment = false;
  }
  const closes =
    spine.groupBarrier >= 0 ? walksPastSegment && closedGroupReaches(spine, env) : expr.parenGroup === "closed";
  if (closes && groupOpensInsideHeldValue(spine)) suggestCloseParenIfNeeded(env);
}

/** The tile indices of the calls of `calls`. */
function callTilesOf(calls: ReadonlyList<OpenCall>): ReadonlyList<number> {
  const at = List.empty<number>();
  for (let i = 0; i < calls.size(); i++) at.push(callSpanOf(calls.get(i).call).from);
  return at.asReadonly();
}

/** The tile of a sensor, actuator or shaper call. */
type CallTile = CallExpr["tileDef"];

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
 * to an argument that takes every value, what the reach makes of a placed
 * tile, the types a group's value may have there, and whether a value of a
 * type stands placed there (`standsFrom`).
 */
interface BareValueStart {
  readonly target: ValueTarget;
  readonly everyValue: boolean;
  readonly placed: PlacedValueAt;
  readonly groupTypes: ReadonlyList<TypeId>;
  readonly stands?: TypeStands;
}

/**
 * A bare value starting at the position for one of the calls of `calls` on
 * `spine`, each type asked by its own trial (see `bareValueTarget`); undefined
 * where none of them declares an anonymous argument, so no trial runs there.
 * `placed` asks of a value of a type, or a tile of it, from the call the trial
 * of a value of that type names, else from the innermost call; where the
 * parser places the value an accessor or operator makes of it in another
 * call, the two can differ. `groupTypes` are those of `bareValueTypes`.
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
  const ownerOf = (valueType: TypeId | undefined): number => {
    const trial = valueType !== undefined ? env.trials.ofValue(start, valueType) : undefined;
    const index = trial?.call !== undefined ? at.indexOf(trial.call) : -1;
    return index >= 0 ? index : 0;
  };
  const placed: PlacedValueAt = (targets) => {
    const byOwner = new Dict<number, PlacedValue>();
    const from = (owner: number): PlacedValue => {
      let known = byOwner.get(owner);
      if (known === undefined) {
        known = placedValueAt(argumentValueStart(spine, calls.get(owner)), spine, env)(targets);
        byOwner.set(owner, known);
      }
      return known;
    };
    return {
      carries: (valueType) => from(ownerOf(valueType)).carries(valueType),
      readsCall: (tileDef) => from(ownerOf(getTileOutputType(tileDef))).readsCall(tileDef),
      // No assignment reads a value standing in an argument value.
      readByAssignment: () => false,
      prefixCarries: (resultType, precedence) => from(ownerOf(resultType)).prefixCarries(resultType, precedence),
    };
  };
  return {
    target: bareValueTarget(start, at, env),
    everyValue: bareValueTakesEveryValue(start, at, env),
    placed,
    groupTypes,
    stands: standsFrom(start, env),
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
  suggestAccessorTiles(env, accessors, valueType, accepted, carriedAt(closed, groupAt - 1, undefined, env));
  if (accessors.exact.size() + accessors.withConversion.size() > 0) return true;
  return infixOperatorsReading(closed, value, valueType, accepted, env).size() > 0;
}

/**
 * Whether a value of a type, standing whole as the node of the level at index
 * `at` of `spine` (a primary there, such as a field an accessor reads),
 * reaches a taken type (see `reaches`); `standIn` is as for `reaches`.
 */
function carriedAt(spine: AppendSpine, at: number, standIn: StandIn | undefined, env: AppendEnv): TypeCarried {
  return (valueType) => reaches(spine, at, valueType, undefined, standIn, env);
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
  const resultType = typeRule.valueTypeOf(open.call, env.conversions, env.types);
  if (resultType === undefined) return false;
  return readsGroupAround(spine, open.call, resultType, env);
}

/**
 * Whether `open`, an open call on `spine` whose result waits for a reader,
 * stays readable at the position: it is the whole content of a group whose
 * closed form a reader reads (`callReadAsClosedGroup`); its result reaches
 * where it stands once its last argument value is complete
 * (`callResultReaches`); or, where a reader reads the result once a word has
 * ended the call (`resultReadOnceEnded`), it takes a word that ends it
 * (`takesEndingWord`): at the position where no value is pending
 * (`pendingValueOf`), after a value of a pending parameter's type, or for a
 * pending bare value after a value of some type `readableValueTypes` keeps.
 */
function resultStaysReadable(open: OpenCall, spine: AppendSpine, env: AppendEnv): boolean {
  if (callReadAsClosedGroup(open, spine, env)) return true;
  const pending = pendingValueOf(open, spine, env);
  if (pending === undefined) {
    const ends = takesEndingWord(callAtOf(open), (word) => env.trials.of(word), env);
    if (ends && resultReadOnceEnded(open, spine, env)) return true;
  } else if (pending.typeId !== undefined) {
    const typeId = pending.typeId;
    const trialOf = (word: IBrainTileDef) => env.trials.ofAfterValue(pending.start, typeId, word);
    if (takesEndingWord(callAtOf(open), trialOf, env) && resultReadOnceEnded(open, spine, env)) return true;
  } else {
    const types = readableValueTypes(open, pending.start, spine, env);
    const asked = bareValueTypes(List.from([open]), env.catalogs).toArray();
    if (types === undefined || asked.some((valueType) => types(valueType))) return true;
  }
  return callResultReaches(open, spine, env);
}

/**
 * Whether a reader reads the result of `open`, an open call on `spine`, once a
 * word has ended it: the result reaches where the call stands with no level
 * held (`reaches`), or, a struct, an accessor offered after it reaches a type
 * the place holds it to (`Fitting.readThroughAccessors`, with the place's
 * `carried` and `stands`). A result of no type, or a place that restricts
 * nothing, is read. Invariant 22 of `tile-suggestions.instructions.md` states
 * the rule.
 */
function resultReadOnceEnded(open: OpenCall, spine: AppendSpine, env: AppendEnv): boolean {
  const resultType = typeRule.valueTypeOf(open.call, env.conversions, env.types);
  if (resultType === undefined) return true;
  const at = spine.levels.indexOf(open.enclosing);
  if (reaches(spine, at, resultType, undefined, undefined, env)) return true;
  const { targets, asOperand, underPrefix, stands } = acceptedTypesAt(spine, at, env);
  if (targets === undefined) return true;
  const carried = carriedAt(spine, at, undefined, env);
  return targets
    .toArray()
    .some((target) => fittingAt(target, asOperand, underPrefix, env, carried, stands).readThroughAccessors(resultType));
}

/** A call a word may end: its tile, at index `at` of the tiles its trials parse. */
interface CallAt {
  readonly tileDef: CallTile;
  readonly at: number;
}

/** The tile of the open call `open` and where it stands. */
function callAtOf(open: OpenCall): CallAt {
  return { tileDef: open.call.tileDef, at: callSpanOf(open.call).from };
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
 * Whether accessors may read the result of `tileDef`, a tile placed at the
 * position (see `reachThroughAccessors`): not for a struct-valued sensor or
 * value shaper whose call does not stay readable once placed. The call stays
 * readable where it is the whole content of an unclosed group (`wholeGroup`),
 * which can close before the accessor; where it is complete alone
 * (`completeAlone`, by default `PlacementTrials.placedCallComplete`); or where
 * one word placed right after its tile ends it (`endsRightAfterTile`). A call
 * whose ending word another tile must precede is the limit of invariant 22 of
 * `tile-suggestions.instructions.md`.
 */
function accessorsMayRead(
  tileDef: IBrainTileDef,
  env: AppendEnv,
  wholeGroup: boolean,
  completeAlone = () => env.trials.placedCallComplete(tileDef)
): boolean {
  if (wholeGroup || (tileDef.kind !== "sensor" && tileDef.kind !== "shaper")) return true;
  const outputType = getTileOutputType(tileDef);
  if (outputType === undefined || env.types.get(outputType)?.coreType !== NativeType.Struct) return true;
  return completeAlone() || endsRightAfterTile(tileDef, env);
}

/**
 * Whether one word placed right after the sensor or shaper tile `tileDef`,
 * placed at the position, ends its call. The call stands as a value once
 * placed, so a word's trial is read as showing a problem only where that value
 * does not stand as placed (`standsAsPlaced`): a call its tier turns away,
 * with no problem inside it, ends by the word as any call does.
 */
function endsRightAfterTile(tileDef: IBrainTileDef, env: AppendEnv): boolean {
  const placed: CallAt = { tileDef: tileDef as CallTile, at: env.tiles.size() };
  return takesEndingWord(
    placed,
    (word) => {
      const trial = env.trials.ofAfter([tileDef], word);
      return { ...trial, holdsProblem: !standsAsPlaced(trial) };
    },
    env
  );
}

/** An argument value with no tile placed: the one a call's next tiles start. */
const kUnplacedValue: Expr = { nodeId: 0, kind: "empty" };

/**
 * Whether the result of `open`, an open call on `spine`, reaches where the
 * call stands once its last argument value is complete (see `reaches`), that
 * value's level held (`heldValueLevel`): taken there, or carried on by an
 * infix operator that ends the call.
 */
function callResultReaches(open: OpenCall, spine: AppendSpine, env: AppendEnv): boolean {
  const resultType = typeRule.valueTypeOf(open.call, env.conversions, env.types);
  if (resultType === undefined) return false;
  const enclosingAt = spine.levels.indexOf(open.enclosing);
  return reaches(spine, enclosingAt, resultType, undefined, undefined, env, heldValueLevel(open, spine));
}

/** The argument value level `open`, an open call on `spine`, owns there: its last value's, or undefined. */
function ownedValueLevel(open: OpenCall, spine: AppendSpine): SpineLevel | undefined {
  const at = spine.levels.indexOf(open.enclosing) + 1;
  const level = at < spine.levels.size() ? spine.levels.get(at) : undefined;
  return level?.owner === open ? level : undefined;
}

/**
 * The argument value level whose operators bind inside `open`, an open call
 * on `spine`, as the call stands: the level of its last value, or, while the
 * call is incomplete or `awaitedWord` awaits its value, the level its next
 * value opens; undefined where an infix operator appended after the call ends
 * it (see `reaches`).
 */
function heldAtEnd(
  open: OpenCall,
  awaitedWord: ParameterSlotExpr | undefined,
  spine: AppendSpine
): SpineLevel | undefined {
  const owned = ownedValueLevel(open, spine);
  if (owned !== undefined) return owned;
  const incomplete = open.call.incomplete === true || hasParametersNeedingValues(open.call, awaitedWord);
  return incomplete ? appendSpine.argumentValueLevel(open, kUnplacedValue) : undefined;
}

/**
 * The argument value level of `open`, an open call on `spine`, that a value
 * going into it ends at: the level of its last value, or the one its next
 * value opens (see `reaches`).
 */
function heldValueLevel(open: OpenCall, spine: AppendSpine): SpineLevel {
  return ownedValueLevel(open, spine) ?? appendSpine.argumentValueLevel(open, kUnplacedValue);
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
 * its node, with the calls `calls` open around it; `closedAt`, where the value
 * is the whole content of an unclosed group, the index of the level the group
 * stands at once closed. Build it with `missingOperandStart` or
 * `argumentValueStart`.
 */
interface ValueStart {
  readonly at: number;
  readonly levelOf: (node: Expr) => SpineLevel;
  readonly calls: ReadonlyList<OpenCall>;
  readonly closedAt?: number;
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
    ? { at: leafAt, levelOf: (node) => appendSpine.operandLevel(parent, node, leaf.level.mode), calls: spine.calls }
    : {
        at: leafAt - 1,
        levelOf: (node) => ({ ...leaf.level, node }),
        calls: spine.calls,
        closedAt: leaf.kind === "emptyGroup" ? leafAt - 1 : undefined,
      };
}

/** Where a value of the open call `call` on `spine`, its bare value or a parameter's value, starts. */
function argumentValueStart(spine: AppendSpine, call: OpenCall): ValueStart {
  return {
    at: spine.levels.indexOf(call.enclosing),
    levelOf: (node) => appendSpine.argumentValueLevel(call, node),
    calls: spine.calls.slice(0, spine.calls.indexOf(call) + 1),
  };
}

/**
 * What the reach makes of a value tile placed where a value starts, held
 * there to given targets (see `placedValueAt`): `carries`, whether a value of
 * a type reaches a taken type from where it stands (`reaches`, asked at the
 * level standing in for it); `readsCall`, for a sensor tile, how its result is
 * read once its arguments end (see `CallReading`), undefined for any other
 * tile; `readByAssignment`, whether the assignment operator the picker offers,
 * placed after an l-value of a type standing there, reads it
 * (`assignmentReadsAt`); `prefixCarries`, see `PrefixCarried`.
 */
interface PlacedValue {
  readonly carries: TypeCarried;
  readonly readsCall: (tileDef: IBrainTileDef) => CallReading | undefined;
  readonly readByAssignment: TypeCarried;
  readonly prefixCarries: PrefixCarried;
}

/**
 * Whether a prefix operator expression of `resultType` placed where a value
 * starts reaches, through infix operators that bind below `precedence` (the
 * prefix operator's own), a type one of the value's targets holds exactly
 * (`heldExactlyBy`, `reaches`); true where no target restricts the value.
 */
type PrefixCarried = (resultType: TypeId, precedence: number) => boolean;

/**
 * How the result of a sensor or value shaper tile placed at the position is
 * read: `completeAlone`, whether the parse reads its call complete with no
 * argument; `carried`, whether a value of a type reaches a taken type from
 * where the call stands, with no level held where one word right after its
 * tile ends it, else with the argument value level it opens held (see
 * `reaches`); `fieldCarried`, whether a field an accessor reads off it reaches
 * a taken type, from where the call stands where that word ends it, else from
 * where its group stands once closed, and undefined where no accessor reads it
 * (see `accessorsMayRead`). Build it with `callReading`.
 */
interface CallReading {
  readonly completeAlone: () => boolean;
  readonly carried: TypeCarried;
  readonly fieldCarried: () => TypeCarried | undefined;
}

/**
 * Where the call of a tile placed at the position stands, for `callReading`:
 * at the level at index `at` of `spine` (`standIn` as for `reaches`), `held`
 * the argument value level it opens, `closedCarries` what the reach makes of
 * the closed group around it where it is an unclosed group's whole content,
 * and `completeAlone` whether the parse reads it complete with no argument.
 */
interface PlacedCall {
  readonly spine: AppendSpine;
  readonly at: number;
  readonly standIn: StandIn | undefined;
  readonly held: SpineLevel;
  readonly closedCarries: TypeCarried | undefined;
  readonly completeAlone: () => boolean;
}

/**
 * How the result of `tileDef`, a sensor or value shaper tile placed at the
 * position whose call stands where `placed` says, is read (see `CallReading`):
 * with no level held where one word right after its tile ends the call
 * (`endsRightAfterTile`), else with the argument value level it opens held.
 */
function callReading(tileDef: IBrainTileDef, placed: PlacedCall, env: AppendEnv): CallReading {
  const { spine, at, standIn, held } = placed;
  const carries = carriedAt(spine, at, standIn, env);
  let endsByWord: boolean | undefined;
  const endsRightAfter = (): boolean => {
    if (endsByWord === undefined) endsByWord = endsRightAfterTile(tileDef, env);
    return endsByWord;
  };
  const fieldCarried = (): TypeCarried | undefined => {
    const outputType = getTileOutputType(tileDef);
    const struct = outputType !== undefined && env.types.get(outputType)?.coreType === NativeType.Struct;
    return !struct ? undefined : endsRightAfter() ? carries : placed.closedCarries;
  };
  // A call one word right after its tile ends holds no level; what a type reaches with a level held, it reaches
  // with none, so the word is tried only where the held level withholds the type.
  const carried: TypeCarried = (valueType) =>
    reaches(spine, at, valueType, undefined, standIn, env, held) || (carries(valueType) && endsRightAfter());
  return { completeAlone: placed.completeAlone, carried, fieldCarried };
}

/** The `PlacedValue` of a value start held to `targets` (undefined: nothing restricts it). */
type PlacedValueAt = (targets: ReadonlyList<ValueTarget> | undefined) => PlacedValue;

/**
 * What the reach makes of a value tile placed at `start` on `spine`, held to
 * the targets given (see `PlacedValue`). The level it stands at exists only
 * as a stand-in (see `spineWithValueAt`), so those targets stand for its own
 * (see `StandIn`). A sensor tile is asked as where its call ends
 * (`callReading`), complete alone where the parse of it alone reads it so
 * (`PlacementTrials.placedCallComplete`).
 */
function placedValueAt(start: ValueStart, spine: AppendSpine, env: AppendEnv): PlacedValueAt {
  return (targets) => {
    const level = start.levelOf(kUnplacedValue);
    const placedSpine = spineWithValueAt(spine, start.at, level, start.calls);
    const standIn: StandIn = { level, targets };
    const carries = carriedAt(placedSpine, start.at + 1, standIn, env);
    const closedCarries = start.closedAt !== undefined ? carriedAt(spine, start.closedAt, undefined, env) : undefined;
    const readsCall = (tileDef: IBrainTileDef): CallReading | undefined => {
      if (tileDef.kind !== "sensor") return undefined;
      const node: SensorExpr = {
        nodeId: 0,
        kind: "sensor",
        tileDef: tileDef as BrainTileSensorDef,
        anons: List.empty(),
        parameters: List.empty(),
        modifiers: List.empty(),
        span: { from: 0, to: 0 },
      };
      const held = appendSpine.argumentValueLevel(appendSpine.openCallAt(node, level), kUnplacedValue);
      const completeAlone = () => env.trials.placedCallComplete(tileDef);
      return callReading(
        tileDef,
        { spine: placedSpine, at: start.at + 1, standIn, held, closedCarries, completeAlone },
        env
      );
    };
    let standing: AcceptedTypes | undefined;
    const readByAssignment: TypeCarried = (targetType) => {
      const assign = offeredInfixOperators(env).find((opDef) => opDef.op.id === CoreOpId.Assign);
      if (assign === undefined) return false;
      if (standing === undefined) standing = acceptedTypesAt(placedSpine, start.at + 1, env);
      return assignmentReadsAt(placedSpine, assign, targetType, standing, env);
    };
    const heldExactly = targets !== undefined ? heldExactlyBy(targets) : undefined;
    const prefixCarries: PrefixCarried = (resultType, precedence) =>
      heldExactly === undefined ||
      reaches(placedSpine, start.at + 1, resultType, precedence, standIn, env, undefined, heldExactly);
    return { carries, readsCall, readByAssignment, prefixCarries };
  };
}

/**
 * The infix operators offered at the position (`offeredInfixOperators`) that
 * read `primary`, a complete value or call result of `primaryType` standing
 * where `accepted` says, appended at the position of `spine`: each takes as
 * its own left operand (`infixBinding`) `primary` or a prefix operator
 * expression over it (`prefixedValues`), takes that expression's type exactly
 * as its first operand (`operatorHasFirstOperandOverload`), and over some
 * right operand gives a result that reaches where it binds
 * (`operatorReaches`); or it is the assignment operator and
 * `assignmentReads` holds.
 */
function infixOperatorsReading(
  spine: AppendSpine,
  primary: Expr,
  primaryType: TypeId,
  accepted: AcceptedTypes,
  env: AppendEnv
): ReadonlyList<BrainTileOperatorDef> {
  const reads = prefixedValues(spine, primary, primaryType, env.conversions);
  const reading = List.empty<BrainTileOperatorDef>();
  const operators = offeredInfixOperators(env);
  for (let i = 0; i < operators.size(); i++) {
    const opDef = operators.get(i);
    const binding = appendSpine.infixBinding(spine, opDef);
    const read = binding !== undefined ? prefixedValueAt(reads, binding.level.node) : undefined;
    if (binding === undefined || read === undefined) continue;
    if (opDef.op.id === CoreOpId.Assign) {
      // The prefix operators over the expression read stand over the assignment.
      const standing: AcceptedTypes = { ...accepted, underPrefix: accepted.underPrefix.slice(read.depth) };
      if (assignmentReads(read.expr, opDef, spine, standing, env)) reading.push(opDef);
      continue;
    }
    if (!operatorHasFirstOperandOverload(opDef, read.type)) continue;
    if (operatorReaches(spine, spine.levels.indexOf(binding.level), opDef, read.type, env)) {
      reading.push(opDef);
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
    const typing = typeRule.resolveUnaryOperator(operation.operator.op, typeId, conversions);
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
 * Whether the assignment operator `assign` reads `primary`, the value at the
 * leaf of `spine`, standing where `accepted` says: `primary` is an l-value (a
 * variable or a field access, `isLValue`) and `assignmentReadsAt` holds for
 * its target's type (`assignmentTargetType`).
 */
function assignmentReads(
  primary: Expr,
  assign: BrainTileOperatorDef,
  spine: AppendSpine,
  accepted: AcceptedTypes,
  env: AppendEnv
): boolean {
  if ((primary.kind !== "variable" && primary.kind !== "fieldAccess") || !isLValue(primary)) return false;
  const targetType = assignmentTargetType(primary);
  return targetType !== undefined && assignmentReadsAt(spine, assign, targetType, accepted, env);
}

/**
 * Whether the assignment operator `assign`, placed after the value at the
 * leaf of `spine`, an l-value of `targetType` standing where `accepted` says,
 * reads it: it binds to that value itself (`infixBinding`), outside every
 * argument value, and the assignment takes some value there, its result
 * settling where the value stands (`assignedValueTarget`). Read after a
 * waiting value (`assignmentReads`) and where a value starts
 * (`PlacedValue.readByAssignment`); invariant 10 states the rule.
 */
function assignmentReadsAt(
  spine: AppendSpine,
  assign: BrainTileOperatorDef,
  targetType: TypeId,
  accepted: AcceptedTypes,
  env: AppendEnv
): boolean {
  const leaf = spine.leaf;
  if (leaf.kind !== "value" || appendSpine.infixBinding(spine, assign)?.level !== leaf.level) return false;
  if (insideArgumentValue(spine, leaf.level)) return false;
  const settlesAs = (valueType: TypeId) => acceptedWhereStanding(valueType, accepted, env.conversions);
  return assignedValueTarget(targetType, settlesAs, env).takesSome();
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
 * starts after the first `start` tiles, standing for the whole value
 * (invariant 22 of `tile-suggestions.instructions.md`): every type (undefined)
 * where the call's result, that value's level held, does not wait for a
 * reader, a closed group reads it or it reaches where the call stands
 * (`callReadAsClosedGroup`, `callResultReaches`); else, where a reader reads
 * the result once a word has ended the call (`resultReadOnceEnded`; none
 * elsewhere), each type after a finished value of which the call takes a word
 * that ends it (`takesEndingWord`, tried by `PlacementTrials.ofAfterValue`).
 */
function readableValueTypes(
  open: OpenCall,
  start: number,
  spine: AppendSpine,
  env: AppendEnv
): ReadableTypes | undefined {
  const enclosingAt = spine.levels.indexOf(open.enclosing);
  const accepted = acceptedTypesAt(spine, enclosingAt, env, undefined, heldValueLevel(open, spine));
  if (!waitsForReader(open.call, accepted, env)) return undefined;
  if (callReadAsClosedGroup(open, spine, env) || callResultReaches(open, spine, env)) return undefined;
  const call = callAtOf(open);
  let readOnceEnded: boolean | undefined;
  return (valueType) => {
    if (!takesEndingWord(call, (word) => env.trials.ofAfterValue(start, valueType, word), env)) return false;
    if (readOnceEnded === undefined) readOnceEnded = resultReadOnceEnded(open, spine, env);
    return readOnceEnded;
  };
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
    everyValue: typeRule.takesEveryValue(wordType),
    placed: placedValueAt(argumentValueStart(spine, open), spine, env),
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
    placed: start.placed,
    offerOpenParen: someTypeTaken(start.groupTypes, target),
    stands: start.stands,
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
 * classified against `target`, else `expectedType` (`classifyTypeCompatibility`).
 * With `valueOnly`, only value-producing tiles, no actuator and no nil literal.
 * A head-only sensor is offered only at the side's head (`mayStandAtPosition`).
 * The tiles stand as an operator's operand when `asOperand`, and as the operand
 * of the prefix operators `underPrefix` (innermost first). With `placed`, held
 * to the same target, a tile the reach carries on is offered too, and a variable
 * whose type takes every value where the assignment operator placed after it
 * reads it (`PlacedValue.readByAssignment`); `wholeGroup` tells the value is the
 * whole content of an unclosed group (`accessorsMayRead`).
 */
function suggestExpressionTiles(
  env: AppendEnv,
  expectedType: TypeId | undefined,
  valueOnly = false,
  asOperand = false,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator> = kNoPrefixOperators,
  placed?: PlacedValue,
  wholeGroup = false,
  target?: ValueTarget
): void {
  const { context, providersSeen, catalogs, conversions, result } = env;
  const seen = new UniqueSet<string>();
  const fitting = fittingAt(
    target ?? (expectedType !== undefined ? fixedTarget(expectedType) : undefined),
    asOperand,
    underPrefix,
    env,
    placed?.carries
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

      // Skip modifier, parameter, and accessor tiles (only valid in specific
      // contexts), and shapers, which begin no value.
      if (
        tileDef.kind === "modifier" ||
        tileDef.kind === "parameter" ||
        tileDef.kind === "accessor" ||
        tileDef.kind === "shaper"
      )
        continue;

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
        if (!prefixOperatorOffered(opDef, prefixTargets, underPrefix, asOperand, conversions, placed)) continue;
      }

      if (!mayStandAtPosition(tileDef, env)) continue;
      const insideParens = env.unclosedParenDepth > 0;

      // In value-only mode, skip actuators (they return Void, not a value).
      // Inside unclosed parentheses, actuators are also excluded -- only
      // value-producing expressions are valid inside grouped expressions.
      if ((valueOnly || insideParens) && tileDef.kind === "actuator") continue;

      if (valueOnly && isNilLiteral(tileDef)) continue;

      // Check placement compatibility with rule side
      if (!isPlacementValid(tileDef, context.ruleSide)) continue;

      // A tile needing a provider is valid only where it sees one.
      if (!providersSeen(tileDef)) continue;

      // A tile reading the WHEN result or the rule above it is valid only where the rule gives it.
      if (!ruleGatesPass(tileDef, env)) continue;

      // Deduplicate across catalogs
      if (seen.has(tileDef.tileId)) continue;
      seen.add(tileDef.tileId);

      // Determine type compatibility; a variable that takes every value is
      // offered too where the assignment operator placed after it reads it.
      const outputType = getTileOutputType(tileDef);
      const typeResult =
        classifyTypeCompatibility(
          outputType,
          fitting,
          accessorsMayRead(tileDef, env, wholeGroup),
          env,
          placed !== undefined ? () => placed.readsCall(tileDef) : undefined
        ) ??
        (tileDef.kind === "variable" &&
        outputType !== undefined &&
        typeRule.takesEveryValue(outputType) &&
        placed?.readByAssignment(outputType) === true
          ? carriedClass(outputType, fitting.target, underPrefix)
          : undefined);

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
 * Suggests the infix operator tiles offered at the position (see
 * `offeredInfixOperators`) that can extend a complete value, each in `exact`
 * as `Unchecked`. A candidate's left operand is `bindingFor(candidate)`;
 * undefined drops the candidate. When that operand has a type (see
 * `valueTypeOf`), a candidate needs an overload taking it as its first
 * operand (see `operatorHasFirstOperandOverload`). The assignment operator is
 * offered only after an l-value, whatever its type.
 */
function suggestInfixOperators(env: AppendEnv, bindingFor: (operator: BrainTileOperatorDef) => Expr | undefined): void {
  const operators = offeredInfixOperators(env);
  for (let i = 0; i < operators.size(); i++) {
    const opDef = operators.get(i);
    const left = bindingFor(opDef);
    if (left === undefined) continue;
    if (opDef.op.id === CoreOpId.Assign) {
      // Assignment is gated by the l-value check alone; the compiler stores a value of any type.
      if (!((left.kind === "variable" || left.kind === "fieldAccess") && isLValue(left))) continue;
    } else {
      const leftType = typeRule.valueTypeOf(left, env.conversions, env.types);
      if (leftType !== undefined && !operatorHasFirstOperandOverload(opDef, leftType)) continue;
    }
    env.result.exact.push({ tileDef: opDef, compatibility: TileCompatibility.Unchecked, conversionCost: 0 });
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
 * `targets` is given (an empty list admits none), or that `carried` says the
 * reach carries on from where the value stands; with `accepted.stands`, a type
 * on the way stands as placed (see `Fitting`).
 */
function suggestAccessorTiles(
  env: AppendEnv,
  result: TileSuggestionResult,
  leftExprType: TypeId | undefined,
  accepted: AcceptedTypes,
  carried: TypeCarried
): void {
  if (leftExprType === undefined) return;

  const typeDef = env.types.get(leftExprType);
  if (!typeDef || typeDef.coreType !== NativeType.Struct) return;

  const { targets, asOperand, underPrefix, stands } = accepted;
  const fittings =
    targets !== undefined
      ? targets.map((target) => fittingAt(target, asOperand, underPrefix, env, carried, stands))
      : List.from([fittingAt(undefined, asOperand, underPrefix, env, carried)]);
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
 * `asOperand`), undefined for no constraint. Under no prefix operator: some
 * overload's result type is held exactly (`holdsExactly`, no conversion), or,
 * with `placed` (held to these targets), reaches a type so held through infix
 * operators that bind below `opDef` (`PlacedValue.prefixCarries`) and stands as
 * placed (`stands`, where given). Under prefix operators: it fits as their
 * operand by its result type alone (`classifyUnderPrefix`).
 */
function prefixOperatorOffered(
  opDef: BrainTileOperatorDef,
  targets: ReadonlyList<ValueTarget> | undefined,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  asOperand: boolean,
  conversions: IConversionRegistry,
  placed?: PlacedValue,
  stands?: TypeStands
): boolean {
  if (targets === undefined && underPrefix.size() === 0) return true;
  const allOverloads = opDef.op.overloads();
  const heldExactly = targets !== undefined ? heldExactlyBy(targets) : undefined;
  for (let oi = 0; oi < allOverloads.size(); oi++) {
    const resultType = allOverloads.get(oi).resultType;
    if (underPrefix.size() === 0) {
      if (heldExactly!(resultType)) return true;
      if (placed === undefined || (stands !== undefined && !stands(resultType))) continue;
      if (placed.prefixCarries(resultType, opDef.op.parse.precedence)) return true;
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
 * operator's operand when `asOperand` is true; `placed` and `stands` as for
 * `prefixOperatorOffered`. A tile needing a provider is offered when the
 * provider gate passes it.
 */
function suggestPrefixOperatorsForValue(
  targets: ReadonlyList<ValueTarget>,
  anyResult: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  asOperand: boolean,
  env: AppendEnv,
  placed?: PlacedValue,
  stands?: TypeStands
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

      const offered = prefixOperatorOffered(
        opDef,
        anyResult ? undefined : targets,
        underPrefix,
        asOperand,
        conversions,
        placed,
        stands
      );
      if (!offered) {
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
 * first); `placed` (held to the targets) and `wholeGroup` are as for
 * `suggestExpressionTiles`; `stands`, given where the value is an argument's
 * whole bare value, as for `Fitting`.
 */
interface OperandStartOptions {
  readonly everyValue: boolean;
  readonly offerNil: boolean;
  readonly asOperand?: boolean;
  readonly underPrefix?: ReadonlyList<IReadOnlyRegisteredOperator>;
  readonly placed?: PlacedValueAt;
  readonly wholeGroup?: boolean;
  readonly offerOpenParen?: boolean;
  readonly stands?: TypeStands;
}

/**
 * Suggests the tiles that start an argument value, as `options` say (see
 * `OperandStartOptions`): of every type, or else fitting one of `targets`,
 * value tiles (see `suggestExpressionsForAnonymousSlots`), the nil literal,
 * also under no prefix operator where an operator carries a value of the nil
 * type on (`PlacedValue.carries`), prefix operators (see
 * `suggestPrefixOperatorsForValue`) and the open paren.
 */
function suggestOperandStart(targets: ReadonlyList<ValueTarget>, env: AppendEnv, options: OperandStartOptions): void {
  const { everyValue, offerNil, asOperand = false, underPrefix = kNoPrefixOperators } = options;
  const placed = !everyValue ? options.placed?.(targets) : undefined;
  suggestExpressionsForAnonymousSlots(
    everyValue ? undefined : targets,
    asOperand,
    underPrefix,
    env,
    placed,
    options.wholeGroup ?? false,
    options.stands
  );
  const nilCarried = placed !== undefined && underPrefix.size() === 0 && placed.carries(CoreTypeIds.Nil);
  if (offerNil || nilCarried) suggestNilLiteral(env.context.ruleSide, env.catalogs, env.result);
  suggestPrefixOperatorsForValue(targets, everyValue, underPrefix, asOperand, env, placed, options.stands);
  if (options.offerOpenParen !== false) suggestOpenParen(env.context.ruleSide, env.catalogs, env.result);
}

/**
 * Suggests the value-producing expression tiles (never the nil literal) that
 * begin an operand, or factory tiles, matching one of `targets` at the best
 * match (exact, the cheapest conversion, unchecked), standing as an operator's
 * operand when `asOperand` is true, under the prefix operators `underPrefix`
 * (`classifyTypeCompatibility`; a tile `placed` says the reach carries on
 * too). With `targets` undefined: every one, exact at cost 0, as a target's
 * whole value; as an operand, or under a prefix operator, every one that fits
 * there, unchecked. With `stands`, a tile whose type does not fit as it is is
 * offered only where a value of its type stands as placed (see `Fitting`).
 * Rule-reading and provider-gated tiles are offered only where their gates pass.
 */
function suggestExpressionsForAnonymousSlots(
  targets: ReadonlyList<ValueTarget> | undefined,
  asOperand: boolean,
  underPrefix: ReadonlyList<IReadOnlyRegisteredOperator>,
  env: AppendEnv,
  placed?: PlacedValue,
  wholeGroup = false,
  stands?: TypeStands
): void {
  const { context, catalogs, result, providersSeen } = env;
  const ruleSide = context.ruleSide;
  const seen = new UniqueSet<string>();
  const unconstrained = fittingAt(undefined, asOperand, underPrefix, env);
  const fittings = targets?.map((target) => fittingAt(target, asOperand, underPrefix, env, placed?.carries, stands));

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
      if (tileDef.kind !== "factory" && !parser.beginsOperand(tileDef)) continue;
      if (!mayStandAtPosition(tileDef, env)) continue;

      // Check placement
      if (!isPlacementValid(tileDef, ruleSide)) continue;

      // A tile needing a provider is valid only where it sees one.
      if (!providersSeen(tileDef)) continue;

      // A tile reading the WHEN result or the rule above it is valid only where the rule gives it.
      if (!ruleGatesPass(tileDef, env)) continue;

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
                env,
                placed !== undefined ? () => placed.readsCall(tileDef) : undefined
              )?.compatibility
            : TileCompatibility.Exact;
      let bestCost = 0;

      for (let ei = 0; fittings !== undefined && ei < fittings.size(); ei++) {
        const typeResult = classifyTypeCompatibility(
          outputType,
          fittings.get(ei),
          accessorsMayRead(tileDef, env, wholeGroup),
          env,
          placed !== undefined ? () => placed.readsCall(tileDef) : undefined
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
