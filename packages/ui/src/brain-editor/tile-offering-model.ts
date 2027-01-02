import { assertUnreachable, type ReadonlyList } from "@wendoo/core";
import {
  CoreCapabilityBits,
  type IBrainTileDef,
  type ITileCatalog,
  isLiteralFactoryTileId,
  isVariableFactoryTileId,
  type LiteralDisplayFormat,
  mkOperatorTileId,
  mkVariableTileId,
  RuleSide,
} from "@wendoo/core/brain";
import type { TileSuggestion, TileSuggestionResult } from "@wendoo/core/brain/language-service";
import {
  type BrainTileAccessorDef,
  type BrainTileFactoryDef,
  type BrainTileLiteralDef,
  type BrainTileOperatorDef,
  BrainTileVariableDef,
  findVariableNamed,
  manufactureLiteralTile,
  manufactureVariableTile,
} from "@wendoo/core/brain/tiles";
import {
  CoreHostActions,
  CoreOpId,
  CoreTypeIds,
  mkActuatorTileId,
  mkSensorTileId,
  mkShaperTileId,
  type TypeId,
} from "@wendoo/core/runtime";
import type { ArmedTileTarget } from "./ArmedTargetContext";
import { groupTilesByLibrary, type TileSourceLibrary, tileSourceNamespace } from "./tile-library-groups";
import { readTypedTileText } from "./typed-tile-text";

/** The group a candidate is filed under in the picker. */
export type TileCandidateGroup =
  | "actuator"
  | "sensor"
  | "shaper"
  | "output"
  | "parameter+modifier"
  | "variable"
  | "accessor"
  | "literal"
  | "page"
  | "operator+controlFlow"
  | "other";

/** Display heading for each {@link TileCandidateGroup}. */
export const tileCandidateGroupNames: Record<TileCandidateGroup, string> = {
  actuator: "Actuators",
  sensor: "Sensors",
  shaper: "Shapers",
  output: "Outputs",
  "parameter+modifier": "Parameters",
  variable: "Variables",
  accessor: "Field Accessors",
  literal: "Literals",
  page: "Pages",
  "operator+controlFlow": "Operators",
  other: "Other",
};

function allTileCandidateGroups<const T extends readonly TileCandidateGroup[]>(
  groups: T & ([TileCandidateGroup] extends [T[number]] ? T : never)
): T {
  return groups;
}

const defaultGroupOrder = allTileCandidateGroups([
  "actuator",
  "sensor",
  "shaper",
  "output",
  "parameter+modifier",
  "variable",
  "accessor",
  "literal",
  "page",
  "operator+controlFlow",
  "other",
]);

const pagesFirstGroupOrder = allTileCandidateGroups([
  "page",
  "literal",
  "variable",
  "output",
  "actuator",
  "sensor",
  "shaper",
  "parameter+modifier",
  "accessor",
  "operator+controlFlow",
  "other",
]);

/**
 * The {@link TileCandidateGroup} a tile is filed under, keyed by kind and, for
 * a sensor, by the `PageSensor` capability, which files it under pages.
 */
export function tileCandidateGroup(tileDef: IBrainTileDef): TileCandidateGroup {
  if (tileDef.kind === "sensor" && tileDef.capabilities().get(CoreCapabilityBits.PageSensor) !== 0) return "page";
  if (tileDef.kind === "factory") {
    if (tileDef.tileId.includes("var.factory")) return "variable";
    if (tileDef.tileId.includes("lit.factory")) return "literal";
    return "other";
  }
  switch (tileDef.kind) {
    case "parameter":
    case "modifier":
      return "parameter+modifier";
    case "operator":
    case "controlFlow":
      return "operator+controlFlow";
    case "actuator":
    case "sensor":
    case "shaper":
    case "output":
    case "variable":
    case "accessor":
    case "literal":
    case "page":
      return tileDef.kind;
    case "undefined":
    case "missing":
      return "other";
    default:
      return assertUnreachable(tileDef.kind);
  }
}

/**
 * True when the tile preceding the armed position switches pages, in which
 * case page tiles lead the group order. `existingTiles` is the side's whole
 * tile list and `positionIndex` the index of the tile replaced or inserted
 * before, undefined at the end of the side.
 */
export function shouldOrderPagesFirst(
  existingTiles: readonly IBrainTileDef[],
  positionIndex: number | undefined
): boolean {
  const precedingIndex = positionIndex != null ? positionIndex - 1 : existingTiles.length - 1;
  if (precedingIndex < 0) return false;
  return existingTiles[precedingIndex]?.tileId === mkActuatorTileId(CoreHostActions.SwitchPage.key);
}

