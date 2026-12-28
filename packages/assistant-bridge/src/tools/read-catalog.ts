import type { ReadonlyBitSet } from "@wendoo/core";
import type { Value } from "@wendoo/core/app";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { isActionTileDef, isHeadOnlyTileDef, TilePlacement } from "@wendoo/core/brain";
import { type BrainTileParameterDef, type BrainTileShaperDef, tileLabel } from "@wendoo/core/brain/tiles";
import type { Localizer } from "@wendoo/core/localization";
import {
  type BrainActionCallArgSpec,
  type BrainActionCallSpec,
  isDeclaredArgSlot,
  nativeTypeToString,
  type ShaperDomain,
} from "@wendoo/core/runtime";
import { CATALOG_TEXT_LIMITS, sanitizeArgsText, sanitizeCatalogTile } from "../catalog/sanitize.js";
import { CatalogScope } from "../catalog/scope.js";
import { createValueLabeler, renderValue } from "../kit/value-text.js";
import type { TargetFacts } from "../target/target-facts.js";
import { admitsLongFormDocs } from "./featuring.js";
import { assistantSectionFromMarkdown, descriptionFromMarkdown } from "./tile-descriptions.js";
import type { ToolInput } from "./tool-schemas.js";
import { type AuthoringWorkspace, createAuthoringWorkspace, tileCatalogsOf, tilesByScope } from "./workspace.js";

/** One tile as `read_catalog` describes it. */
export interface CatalogTile {
  readonly tileId: string;
  /** The tile's label (`tileLabel`) in the environment's locale. */
  readonly label: string;
  /** Tile kind, for example "sensor", "actuator", "shaper", "modifier". */
  readonly kind: string;
  /** The author's description of what the tile senses or does; absent when undocumented. */
  readonly description?: string;
  /**
   * The tile's model-facing teaching prose, taken from the assistant section of
   * its documentation. Absent for a tile documenting none, and for one whose
   * long-form documentation this session withholds.
   */
  readonly assistant?: string;
  /**
   * For a shaper, what it reads: `bit`, the firing signal's truth, or `value`,
   * a value of `inputType`, or of a type of one of the kinds `inputKinds` names.
   */
  readonly reads?: ShaperDomain;
  /** Value type a shaper reading a value of one type reads; absent on every other tile. */
  readonly inputType?: string;
  /**
   * Kinds of type a shaper reading values of several types reads, each a lower-case
   * kind name such as `number` or `enum`; absent on every other tile.
   */
  readonly inputKinds?: readonly string[];
  /** For a shaper, what it produces: `bit`, a Boolean signal, or `value`, a value of `outputType`. */
  readonly produces?: ShaperDomain;
  /** Value type the tile produces; absent for tiles that produce none. */
  readonly outputType?: string;
  /** Compact rendering of the tile's argument grammar; absent for tiles that take no arguments. */
  readonly args?: string;
  /** The rule sides the tile may be placed on: `when`, `do`, or both. */
  readonly placement: readonly string[];
  /**
   * `true` for a head-only sensor: it stands only at the head of a WHEN side, as
   * the side's first tile or after nothing but prefix operators and opening
   * parentheses. Any other sensor stands wherever a value of its output type is
   * legal, on either side.
   */
  readonly headOnly?: boolean;
  /**
   * `true` for a shaper that may stand again in a run of shapers already
   * holding it; absent on every other tile.
   */
  readonly canRepeat?: boolean;
  /**
   * Capability bits the tile needs a tile to provide before it in its rule (on
   * its own side once that tile's call ends, or on the WHEN side for a DO-side
   * tile), or anywhere in a rule around it.
   */
  readonly requires: readonly string[];
  /** Capability bits the tile provides to the tiles that see it, as `requires` says. */
  readonly provides: readonly string[];
  /** Output identity keys the tile provides; an output tile reads its key where it sees this tile, as `requires` says. */
  readonly outputs: readonly string[];
  /** Type of WHEN result the tile consumes; absent for tiles that consume none. */
  readonly consumesWhenResult?: string;
  /** `true` for a tile the editor hides from its pickers. */
  readonly hidden?: boolean;
  /** `true` for a tile kept only for documents that already use it. */
  readonly deprecated?: boolean;
}

