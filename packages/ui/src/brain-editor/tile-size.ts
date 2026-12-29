import type { IBrainTileDef } from "@wendoo/core/brain";
import type { CSSProperties } from "react";

/**
 * What a tile standing in a rule is laid out at: `scale` is how much larger than
 * the standard size it is, and the classes are the lengths that follow it.
 */
export interface TileSize {
  readonly scale: number;
  /** The corner radius. */
  readonly corner: string;
  /** The tile's height, edge and top padding. */
  readonly frame: string;
  /** The tile's width and remaining padding, on a tile showing an icon. */
  readonly iconWidth: string;
  /** The height of the icon. */
  readonly icon: string;
  /** The label's type size. */
  readonly label: string;
}

/** The size of every tile but a sensor or an actuator. */
export const kStandardTileSize: TileSize = {
  scale: 1,
  corner: "rounded-lg",
  frame: "border-2 h-24 max-h-24 min-h-24 pt-2",
  iconWidth: "w-24 min-w-24 max-w-48 px-1 pb-1.5",
  icon: "h-16",
  label: "text-sm",
};

/**
 * The size of a sensor or an actuator: every length of {@link kStandardTileSize}
 * times `scale`. {@link kTileRowHeight} and {@link kTileRowMinHeight} hold the
 * same height.
 */
export const kActionTileSize: TileSize = {
  scale: 1.125,
  corner: "rounded-[calc(var(--radius-lg)*1.125)]",
  frame: "border-[2.25px] h-27 max-h-27 min-h-27 pt-2.25",
  iconWidth: "w-27 min-w-27 max-w-54 px-[4.5px] pb-[6.75px]",
  icon: "h-18",
  label: "text-[0.984375rem] leading-[1.40625rem]",
};

/** The height of a row of tiles: that of its largest tile, whichever tiles it holds. */
export const kTileRowHeight = "h-27";

/** {@link kTileRowHeight} as a minimum. */
export const kTileRowMinHeight = "min-h-27";

/** The width and remaining padding of a tile showing a framed value, which is always of the standard size. */
export const kValueTileWidth = "w-auto min-w-24 max-w-72 px-3 pb-2.5";

/** The size `tileDef` is drawn at where it stands in a rule: a sensor or an actuator is the larger one. */
export function placedTileSize(tileDef: IBrainTileDef): TileSize {
  return tileDef.kind === "sensor" || tileDef.kind === "actuator" ? kActionTileSize : kStandardTileSize;
}

/** How wide a tile stands for its label. */
export interface TileLabelFit {
  /** The width the label needs, in CSS pixels, up to the tile's widest; undefined where the least width holds it. */
  readonly width: number | undefined;
  /** Whether the label is wider than the widest tile holds. */
  readonly overflows: boolean;
}

/**
 * How a tile of `size` fits a label measuring `labelWidth` CSS pixels at the
 * standard size. `showsValue` is whether the tile shows a framed value, which
 * may stand wider than one showing an icon.
 */
export function fitTileLabel(size: TileSize, labelWidth: number, showsValue: boolean): TileLabelFit {
  const needed = (labelWidth + (showsValue ? 24 : 16)) * size.scale;
  const widest = (showsValue ? 288 : 192) * size.scale;
  return {
    width: needed > 96 * size.scale ? Math.min(needed, widest) : undefined,
    overflows: needed > widest,
  };
}

/** The scale of `size` as the `--tile-scale` custom property the print styles in `ui.css` multiply lengths by. */
export function tileScaleStyle(size: TileSize): CSSProperties {
  return { "--tile-scale": size.scale } as CSSProperties;
}