/** How the tile of a candidate read from typed text is made once the candidate is chosen. */
export type TileMaking =
  | {
      readonly kind: "literal";
      readonly factory: BrainTileFactoryDef;
      readonly value: unknown;
      readonly displayFormat?: LiteralDisplayFormat;
    }
  | {
      readonly kind: "variable";
      readonly factory: BrainTileFactoryDef;
      readonly name: string;
      /** The word for the variable's type. */
      readonly typeName: string;
    };

/** One tile offered at the armed position. */
export interface TileCandidate {
  /** Stable identity within one offering; unique across the candidate list. */
  readonly key: string;
  /** The tile placed when this candidate commits, or with `making` a preview of it. */
  readonly tileDef: IBrainTileDef;
  /** The tile's label, resolved by the caller from its visual. A new variable's names its type. */
  readonly label: string;
  readonly group: TileCandidateGroup;
  /** True when the tile fits the position only through a conversion. */
  readonly viaConversion: boolean;
  /** Set where no catalog holds the tile yet: {@link makeCandidateTile} then makes the one to place. */
  readonly making?: TileMaking;
}

/**
 * The tile to place for `candidate`: its own, or the one its `making` describes,
 * made and registered in `catalog` as submitting a create dialog does. Undefined
 * where the factory makes nothing.
 */
export function makeCandidateTile(
  { tileDef, making }: TileCandidate,
  catalog: ITileCatalog | undefined
): IBrainTileDef | undefined {
  switch (making?.kind) {
    case undefined:
      return tileDef;
    case "literal":
      return manufactureLiteralTile(making.factory, catalog, making.value, making.displayFormat);
    case "variable":
      return manufactureVariableTile(making.factory, catalog, making.name);
  }
}

/**
 * True when choosing `tileDef` opens a create dialog: the variable factories and
 * the literal factories, whichever package registered them, each of which
 * manufactures the tile the dialog names. Nothing is placed until that dialog is
 * submitted, and abandoning it places nothing at all.
 */
export function tileDefersToCreateDialog(tileDef: IBrainTileDef): boolean {
  if (tileDef.kind !== "factory") return false;
  return isVariableFactoryTileId(tileDef.tileId) || isLiteralFactoryTileId(tileDef.tileId);
}

function toCandidate(suggestion: TileSuggestion, label: string, viaConversion: boolean): TileCandidate {
  return {
    key: viaConversion ? `conv:${suggestion.tileDef.tileId}` : suggestion.tileDef.tileId,
    tileDef: suggestion.tileDef,
    label,
    group: tileCandidateGroup(suggestion.tileDef),
    viaConversion,
  };
}

/**
 * Flatten a {@link TileSuggestionResult} into candidates in oracle order:
 * exact matches first as returned, then conversion matches ordered by
 * conversion cost. `labelOf` supplies each tile's label.
 */
export function buildTileCandidates(
  result: TileSuggestionResult,
  labelOf: (tileDef: IBrainTileDef) => string
): TileCandidate[] {
  const candidates: TileCandidate[] = [];
  for (let i = 0; i < result.exact.size(); i++) {
    const suggestion = result.exact.get(i);
    candidates.push(toCandidate(suggestion, labelOf(suggestion.tileDef), false));
  }
  const conversions: TileSuggestion[] = [];
  for (let i = 0; i < result.withConversion.size(); i++) {
    conversions.push(result.withConversion.get(i));
  }
  conversions.sort((a, b) => a.conversionCost - b.conversionCost);
  for (const suggestion of conversions) {
    candidates.push(toCandidate(suggestion, labelOf(suggestion.tileDef), true));
  }
  return candidates;
}

/** The candidates of a single group, whether they fit directly or by conversion. */
export interface CandidateSection {
  /** Stable identity of the section, unique within one offering. */
  readonly key: string;
  readonly group: TileCandidateGroup;
  readonly candidates: readonly TileCandidate[];
}

/**
 * Partition candidates into one section per group, in group order.
 * Candidate order within a section is the input order. `pagesFirst` leads with
 * page tiles.
 */
export function groupTileCandidates(
  candidates: readonly TileCandidate[],
  pagesFirst: boolean = false
): CandidateSection[] {
  const order = pagesFirst ? pagesFirstGroupOrder : defaultGroupOrder;
  const sections: CandidateSection[] = [];
  for (const group of order) {
    const items = candidates.filter((c) => c.group === group);
    if (items.length === 0) continue;
    sections.push({ key: group, group, candidates: items });
  }
  return sections;
}

/**
 * Fuzzy character-bag match over search-folded text: every character of `needle`
 * exists in `haystack`, order-independent. Both sides arrive folded.
 */
function fuzzyTileMatch(needle: string, haystack: string): boolean {
  const pool = haystack.split("");
  for (let fi = 0; fi < needle.length; fi++) {
    const idx = pool.indexOf(needle[fi]);
    if (idx === -1) return false;
    pool.splice(idx, 1);
  }
  return true;
}