/** One scope's tiles, as `read_catalog` groups them. */
export interface CatalogGroup {
  /** Which of the workspace's catalogs these tiles came from. */
  readonly scope: CatalogScope;
  /** The scope's tiles matching the request, sorted by tile id. */
  readonly tiles: readonly CatalogTile[];
}

/** The catalog as `read_catalog` returns it. */
export interface CatalogView {
  /** Tiles matching the request, grouped by scope; a scope matching none is left out. */
  readonly groups: readonly CatalogGroup[];
  /** Tiles the workspace lists across every scope, before `filter` narrowed them. */
  readonly total: number;
}

/** Every tile of `view`, group by group, each group's tiles sorted by tile id. */
export function catalogTiles(view: CatalogView): readonly CatalogTile[] {
  return view.groups.flatMap((group) => group.tiles);
}

/** The tiles `view` lists under `scope`; empty when it lists none. */
export function catalogTilesInScope(view: CatalogView, scope: CatalogScope): readonly CatalogTile[] {
  return view.groups.find((group) => group.scope === scope)?.tiles ?? [];
}

/** Capability bit indices set in `bits`, rendered as `cap:<index>`. */
function capabilityNames(bits: ReadonlyBitSet): string[] {
  // An empty set reports its most significant bit as infinity.
  if (bits.isEmpty()) return [];
  const names: string[] = [];
  const highest = bits.msb();
  for (let bit = 0; bit <= highest; bit++) {
    if (bits.get(bit) !== 0) names.push(`cap:${bit}`);
  }
  return names;
}

/** The rule sides `validateTilePlacement` admits `tile` on, as names. */
function placementNames(tile: IBrainTileDef): string[] {
  const placement = tile.placement ?? 0;
  const names: string[] = [];
  if ((placement & TilePlacement.WhenSide) !== 0) names.push("when");
  if ((placement & TilePlacement.DoSide) !== 0) names.push("do");
  return names;
}

/**
 * How the argument grammar renders the values a slot declares: `value` renders
 * a declared default, `number` renders a numeric bound.
 */
interface ValueRendering {
  readonly value: (value: Value) => string;
  readonly number: (value: number) => string;
}

/**
 * Render what an argument slot declares of the value it carries, as the unit it
 * is measured in, what an empty slot means, and the bounds it is held to:
 * `(Hz)=880[0..9999 clamp]`. Empty for a slot declaring none of them. The unit
 * and the rendered default are the author's text, each cut to its
 * {@link CATALOG_TEXT_LIMITS} entry by {@link sanitizeArgsText}.
 *
 * @param values How a declared default and a numeric bound each render.
 */
function renderArgDeclarations(spec: BrainActionCallArgSpec, values: ValueRendering): string {
  const unit = spec.unit === undefined ? "" : `(${sanitizeArgsText(spec.unit, CATALOG_TEXT_LIMITS.argUnit)})`;
  let empty = "";
  if (spec.derived === true) empty = "=derived";
  else if (spec.default !== undefined) {
    empty = `=${sanitizeArgsText(values.value(spec.default), CATALOG_TEXT_LIMITS.argDefault)}`;
  }
  const bound = (value: number | undefined) => (value === undefined ? "" : values.number(value));
  const range =
    spec.range === undefined ? "" : `[${bound(spec.range.min)}..${bound(spec.range.max)} ${spec.range.onExceed}]`;
  return `${unit}${empty}${range}`;
}

