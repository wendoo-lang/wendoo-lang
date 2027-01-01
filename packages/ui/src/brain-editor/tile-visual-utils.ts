import { type BrainTileKind, type IBrainTileDef, mkOperatorTileId, RuleSide } from "@wendoo/core/brain";
import {
  type BrainTileAccessorDef,
  type BrainTileFactoryDef,
  type BrainTileLiteralDef,
  type BrainTileOutputDef,
  type BrainTileParameterDef,
  type BrainTileVariableDef,
  getCatalogFallbackLabel,
  tileDefaultLabel,
} from "@wendoo/core/brain/tiles";
import { CoreOpId } from "@wendoo/core/runtime";
import { staticAssetUrl } from "../asset-url";
import { adjustColor, saturateColor } from "../lib/color";
import type { BrainEditorConfig } from "./BrainEditorContext";
import type { TileVisual } from "./types";

/** The hue a tile is read in when its visual names no color for the side it sits on. */
export const kDefaultTileHue = "#475569";

/** The fill, as a hex color, of a tile on `side` whose visual is `visual`. */
export function tileBaseColor(visual: TileVisual | undefined, side: RuleSide): string {
  const { when: whenColor, do: doColor } = visual?.colorDef ?? {};
  return (side === RuleSide.When ? whenColor : side === RuleSide.Do ? doColor : undefined) || kDefaultTileHue;
}

/** The edge color a tile's own fill yields: `baseColor` saturated and darkened. */
export function tileEdgeColor(baseColor: string): string {
  return adjustColor(saturateColor(baseColor, 0.5), -0.4);
}

/**
 * The border color a tile takes, as a CSS value: `--color-brain-tile-border`
 * where an app gives every tile one border color, and the tile's own
 * {@link tileEdgeColor} where it does not.
 */
export function tileBorderColor(baseColor: string): string {
  return `var(--color-brain-tile-border, ${tileEdgeColor(baseColor)})`;
}

/**
 * How a tile renders, derived from its kind:
 *
 * - "value" -- shows its value in a boxed value field, or its own icon where its
 *   visual says so (`TileVisual.drawsArt`) (literal, variable, output)
 * - "accessor" -- an icon whose corner carries its result data type's icon (accessor)
 * - "action" -- an icon that may carry the async-completion badge (sensor, actuator, shaper)
 * - "parameter" -- an icon (parameter)
 * - "factory" -- an icon drawn at reduced scale (factory)
 * - "generic" -- a plain icon (all other kinds)
 */
export type TileVisualCategory = "value" | "accessor" | "action" | "parameter" | "factory" | "generic";

/** Maps every {@link BrainTileKind} to the {@link TileVisualCategory} it renders as. */
export const tileVisualCategoryByKind: Record<BrainTileKind, TileVisualCategory> = {
  undefined: "generic",
  sensor: "action",
  actuator: "action",
  shaper: "action",
  parameter: "parameter",
  operator: "generic",
  variable: "value",
  literal: "value",
  factory: "factory",
  controlFlow: "generic",
  modifier: "generic",
  accessor: "accessor",
  page: "generic",
  output: "value",
  missing: "generic",
};

/** The {@link TileVisualCategory} of a tile, keyed by its kind. */
export function tileVisualCategory(tileDef: IBrainTileDef): TileVisualCategory {
  return tileVisualCategoryByKind[tileDef.kind];
}

/**
 * What `tileDef`, whose visual is `visual`, draws above its label: the framed
 * value it stands for, that value tile's own icon as art, or, for a tile
 * standing for no value, its icon.
 */
export function tileFaceKind(tileDef: IBrainTileDef, visual: TileVisual | undefined): "value" | "value-art" | "icon" {
  if (tileVisualCategory(tileDef) !== "value") return "icon";
  return visual?.drawsArt === true ? "value-art" : "value";
}

/** The type whose icon stands in for `tileDef`'s own: a parameter's, an accessor's field's, the one a factory makes. */
function iconTypeId(tileDef: IBrainTileDef): string | undefined {
  switch (tileDef.kind) {
    case "parameter":
      return (tileDef as BrainTileParameterDef).dataType;
    case "accessor":
      return (tileDef as BrainTileAccessorDef).fieldTypeId;
    case "factory":
      return (tileDef as BrainTileFactoryDef).producedDataType;
    default:
      return undefined;
  }
}

/**
 * The icon resolved for `tileDef`, whose visual is `visual`: the one its visual
 * names, else, for a parameter, an accessor or a factory, the one
 * `dataTypeIcons` maps its type to. Undefined where there is neither.
 */
