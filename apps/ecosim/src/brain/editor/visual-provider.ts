import { assertUnreachable } from "@wendoo/core";
import type {
  BrainTileAccessorDef,
  BrainTileKind,
  BrainTileLiteralDef,
  BrainTileParameterDef,
  BrainTileVariableDef,
  IBrainTileDef,
} from "@wendoo/core/app";
import { getCatalogFallbackLabel } from "@wendoo/core/app";
import type { BrainTileFactoryDef, BrainTileOutputDef } from "@wendoo/core/brain/tiles";
import { ICON_BASE } from "../icon-base";
import { EcosimTypeIds } from "../type-system";
import { dataTypeIconMap } from "./data-type-icons";
import { tileVisuals } from "./tile-visuals";
import type { TileColorDef, TileVisual } from "./types";

const defaultTileColor: TileColorDef = { when: "#AA94EB", do: "#93A6EB" };

const tileColorMap: Record<BrainTileKind, TileColorDef | undefined> = {
  undefined: undefined,
  operator: defaultTileColor,
  controlFlow: defaultTileColor,
  variable: defaultTileColor,
  literal: defaultTileColor,
  sensor: defaultTileColor,
  actuator: defaultTileColor,
  shaper: defaultTileColor,
  parameter: defaultTileColor,
  modifier: defaultTileColor,
  factory: defaultTileColor,
  accessor: defaultTileColor,
  page: defaultTileColor,
  output: defaultTileColor,
  missing: { when: "#E57373", do: "#E57373" },
};

function stripGenericCatalogLabel(tileDef: IBrainTileDef, visual: TileVisual | undefined): Partial<TileVisual> {
  if (!visual) {
    return {};
  }

  if (visual.label !== getCatalogFallbackLabel(tileDef)) {
    return visual;
  }

  const { label: _label, ...rest } = visual;
  return rest;
}

/** What a compiler-minted reference to a file of the project or of a library starts with. */
const kVfsUrlPrefix = "/vfs/";

const warnedMissingIcons = new Set<string>();

/**
 * Builds a tile visual resolver that reads each tile as {@link genVisualForTile}
 * does, its own icon URL passed through `resolveVfsAssetUrl`, which replaces
 * compiler-minted `/vfs/<path>` references with loadable asset URLs. A
 * reference it returns unchanged names no file, and the tile is read as one with
 * no icon of its own.
 */
export function createVfsAwareVisualProvider(
  resolveVfsAssetUrl: (url: string) => string
): (tileDef: IBrainTileDef) => TileVisual {
  return (tileDef) =>
    visualForTile(tileDef, (iconUrl) => {
      const resolved = resolveVfsAssetUrl(iconUrl);
      return resolved.startsWith(kVfsUrlPrefix) ? undefined : resolved;
    });
}

/**
 * The app's label, icon and colors for `tileDef`. A tile with no icon of its own
 * gets its type's icon or the question mark, with a console warning where its
 * kind is meant to have one. A parameter or a factory whose type has an icon in
 * `dataTypeIconMap` gets no `iconUrl`, for which the shared surfaces draw the
 * type's icon.
 */
export function genVisualForTile(tileDef: IBrainTileDef): TileVisual {
  return visualForTile(tileDef, (iconUrl) => iconUrl);
}

/** {@link genVisualForTile}, with the tile's own icon URL read through `resolveIconUrl`, which answers undefined for none. */
function visualForTile(tileDef: IBrainTileDef, resolveIconUrl: (iconUrl: string) => string | undefined): TileVisual {
  const intrinsicVisual = stripGenericCatalogLabel(tileDef, tileDef.metadata as TileVisual | undefined);
  const mappedVisual = tileVisuals.get(tileDef.tileId);
  const vis: Partial<TileVisual> = {
    ...(intrinsicVisual ?? {}),
    ...(mappedVisual ?? {}),
  };

  if (vis.iconUrl) {
    vis.iconUrl = resolveIconUrl(vis.iconUrl);
  }

  if (!vis.colorDef) {
    vis.colorDef = tileColorMap[tileDef.kind];
  }

  switch (tileDef.kind) {
    case "variable": {
      const varTileDef = tileDef as BrainTileVariableDef;
      if (!vis.iconUrl) {
        vis.iconUrl = dataTypeIconMap.get(varTileDef.varType);
      }
      break;
    }
    case "accessor": {
      const accTileDef = tileDef as BrainTileAccessorDef;
      if (!vis.iconUrl) {
        vis.iconUrl = dataTypeIconMap.get(accTileDef.fieldTypeId);
      }
      break;
    }
    case "literal": {
      const litTileDef = tileDef as BrainTileLiteralDef;
      if (!vis.iconUrl) {
        vis.iconUrl = dataTypeIconMap.get(litTileDef.valueType);
      }
      if (litTileDef.valueType === EcosimTypeIds.Sound) {
        vis.drawsArt = true;
      }
      break;
    }
    case "output":
      if (vis.iconUrl) {
        vis.drawsArt = true;
      } else {
        // An output with no icon of its own shows its framed value.
        vis.iconUrl =
          dataTypeIconMap.get((tileDef as BrainTileOutputDef).outputType) ?? `${ICON_BASE}/question_mark.svg`;
      }
      break;
    case "page":
      if (!vis.iconUrl) {
        vis.iconUrl = `${ICON_BASE}/page3.svg`;
      }
      break;
    case "missing":
      // A missing tile stands in for a tile no catalog holds, so it has no art of its own.
      if (!vis.iconUrl) {
        vis.iconUrl = `${ICON_BASE}/question_mark.svg`;
      }
      break;
    case "parameter":
      if (!vis.iconUrl && dataTypeIconMap.has((tileDef as BrainTileParameterDef).dataType)) {
        return vis as TileVisual;
      }
      break;
    case "factory":
      if (!vis.iconUrl && dataTypeIconMap.has((tileDef as BrainTileFactoryDef).producedDataType)) {
        return vis as TileVisual;
      }
      break;
    case "undefined":
    case "sensor":
    case "actuator":
    case "shaper":
    case "operator":
    case "controlFlow":
    case "modifier":
      break;
    default:
      assertUnreachable(tileDef.kind);
  }

  if (!vis.iconUrl) {
    if (!warnedMissingIcons.has(tileDef.tileId)) {
      warnedMissingIcons.add(tileDef.tileId);
      console.warn(`No icon found for tile ${tileDef.tileId}`);
    }
    vis.iconUrl = `${ICON_BASE}/question_mark.svg`;
  }

  return vis as TileVisual;
}