/**
 * What the model places to fill an argument: the tile id of a named argument,
 * or for an anonymous one, which takes no tile of its own, `<name>:<typeId>`,
 * the type of the value expression that fills it under the name the slot
 * declares, `value` when it declares none.
 *
 * @param slotType The value type an anonymous slot keyed by a parameter tile id takes.
 */
function argPlacement(spec: BrainActionCallArgSpec, slotType: (tileId: string) => string | undefined): string {
  if (!spec.anonymous) return spec.tileId;
  const slotName = sanitizeArgsText(spec.name ?? "value", CATALOG_TEXT_LIMITS.argName);
  return `${slotName}:${slotType(spec.tileId) ?? "unknown"}`;
}

/** Visit `spec` and every spec nested in it, parents before their children. */
function forEachSpec(spec: BrainActionCallSpec, visit: (item: BrainActionCallSpec) => void): void {
  visit(spec);
  switch (spec.type) {
    case "arg":
      return;
    case "seq":
    case "bag":
      for (const item of spec.items) forEachSpec(item, visit);
      return;
    case "choice":
      for (const option of spec.options) forEachSpec(option, visit);
      return;
    case "optional":
    case "repeat":
      forEachSpec(spec.item, visit);
      return;
    case "conditional":
      forEachSpec(spec.then, visit);
      if (spec.else) forEachSpec(spec.else, visit);
      return;
  }
}

/** Every spec of `spec` that carries a name, keyed by that name. */
function namedSpecs(spec: BrainActionCallSpec): Map<string, BrainActionCallSpec> {
  const named = new Map<string, BrainActionCallSpec>();
  forEachSpec(spec, (item) => {
    if (item.name !== undefined) named.set(item.name, item);
  });
  return named;
}

/**
 * Render one call-spec node as a compact grammar string. An argument reads as
 * {@link argPlacement} gives it, suffixed with `!` when required, and carries
 * what the slot declares of its value; see {@link renderArgDeclarations}. A
 * conditional reads `if-matched(<condition>, ...)`, its condition the placement
 * of the argument its name resolves to in `named`, the grammar of any other
 * spec it resolves to (whose own conditions read as their names), and the name
 * itself when it resolves to none.
 *
 * @param named The specs of the whole call spec that carry a name, keyed by it.
 * @param slotType The value type an anonymous slot keyed by a parameter tile id takes.
 */
function renderCallSpec(
  spec: BrainActionCallSpec,
  named: ReadonlyMap<string, BrainActionCallSpec>,
  slotType: (tileId: string) => string | undefined,
  values: ValueRendering
): string {
  const render = (item: BrainActionCallSpec) => renderCallSpec(item, named, slotType, values);
  switch (spec.type) {
    case "arg":
      return `${argPlacement(spec, slotType)}${spec.required ? "!" : ""}${renderArgDeclarations(spec, values)}`;
    case "seq":
      return `seq(${spec.items.map(render).join(", ")})`;
    case "bag":
      return `any-order(${spec.items.map(render).join(", ")})`;
    case "choice":
      return `one-of(${spec.options.map(render).join(" | ")})`;
    case "optional":
      return `optional(${render(spec.item)})`;
    case "repeat":
      return `repeat(${render(spec.item)}, ${spec.min ?? 0}..${spec.max ?? "many"})`;
    case "conditional": {
      const target = named.get(spec.condition);
      let condition = spec.condition;
      if (target?.type === "arg") condition = argPlacement(target, slotType);
      else if (target !== undefined) condition = renderCallSpec(target, new Map(), slotType, values);
      return `if-matched(${condition}, ${render(spec.then)}${spec.else ? `, ${render(spec.else)}` : ""})`;
    }
  }
}

/** Walk every arg node of `spec`, whether or not it is anonymous. */
function forEachArgSpec(spec: BrainActionCallSpec, visit: (arg: BrainActionCallArgSpec) => void): void {
  forEachSpec(spec, (item) => {
    if (item.type === "arg") visit(item);
  });
}

