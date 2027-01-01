import { CoreTypeIds, getCatalogFallbackLabel, type IBrainTileDef } from "@wendoo/core/app";
import type { TileVisual } from "@wendoo/ui";
import { coreTileIcon, coreTypeIcons } from "./core-tile-icons";

/** How tiles and types are labeled and drawn, shared by the brain editor and the documentation. */
export const tilePresentation = {
  dataTypeNames: new Map<string, string>([
    [CoreTypeIds.Number, "number"],
    [CoreTypeIds.String, "text"],
    [CoreTypeIds.Boolean, "true or false"],
  ]),
  dataTypeIcons: coreTypeIcons,
  resolveTileVisual: (tile: IBrainTileDef): TileVisual => ({
    label: getCatalogFallbackLabel(tile),
    iconUrl: coreTileIcon(tile),
    ...tile.metadata,
    colorDef: { when: "#14BEDB", do: "#3DDD92" },
  }),
};