/**
 * How well one of a tile's matchable texts -- its label, or an alias it is also
 * reachable by -- matches the search text, best quality first:
 *
 * - "exact" -- the whole text is the search text
 * - "prefix" -- the text starts with the search text
 * - "word-prefix" -- the search text starts a later word of the text, so a
 *   multi-word form is reachable by any word it opens with
 * - "substring" -- the search text appears contiguously inside the text,
 *   starting inside a word
 * - "fuzzy" -- every character of the search text appears in the text, in any order
 */
export type TileMatchQuality = "exact" | "prefix" | "word-prefix" | "substring" | "fuzzy";

const tileMatchRank: Record<TileMatchQuality, number> = {
  exact: 0,
  prefix: 1,
  "word-prefix": 2,
  substring: 3,
  fuzzy: 4,
};

/** True when `needle` starts a word of `haystack` other than its first. */
function startsLaterWord(needle: string, haystack: string): boolean {
  let at = haystack.indexOf(needle);
  while (at > 0) {
    if (haystack[at - 1] === " ") return true;
    at = haystack.indexOf(needle, at + 1);
  }
  return false;
}

/**
 * The quality with which `text` matches `search`, or undefined when it does not
 * match at all. Both sides are compared trimmed and folded through `foldText`;
 * empty search text matches nothing, so callers handle it before classifying.
 */
function classifyTextMatch(
  search: string,
  text: string,
  foldText: (text: string) => string
): TileMatchQuality | undefined {
  const needle = foldText(search.trim());
  if (needle.length === 0) return undefined;
  const haystack = foldText(text.trim());
  if (haystack === needle) return "exact";
  if (haystack.startsWith(needle)) return "prefix";
  if (startsLaterWord(needle, haystack)) return "word-prefix";
  if (haystack.includes(needle)) return "substring";
  return fuzzyTileMatch(needle, haystack) ? "fuzzy" : undefined;
}

/**
 * The best quality with which `search` matches `label` or any of `aliases`, or
 * undefined when it matches none of them. An alias climbs the same ladder the
 * label does, so a partly typed alias reaches its tile exactly as a partly typed
 * label would. `foldText` normalizes the search text and every matchable text
 * alike, so a query typed without a candidate's diacritics still reaches it.
 */
export function classifyTileMatch(
  search: string,
  label: string,
  aliases: readonly string[],
  foldText: (text: string) => string
): TileMatchQuality | undefined {
  let best = classifyTextMatch(search, label, foldText);
  for (const alias of aliases) {
    const quality = classifyTextMatch(search, alias, foldText);
    if (quality === undefined) continue;
    if (best === undefined || tileMatchRank[quality] < tileMatchRank[best]) best = quality;
  }
  return best;
}

/**
 * The notation each core operator is also reachable by in a search,
 * keyed by tile id. A symbol is matching input only: it never reaches a tile or
 * a placed tile, both of which read the operator's own word.
 */
const operatorSymbolAliases: ReadonlyMap<string, readonly string[]> = new Map([
  [mkOperatorTileId(CoreOpId.Not), ["!"]],
  [mkOperatorTileId(CoreOpId.Add), ["+"]],
  [mkOperatorTileId(CoreOpId.Subtract), ["-"]],
  [mkOperatorTileId(CoreOpId.Multiply), ["*"]],
  [mkOperatorTileId(CoreOpId.Divide), ["/"]],
  [mkOperatorTileId(CoreOpId.GreaterThan), [">"]],
  [mkOperatorTileId(CoreOpId.GreaterThanOrEqualTo), [">="]],
  [mkOperatorTileId(CoreOpId.LessThan), ["<"]],
  [mkOperatorTileId(CoreOpId.LessThanOrEqualTo), ["<="]],
  [mkOperatorTileId(CoreOpId.EqualTo), ["=="]],
  [mkOperatorTileId(CoreOpId.NotEqualTo), ["!="]],
  [mkOperatorTileId(CoreOpId.Assign), ["="]],
]);

const noTileMatchAliases: readonly string[] = [];

/**
 * The alias texts `tileDef` is matched by in a search, alongside its
 * label: an operator's notation, then the tile's own non-empty
 * `metadata.label`. Aliases are matching input only and never become what a tile
 * shows.
 */
function tileMatchAliases(tileDef: IBrainTileDef): readonly string[] {
  const symbols = operatorSymbolAliases.get(tileDef.tileId);
  const label = tileDef.metadata?.label;
  if (label === undefined || label === "") return symbols ?? noTileMatchAliases;
  return symbols === undefined ? [label] : [...symbols, label];
}

/**
 * The quality with which `candidate` matches `search`, over its label and the
 * aliases its tile carries. An alias repeating the label already
 * matched on is dropped, so a tile labelled by its own `metadata.label` is
 * matched once.
 */