export function resolvedTileIconUrl(
  dataTypeIcons: ReadonlyMap<string, string> | undefined,
  tileDef: IBrainTileDef,
  visual: TileVisual | undefined
): string | undefined {
  const typeId = iconTypeId(tileDef);
  return visual?.iconUrl || (typeId === undefined ? undefined : dataTypeIcons?.get(typeId));
}

/** The icon a tile drawn whole shows: its {@link resolvedTileIconUrl}, else the question mark. */
export function tileIconUrl(
  dataTypeIcons: ReadonlyMap<string, string> | undefined,
  tileDef: IBrainTileDef,
  visual: TileVisual | undefined
): string {
  return resolvedTileIconUrl(dataTypeIcons, tileDef, visual) || staticAssetUrl("assets/brain/icons/question_mark.svg");
}

/** The type of the value a value tile stands for: a literal's value type, a variable's type, an output's type. */
function valueTileTypeId(tileDef: IBrainTileDef): string | undefined {
  switch (tileDef.kind) {
    case "literal":
      return (tileDef as BrainTileLiteralDef).valueType;
    case "variable":
      return (tileDef as BrainTileVariableDef).varType;
    case "output":
      return (tileDef as BrainTileOutputDef).outputType;
    default:
      return undefined;
  }
}

/**
 * The icon `tileDef` draws in its top-left corner, or undefined for none.
 * `iconUrl` is the tile's {@link tileIconUrl}, and `showsValue` whether the tile
 * is drawn with a framed value in place of that icon. A framed value's corner is
 * the icon of the value's type, else `iconUrl`. A tile drawn as its icon has a
 * corner only where it stands for a value or is an accessor, and its type's icon
 * is not the one it is drawn as.
 */
export function tileCornerIconUrl(
  dataTypeIcons: ReadonlyMap<string, string> | undefined,
  tileDef: IBrainTileDef,
  iconUrl: string,
  showsValue: boolean
): string | undefined {
  const typeId =
    tileDef.kind === "accessor" && !showsValue
      ? (tileDef as BrainTileAccessorDef).fieldTypeId
      : valueTileTypeId(tileDef);
  const typeIconUrl = typeId === undefined ? undefined : dataTypeIcons?.get(typeId);
  if (showsValue) return typeIconUrl ?? iconUrl;
  return typeIconUrl === iconUrl ? undefined : typeIconUrl;
}

/**
 * Resolve the visual (label, icon, colors) for a tile by merging the tile's
 * intrinsic metadata with `appResolver`'s reading of it, the app's reading
 * winning field by field. A label equal to the tile's catalog fallback counts
 * as none, and with none from either source the label is core's
 * `tileDefaultLabel` (the tile's own content, else its vocabulary term). Pass
 * `undefined` for `appResolver` where the host supplies none, which resolves the
 * tile from its own metadata alone.
 */
export function resolveTileVisualFrom(
  appResolver: ((tileDef: IBrainTileDef) => TileVisual | undefined) | undefined,
  tileDef: IBrainTileDef
): TileVisual {
  const intrinsicVisual = tileDef.metadata as TileVisual | undefined;
  const appVisual = appResolver?.(tileDef);
  const appLabel = appVisual?.label;
  const appResolvedLabel = appLabel && appLabel !== getCatalogFallbackLabel(tileDef) ? appLabel : undefined;
  const intrinsicLabel = intrinsicVisual?.label;
  const intrinsicResolvedLabel =
    intrinsicLabel && intrinsicLabel !== getCatalogFallbackLabel(tileDef) ? intrinsicLabel : undefined;

  return {
    ...(intrinsicVisual ?? {}),
    ...(appVisual ?? {}),
    label: appResolvedLabel ?? intrinsicResolvedLabel ?? tileDefaultLabel(tileDef),
  };
}

/**
 * Resolve the visual (label, icon, colors) for a tile by merging its intrinsic
 * metadata with `config`'s own reading of it, the config's reading winning field
 * by field, and falling back to a kind-specific default label.
 */
export function resolveTileVisual(config: BrainEditorConfig, tileDef: IBrainTileDef): TileVisual {
  return resolveTileVisualFrom(config.resolveTileVisual, tileDef);
}

/**
 * The color that stands for `side` as a whole, as a hex color: the fill of the
 * core AND tile there, whatever tiles the side holds.
 */
export function sideColor(config: BrainEditorConfig, side: RuleSide): string {
  const tileDef = config.brainServices?.edit.tiles.get(mkOperatorTileId(CoreOpId.And));
  return tileBaseColor(tileDef && resolveTileVisual(config, tileDef), side);
}

/** How a tile reads to assistive technology: the kind of tile it is, and the label it shows. */
export function tileAccessibleName(config: BrainEditorConfig, tileDef: IBrainTileDef): string {
  return `${tileDef.kind} tile: ${resolveTileVisual(config, tileDef).label}`;
}