/**
 * Tile ids some action's argument grammar names as a tile to place. An
 * anonymous argument names its parameter tile only to key the slot's value
 * type; that tile id is not a member.
 */
function placeableArgTileIds(tiles: readonly IBrainTileDef[]): Set<string> {
  const placeable = new Set<string>();
  for (const tile of tiles) {
    if (!isActionTileDef(tile)) continue;
    forEachArgSpec(tile.action.callDef.callSpec, (arg) => {
      if (arg.anonymous !== true) placeable.add(arg.tileId);
    });
  }
  return placeable;
}

/** Output identity keys `tile` provides. */
function outputKeys(tile: IBrainTileDef): string[] {
  const provided = tile.providedOutputs();
  const keys: string[] = [];
  for (let i = 0; i < provided.size(); i++) keys.push(provided.get(i)!);
  return keys;
}

/**
 * Where one `read_catalog` call reads the author text of each tile it
 * describes, and which tiles it may show long-form documentation of.
 */
interface TileTextSource {
  /** Author descriptions keyed by tile id, for tiles the environment's modules registered. */
  readonly descriptions: ReadonlyMap<string, string>;
  /** Author assistant sections keyed by tile id, for tiles the environment's modules registered. */
  readonly assistantSections: ReadonlyMap<string, string>;
  /** Whether `tile` may show the model its long-form documentation. */
  readonly admitsLongForm: (tile: IBrainTileDef) => boolean;
}

/**
 * The text `extract` reads out of `tile`'s documentation. A tile a compiled
 * bundle registered takes it from the documentation it ships and never reads
 * `baked`, whatever its tile id; a tile the environment's modules registered
 * takes the text `baked` holds for its tile id, and its own documentation when
 * that map holds none. `undefined` when neither carries one.
 */
function tileDocText(
  tile: IBrainTileDef,
  baked: ReadonlyMap<string, string>,
  extract: (markdown: string) => string | undefined
): string | undefined {
  const markdown = tile.metadata?.docsMarkdown;
  const documented = markdown === undefined ? undefined : extract(markdown);
  if (tile.provenance !== undefined) return documented;
  return baked.get(tile.tileId) ?? documented;
}

/**
 * Describe one tile for the model, naming it by its `tileLabel` in
 * `localizer`'s locale and reading its argument grammar through `slotType`.
 * The fields the tile's author writes are capped by {@link sanitizeCatalogTile}.
 */
function describeTile(
  tile: IBrainTileDef,
  text: TileTextSource,
  localizer: Localizer,
  slotType: (tileId: string) => string | undefined,
  values: ValueRendering
): CatalogTile {
  const description = tileDocText(tile, text.descriptions, descriptionFromMarkdown);
  const assistant = text.admitsLongForm(tile)
    ? tileDocText(tile, text.assistantSections, assistantSectionFromMarkdown)
    : undefined;
  const action = isActionTileDef(tile) ? tile.action : undefined;
  const args =
    action && action.callDef.argSlots.findIndex(isDeclaredArgSlot) !== -1
      ? renderCallSpec(action.callDef.callSpec, namedSpecs(action.callDef.callSpec), slotType, values)
      : undefined;
  const shaper = action?.shaper;
  const consumesWhenResult = tile.consumesWhenResult();
  return sanitizeCatalogTile({
    tileId: tile.tileId,
    label: tileLabel(tile, localizer),
    kind: tile.kind,
    ...(description ? { description } : {}),
    ...(assistant ? { assistant } : {}),
    ...(shaper ? { reads: shaper.reads } : {}),
    ...(shaper?.reads === "value" && shaper.inputType !== undefined ? { inputType: shaper.inputType } : {}),
    ...(shaper?.reads === "value" && shaper.inputKinds !== undefined
      ? { inputKinds: shaper.inputKinds.toArray().map((kind) => nativeTypeToString(kind)) }
      : {}),
    ...(shaper ? { produces: shaper.produces } : {}),
    ...(action?.outputType ? { outputType: action.outputType } : {}),
    ...(args ? { args } : {}),
    placement: placementNames(tile),
    ...(isHeadOnlyTileDef(tile) ? { headOnly: true } : {}),
    ...(tile.kind === "shaper" && (tile as BrainTileShaperDef).canRepeat ? { canRepeat: true } : {}),
    requires: capabilityNames(tile.requirements()),
    provides: capabilityNames(tile.capabilities()),
    outputs: outputKeys(tile),
    ...(consumesWhenResult ? { consumesWhenResult } : {}),
    ...(tile.hidden ? { hidden: true } : {}),
    ...(tile.deprecated ? { deprecated: true } : {}),
  });
}