function classifyCandidateMatch(
  search: string,
  candidate: TileCandidate,
  foldText: (text: string) => string
): TileMatchQuality | undefined {
  const aliases = tileMatchAliases(candidate.tileDef).filter((alias) => alias !== candidate.label);
  return classifyTileMatch(search, candidate.label, aliases, foldText);
}

/** The candidates `search` matches, each with its quality, best first and otherwise in input order. */
function matchTileCandidates(
  candidates: readonly TileCandidate[],
  search: string,
  foldText: (text: string) => string
): { candidate: TileCandidate; quality: TileMatchQuality }[] {
  return candidates
    .flatMap((candidate) => {
      const quality = classifyCandidateMatch(search, candidate, foldText);
      return quality === undefined ? [] : [{ candidate, quality }];
    })
    .sort((a, b) => tileMatchRank[a.quality] - tileMatchRank[b.quality]);
}

/**
 * The candidates matching `search` on their label or on an alias their tile
 * carries, best {@link TileMatchQuality} first, with candidates of equal quality
 * left in input order. Blank text matches everything, in input order. `foldText`
 * normalizes the search text and every candidate text alike, so a word typed
 * without a candidate's diacritics still matches it.
 */
export function searchTileCandidates(
  candidates: readonly TileCandidate[],
  search: string,
  foldText: (text: string) => string
): TileCandidate[] {
  if (search.trim().length === 0) return [...candidates];
  return matchTileCandidates(candidates, search, foldText).map(({ candidate }) => candidate);
}

/** What {@link offerTypedTiles} reads besides the offering and the typed text. */
export interface TypedTileContext {
  /** The catalog of the brain being edited, whose variable names are taken. */
  readonly brainCatalog: ITileCatalog | undefined;
  foldText(text: string): string;
  labelOf(tileDef: IBrainTileDef): string;
  /** The word for the type `factory` makes variables of. */
  typeNameOf(factory: BrainTileFactoryDef): string;
  /** The label of a new variable of the type `typeName` names. */
  newVariableLabel(typeName: string): string;
}

/**
 * The tiles the dial shows for the text `search`, which is not blank: the
 * finished number, text or variable tiles it reads as, each only where
 * `candidates` holds the factory of its type, and the tiles it matches. Nothing
 * is made or registered here; {@link makeCandidateTile} does that for a chosen
 * one. The rules are set out in `docs/specs/dial-picker.md`, "Search".
 */
export function offerTypedTiles(
  candidates: readonly TileCandidate[],
  search: string,
  context: TypedTileContext
): TileCandidate[] {
  const matches = matchTileCandidates(candidates, search, context.foldText);
  const matched = matches.map(({ candidate }) => candidate);
  const typed = readTypedTileText(search);
  switch (typed?.kind) {
    case undefined:
      return matched;
    case "number": {
      const { value, displayFormat } = typed;
      // A set keeps a tile that is both typed and matched once, in its first place.
      return [...new Set([...literalOf(candidates, CoreTypeIds.Number, value, displayFormat, context), ...matched])];
    }
    case "text":
      return literalOf(candidates, CoreTypeIds.String, typed.value, undefined, context);
    case "quote":
      return literalFactoriesOf(candidates, CoreTypeIds.String);
    case "variable":
      if (typed.name === "") return [...candidates.filter(isVariable), ...variableFactories(candidates)];
      return [
        ...variablesStarting(candidates, [typed.name, search.trim()], context.foldText),
        ...newVariables(candidates, typed.name, context),
      ];
    case "word":
      if (matches.length > 0 && matches[0].quality !== "fuzzy") return matched;
      return [
        ...new Set([
          ...newVariables(candidates, typed.text, context),
          ...literalOf(candidates, CoreTypeIds.String, typed.text, undefined, context),
          ...matched,
        ]),
      ];
  }
}

function isVariable(candidate: TileCandidate): boolean {
  return candidate.tileDef.kind === "variable";
}

/** The offered literal factory of `dataType`, as a list of one, or of none where the position offers none. */
function literalFactoriesOf(candidates: readonly TileCandidate[], dataType: TypeId): TileCandidate[] {
  return candidates
    .filter(
      ({ tileDef }) =>
        isLiteralFactoryTileId(tileDef.tileId) && (tileDef as BrainTileFactoryDef).producedDataType === dataType
    )
    .slice(0, 1);
}

/**
 * The literal of `dataType` holding `value`, as a list of one: the offered tile
 * where there is one, else a preview. Empty where the position offers no factory
 * of that type.
 */
