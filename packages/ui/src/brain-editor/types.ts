import type { ITileMetadata } from "@wendoo/core/brain";

/** WHEN/DO color pair for a brain tile, as hex strings. */
export type TileColorDef = { when: string; do: string };

/** Tile metadata extended with what the brain editor visuals need to draw the tile. */
export type TileVisual = ITileMetadata & {
  colorDef?: TileColorDef;
  iconUrl?: string;
  /**
   * Whether a tile standing for a value draws its own icon at the size of any
   * other tile's art, its value type's icon in the corner, instead of the value
   * in a frame. Absent, it shows the framed value.
   */
  drawsArt?: boolean;
  /**
   * Whether the rule goes on at once after this asynchronous action unless a
   * tile of the call asks it to wait. Such a tile carries no clock badge.
   */
  waitsOnlyOnRequest?: boolean;
};