/** True when any of the tile's searchable text contains `needle`. */
function matches(tile: CatalogTile, needle: string): boolean {
  return (
    tile.tileId.toLowerCase().includes(needle) ||
    tile.label.toLowerCase().includes(needle) ||
    tile.kind.toLowerCase().includes(needle) ||
    (tile.description?.toLowerCase().includes(needle) ?? false) ||
    (tile.assistant?.toLowerCase().includes(needle) ?? false)
  );
}

/**
 * List every tile a document may hold, grouped by the scope of the catalog it
 * came from, each with the author's description and the metadata the model
 * plans from. Argument tiles that no action names as a tile to place are left
 * out. `input.filter` narrows the tiles within every group and leaves `total`
 * counting all of them.
 */
export function readCatalog(workspace: AuthoringWorkspace, input: ToolInput<"read_catalog">): CatalogView {
  const localizer = workspace.environment.appServices.localizer;
  const scoped = tilesByScope(workspace.catalogs);
  const catalogTiles = scoped.flatMap((group) => group.tiles);
  const byId = new Map(catalogTiles.map((tile) => [tile.tileId, tile]));
  const namedAsTile = placeableArgTileIds(catalogTiles);
  const slotType = (tileId: string) => {
    const tile = byId.get(tileId);
    return tile && tile.kind === "parameter" ? (tile as BrainTileParameterDef).dataType : undefined;
  };
  const numberText = (value: number) => workspace.environment.appServices.numerics.formatNumber(value);
  const labelOf = createValueLabeler(() => tileCatalogsOf(workspace.catalogs).toArray(), numberText, localizer);
  const values: ValueRendering = {
    value: (value: Value) => renderValue(value, numberText, labelOf),
    number: numberText,
  };
  const listed = (tile: IBrainTileDef) =>
    (tile.kind !== "parameter" && tile.kind !== "modifier") || namedAsTile.has(tile.tileId);
  const needle = input.filter?.trim().toLowerCase();
  const roots = workspace.environment.appliedActionBundle()?.roots ?? [];
  const text: TileTextSource = {
    descriptions: workspace.descriptions,
    assistantSections: workspace.assistantSections,
    admitsLongForm: (tile) => admitsLongFormDocs(tile.provenance, roots, workspace.featuring),
  };

  const groups: CatalogGroup[] = [];
  let total = 0;
  for (const group of scoped) {
    const described = group.tiles.filter(listed).map((tile) => describeTile(tile, text, localizer, slotType, values));
    total += described.length;
    const tiles = needle ? described.filter((tile) => matches(tile, needle)) : described;
    if (tiles.length > 0) groups.push({ scope: group.scope, tiles });
  }
  return { groups, total };
}

/** Name of the empty document {@link environmentTiles} reads the catalog over. */
const catalogBrainName = "catalog";

/**
 * The tiles a fresh authoring environment for `target` lists, core's and the
 * target's own, sorted by tile id. No tile minted into a document is among them.
 */
export function environmentTiles(target: Pick<TargetFacts, "modules" | "tileDocs">): readonly CatalogTile[] {
  const workspace = createAuthoringWorkspace(target, catalogBrainName);
  return catalogTilesInScope(readCatalog(workspace, {}), CatalogScope.Environment);
}