function literalOf(
  candidates: readonly TileCandidate[],
  dataType: TypeId,
  value: unknown,
  displayFormat: LiteralDisplayFormat | undefined,
  { labelOf }: TypedTileContext
): TileCandidate[] {
  return literalFactoriesOf(candidates, dataType).flatMap(({ tileDef, viaConversion }) => {
    const factory = tileDef as BrainTileFactoryDef;
    const preview = factory.manufacture(factory, { value, displayFormat });
    if (preview === undefined) return [];
    const offered = candidates.find((candidate) => candidate.tileDef.tileId === preview.tileId);
    if (offered !== undefined) return [offered];
    return [
      {
        key: `typed:${factory.tileId}`,
        tileDef: preview,
        label: labelOf(preview),
        group: tileCandidateGroup(preview),
        viaConversion,
        making: { kind: "literal", factory, value, displayFormat },
      },
    ];
  });
}

/** The types whose new variables come first, in order. */
const leadingVariableTypes: readonly TypeId[] = [CoreTypeIds.Number, CoreTypeIds.String, CoreTypeIds.Boolean];

/** The offered variable factories, one for each type: number, text, boolean, then the rest in input order. */
function variableFactories(candidates: readonly TileCandidate[]): TileCandidate[] {
  const byType = new Map<TypeId, TileCandidate>();
  for (const candidate of candidates) {
    if (!isVariableFactoryTileId(candidate.tileDef.tileId)) continue;
    const { producedDataType } = candidate.tileDef as BrainTileFactoryDef;
    if (!byType.has(producedDataType)) byType.set(producedDataType, candidate);
  }
  const leading = leadingVariableTypes.flatMap((type) => byType.get(type) ?? []);
  return [...new Set([...leading, ...byType.values()])];
}

/** The offered variables whose names start with one of `starts`: an exact one first, then one that differs in case or accents. */
function variablesStarting(
  candidates: readonly TileCandidate[],
  starts: readonly string[],
  foldText: (text: string) => string
): TileCandidate[] {
  const folded = starts.map(foldText);
  const nameOf = ({ tileDef }: TileCandidate) => (tileDef as BrainTileVariableDef).varName;
  const rank = (candidate: TileCandidate) =>
    starts.includes(nameOf(candidate)) ? 0 : folded.includes(foldText(nameOf(candidate))) ? 1 : 2;
  return candidates
    .filter(
      (candidate) => isVariable(candidate) && folded.some((start) => foldText(nameOf(candidate)).startsWith(start))
    )
    .sort((a, b) => rank(a) - rank(b));
}

/** A new variable called `name` for each offered variable factory, or none where the brain has a variable of that name. */
function newVariables(
  candidates: readonly TileCandidate[],
  name: string,
  { brainCatalog, typeNameOf, newVariableLabel }: TypedTileContext
): TileCandidate[] {
  if (brainCatalog !== undefined && findVariableNamed(brainCatalog, name) !== undefined) return [];
  return variableFactories(candidates).map(({ tileDef, viaConversion }) => {
    const factory = tileDef as BrainTileFactoryDef;
    const typeName = typeNameOf(factory);
    // The factory would draw a new document id, so the preview is built with a fixed one.
    const previewId = `preview:${factory.factoryId}`;
    const preview = new BrainTileVariableDef(mkVariableTileId(previewId), name, factory.producedDataType, previewId);
    return {
      key: `typed:${factory.tileId}`,
      tileDef: preview,
      label: newVariableLabel(typeName),
      group: tileCandidateGroup(preview),
      viaConversion,
      making: { kind: "variable", factory, name, typeName },
    };
  });
}

/**
 * True when the armed position takes a literal of `dataType` as it stands,
 * through a literal factory of any provenance it offers directly. A position
 * that reaches the type only through a conversion takes none.
 */
export function positionTakesLiteralOfType(candidates: readonly TileCandidate[], dataType: TypeId): boolean {
  return candidates.some((candidate) => {
    const tileDef = candidate.tileDef;
    if (candidate.viaConversion || tileDef.kind !== "factory" || !isLiteralFactoryTileId(tileDef.tileId)) return false;
    return (tileDef as BrainTileFactoryDef).producedDataType === dataType;
  });
}

/**
 * The layer a candidate's tile is defined at, nearest first:
 *
 * - `application` -- the host application's own platform tiles, plus the tiles
 *   compiled from the active project's TypeScript
 * - `library` -- tiles compiled from an installed library
 * - `core` -- the language's built-in tiles: pages, timeouts, operators,
 *   control flow, and the variable and literal machinery
 */
export type CandidateProvenanceBand = "application" | "library" | "core";

const candidateProvenanceBandOrder: Record<CandidateProvenanceBand, number> = {
  application: 0,
  library: 1,
  core: 2,
};

/** Every tile id a core host action would carry as a sensor, actuator or shaper tile. */
const coreHostActionTileIds: ReadonlySet<string> = new Set(
  Object.values(CoreHostActions).flatMap((action) => [
    mkSensorTileId(action.key),
    mkActuatorTileId(action.key),
    mkShaperTileId(action.key),
  ])
);

/** What {@link candidateProvenanceBand} resolves a tile's defining layer against. */
export interface CandidateProvenanceContext {
  /**
   * Namespace of the active project. Tiles compiled from the project's own
   * TypeScript carry it as their identity namespace. When omitted, no tile is
   * attributed to the project and every namespaced tile bands as `library`.
   */
  readonly projectNamespace?: string;
}

/**
 * The layer `tileDef` is defined at. A tile carrying an identity namespace is
 * compiled code, banded by whether that namespace is the active project's own.
 * A sensor, actuator or shaper without one is a core built-in when its tile id
 * is one of core's host actions, and an application platform tile otherwise.
 * Every other tile kind bands as `core`.
 */
export function candidateProvenanceBand(
  tileDef: IBrainTileDef,
  context: CandidateProvenanceContext
): CandidateProvenanceBand {
  const namespace = tileSourceNamespace(tileDef);
  if (namespace !== undefined) {
    return namespace === context.projectNamespace ? "application" : "library";
  }
  if (tileDef.kind === "sensor" || tileDef.kind === "actuator" || tileDef.kind === "shaper") {
    return coreHostActionTileIds.has(tileDef.tileId) ? "core" : "application";
  }
  return "core";
}

/**
 * Reorders and emphasizes the offering at an armed position. The picker's
 * default is {@link categoryPriorityCandidateRanker}. `provenance` supplies the
 * project identity a ranker needs to band candidates by defining layer; an
 * omitted context bands every namespaced tile as `library`.
 */
export type CandidateRanker = (
  candidates: readonly TileCandidate[],
  target: ArmedTileTarget | null,
  provenance?: CandidateProvenanceContext
) => readonly TileCandidate[];

/**
 * The priority tiers {@link categoryPriorityCandidateRanker} orders by, best first:
 *
 * - `leading` -- the group a leading position opens with: sensors on the WHEN
 *   side, actuators on the DO side
 * - `content` -- every other tile that places concrete content, infix
 *   operators included
 * - `factory` -- create-variable factory tiles, which place a tile only after
 *   the new variable is named
 * - `structural` -- bare structure: grouping parens and prefix or postfix
 *   operators, which read as nothing until an operand joins them
 */
type CandidateRankTier = "leading" | "content" | "factory" | "structural";

const candidateRankTierOrder: Record<CandidateRankTier, number> = {
  leading: 0,
  content: 1,
  factory: 2,
  structural: 3,
};

/** True when the tile places bare structure: a grouping paren, or a prefix or postfix operator. */
function isBareStructuralTile(tileDef: IBrainTileDef): boolean {
  if (tileDef.kind === "controlFlow") return true;
  if (tileDef.kind !== "operator") return false;
  const fixity = (tileDef as BrainTileOperatorDef).op.parse.fixity;
  return fixity === "prefix" || fixity === "postfix";
}

/** True when no tile precedes the armed position on its side. */
function isLeadingPosition(target: ArmedTileTarget): boolean {
  if (target.mode !== "append") return (target.tileIndex ?? 0) === 0;
  const tileSet = target.side === RuleSide.When ? target.ruleDef.when() : target.ruleDef.do();
  return tileSet.tiles().size() === 0;
}

/** The tile right before the armed position on its side, or undefined at the start of the side. */
function precedingTile(target: ArmedTileTarget): IBrainTileDef | undefined {
  const tiles = target.ruleDef.side(target.side).tiles();
  const index = target.mode === "append" ? tiles.size() : (target.tileIndex ?? 0);
  return index > 0 ? tiles.get(index - 1) : undefined;
}

/** The group that leads the offering at `target`, or undefined when the position is not a leading one. */
function leadingGroupFor(target: ArmedTileTarget | null): TileCandidateGroup | undefined {
  if (!target || !isLeadingPosition(target)) return undefined;
  return target.side === RuleSide.When ? "sensor" : "actuator";
}

/** The tier `candidate` ranks in, given the group that leads the offering. */
function candidateRankTier(candidate: TileCandidate, leadingGroup: TileCandidateGroup | undefined): CandidateRankTier {
  if (isBareStructuralTile(candidate.tileDef)) return "structural";
  if (candidate.tileDef.kind === "factory" && candidate.group === "variable") return "factory";
  return candidate.group === leadingGroup ? "leading" : "content";
}

/**
 * The picker's default {@link CandidateRanker}: a pure, deterministic ordering
 * by category priority, then by provenance. Sensors lead an empty WHEN side and
 * actuators lead an empty DO side; bare structural tokens and create-variable
 * factories fall behind every concrete content tile. Inside one tier, the
 * nearest defining layer leads: application tiles, then library tiles, then core
 * built-ins. Candidates of one tier and band keep the oracle's relative order.
 */
export const categoryPriorityCandidateRanker: CandidateRanker = (candidates, target, provenance) => {
  const leadingGroup = leadingGroupFor(target);
  const context = provenance ?? {};
  const ranked = candidates.map((candidate, index) => ({
    candidate,
    tier: candidateRankTierOrder[candidateRankTier(candidate, leadingGroup)],
    band: candidateProvenanceBandOrder[candidateProvenanceBand(candidate.tileDef, context)],
    index,
  }));
  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.band !== b.band) return a.band - b.band;
    return a.index - b.index;
  });
  return ranked.map((entry) => entry.candidate);
};

/** The struct types `catalogs` hold at least one accessor tile for: the types whose values are read through fields. */
export function typesReadThroughFields(catalogs: ReadonlyList<ITileCatalog>): ReadonlySet<TypeId> {
  const types = new Set<TypeId>();
  catalogs.forEach((catalog) => {
    catalog.getAll().forEach((tileDef) => {
      if (tileDef.kind === "accessor") types.add((tileDef as BrainTileAccessorDef).structTypeId);
    });
  });
  return types;
}

const logicalOpIds: ReadonlySet<string> = new Set([CoreOpId.And, CoreOpId.Or]);
const orderingOpIds: ReadonlySet<string> = new Set([
  CoreOpId.LessThan,
  CoreOpId.LessThanOrEqualTo,
  CoreOpId.GreaterThan,
  CoreOpId.GreaterThanOrEqualTo,
]);
const comparisonOpIds: ReadonlySet<string> = new Set([CoreOpId.EqualTo, CoreOpId.NotEqualTo, ...orderingOpIds]);

/** The id of the infix operator `tileDef` places, or undefined for any other tile. */
function infixOpId(tileDef: IBrainTileDef): string | undefined {
  if (tileDef.kind !== "operator") return undefined;
  const { id, parse } = (tileDef as BrainTileOperatorDef).op;
  return parse.fixity === "infix" ? id : undefined;
}

/** The type of the value a literal or variable tile places, or undefined for any other tile. */
function placedValueType(tileDef: IBrainTileDef): TypeId | undefined {
  if (tileDef.kind === "literal") return (tileDef as BrainTileLiteralDef).valueType;
  if (tileDef.kind === "variable") return (tileDef as BrainTileVariableDef).varType;
  return undefined;
}

/**
 * Reorders the infix operators among the places they hold: AND and OR, then
 * comparisons, then the rest. Comparisons lead AND and OR where an ordering
 * comparison fits directly. Operators that fit directly and those that fit by
 * conversion are ordered apart, each among its own places.
 */
function orderOperators(candidates: readonly TileCandidate[]): TileCandidate[] {
  const comparesDirectly = candidates.some((c) => !c.viaConversion && orderingOpIds.has(infixOpId(c.tileDef) ?? ""));
  const rank = (candidate: TileCandidate): number => {
    const opId = infixOpId(candidate.tileDef) ?? "";
    if (logicalOpIds.has(opId)) return comparesDirectly ? 1 : 0;
    if (comparisonOpIds.has(opId)) return comparesDirectly ? 0 : 1;
    return 2;
  };
  const ordered = [...candidates];
  for (const viaConversion of [false, true]) {
    const holdsPlace = (c: TileCandidate) => c.viaConversion === viaConversion && infixOpId(c.tileDef) !== undefined;
    const operators = candidates.filter(holdsPlace).sort((a, b) => rank(a) - rank(b));
    let next = 0;
    candidates.forEach((c, index) => {
      if (holdsPlace(c)) ordered[index] = operators[next++];
    });
  }
  return ordered;
}

/**
 * Where the position takes a boolean literal directly, moves the literals and
 * variables of a type in `fieldTypes` ahead of the other values and of every
 * tile that fits by conversion. The group leading the offering keeps its lead.
 */
function leadWithFieldValues(
  candidates: readonly TileCandidate[],
  leadingGroup: TileCandidateGroup | undefined,
  fieldTypes: ReadonlySet<TypeId>
): readonly TileCandidate[] {
  const takesBoolean = candidates.some(
    (c) =>
      !c.viaConversion &&
      c.tileDef.kind === "literal" &&
      (c.tileDef as BrainTileLiteralDef).valueType === CoreTypeIds.Boolean
  );
  if (!takesBoolean) return candidates;
  const hasFields = (c: TileCandidate): boolean => {
    const valueType = placedValueType(c.tileDef);
    return valueType !== undefined && fieldTypes.has(valueType);
  };
  const start = candidates.findIndex(
    (c) =>
      candidateRankTier(c, leadingGroup) !== "leading" && (c.viaConversion || placedValueType(c.tileDef) !== undefined)
  );
  const rest = candidates.slice(start);
  return [...candidates.slice(0, start), ...rest.filter(hasFields), ...rest.filter((c) => !hasFields(c))];
}

/** True when the tile places a value that fits directly, or makes a literal that does. Nothing is no value here. */
function placesDirectValue(candidate: TileCandidate): boolean {
  if (candidate.viaConversion || isVariableFactoryTileId(candidate.tileDef.tileId)) return false;
  if (candidate.group !== "literal" && candidate.group !== "variable") return false;
  return placedValueType(candidate.tileDef) !== CoreTypeIds.Nil;
}

/** Moves the values that fit directly ahead of the modifiers and parameters, and of what stands among them. */
function leadWithActionValues(candidates: readonly TileCandidate[]): readonly TileCandidate[] {
  const start = candidates.findIndex((c) => c.group === "parameter+modifier");
  if (start < 0) return candidates;
  const rest = candidates.slice(start);
  return [
    ...candidates.slice(0, start),
    ...rest.filter(placesDirectValue),
    ...rest.filter((c) => !placesDirectValue(c)),
  ];
}

/**
 * The order the suggestions are taken in, over the offering `ranked` for
 * `target`. A WHEN side puts comparisons ahead of arithmetic, and values read
 * through their fields ahead of other values where a boolean fits. Right after
 * an actuator, the values it takes come ahead of its modifiers and parameters.
 * Any other target keeps the order of `ranked`. `fieldTypes` comes from
 * {@link typesReadThroughFields}. The rules are set out in
 * `docs/devs/dial-picker.md`.
 */
export function orderBestNext(
  ranked: readonly TileCandidate[],
  target: ArmedTileTarget | null,
  fieldTypes: ReadonlySet<TypeId>
): readonly TileCandidate[] {
  if (!target) return ranked;
  if (precedingTile(target)?.kind === "actuator") return leadWithActionValues(ranked);
  if (target.side !== RuleSide.When) return ranked;
  return leadWithFieldValues(orderOperators(ranked), leadingGroupFor(target), fieldTypes);
}

/** A candidate as one tile of the offering. */
export interface CandidateEntry {
  readonly candidate: TileCandidate;
}

/** Wrap each candidate as the tile it renders as, preserving order. */
export function toCandidateEntries(candidates: readonly TileCandidate[]): CandidateEntry[] {
  return candidates.map((candidate) => ({ candidate }));
}

/**
 * How an offered tile reads to assistive technology: its kind and label, or for
 * a new variable that it is new, its name and its type; the library it comes
 * from where `libraries` names one; and whether it fits by converting the value.
 */
export function candidateAccessibleName(
  candidate: TileCandidate,
  libraries: readonly TileSourceLibrary[] | undefined
): string {
  const namespace = tileSourceNamespace(candidate.tileDef);
  const library = libraries?.find(({ coordinate }) => coordinate === namespace);
  const { making } = candidate;
  return [
    making?.kind === "variable"
      ? `new variable tile: ${making.name}, ${making.typeName}`
      : `${candidate.tileDef.kind} tile: ${candidate.label}`,
    ...(library ? [`from ${library.name}`] : []),
    ...(candidate.viaConversion ? ["fits by converting the value"] : []),
  ].join(", ");
}

/** One provenance cluster of a group: the tiles of a single defining layer. */
export interface CandidateSubcategory {
  /** Stable identity of the cluster within its group. */
  readonly key: string;
  /** The tiles of the cluster: those that fit directly, then those that fit by conversion. */
  readonly entries: readonly CandidateEntry[];
}

/** The entries that fit directly, in input order, followed by those that fit by conversion. */
function directEntriesFirst(entries: readonly CandidateEntry[]): CandidateEntry[] {
  return [
    ...entries.filter((entry) => !entry.candidate.viaConversion),
    ...entries.filter((entry) => entry.candidate.viaConversion),
  ];
}

/**
 * Arrange one group's tiles into provenance clusters, in display order: the
 * application's own tiles first, then one cluster per installed library ordered
 * by display name, then the core built-ins. A cluster holds its direct tiles in
 * the input order, followed by its via-conversion tiles. Only layers with a tile
 * produce a cluster. An entry whose namespace names no installed library files
 * under the core cluster.
 */
export function arrangeCandidateSubcategories(
  entries: readonly CandidateEntry[],
  provenance: CandidateProvenanceContext,
  libraries: readonly TileSourceLibrary[] | undefined
): CandidateSubcategory[] {
  const byLibrary = groupTilesByLibrary(entries, (entry) => entry.candidate.tileDef, libraries);
  const isApplicationTile = ({ candidate }: CandidateEntry) =>
    candidateProvenanceBand(candidate.tileDef, provenance) === "application";
  return [
    { key: "application", entries: byLibrary.unattributed.filter(isApplicationTile) },
    ...byLibrary.clusters.map(({ library, items }) => ({ key: `library:${library.coordinate}`, entries: items })),
    { key: "core", entries: byLibrary.unattributed.filter((entry) => !isApplicationTile(entry)) },
  ]
    .filter((cluster) => cluster.entries.length > 0)
    .map(({ key, entries: held }) => ({ key, entries: directEntriesFirst(held) }));
}
