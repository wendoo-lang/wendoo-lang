import { type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import type { CSSProperties, RefObject } from "react";
import { adjustColor, mixColor, readableInk } from "../lib/color";
import type { BrainEditorConfig } from "./BrainEditorContext";
import { customLiteralValueNode, TileValue } from "./TileValue";
import {
  kDefaultTileHue,
  resolveTileVisual,
  tileBorderColor,
  tileCornerIconUrl,
  tileFaceKind,
  tileIconUrl,
  tileVisualCategory,
} from "./tile-visual-utils";

/**
 * Attribute marking the frame every value tile draws its value inside, text and
 * custom-drawn node alike. Valued empty.
 */
export const kTileValueFrameAttribute = "data-tile-value-frame";

/**
 * Attribute marking the image a tile draws in its top-left corner, in the
 * icon's own colors. Valued empty.
 */
export const kTileCornerIconAttribute = "data-tile-corner-icon";

/** How much white is mixed into the ground of a lit tile. */
const kLitShare = 0.44;

/** What a tile's face shows and the colors it shows it in, whatever size it is drawn at. */
export interface TileFace {
  readonly label: string;
  /** The art of a tile that shows no framed value. */
  readonly iconUrl: string;
  /** The icon in the tile's top-left corner, as {@link tileCornerIconUrl} gives it. Undefined draws no corner. */
  readonly cornerIconUrl: string | undefined;
  /** Whether the tile shows a framed value in place of art. */
  readonly showsValue: boolean;
  /** Whether the tile makes a new value or variable, which draws its art at half size. */
  readonly isFactory: boolean;
  /** The tile's fill and border color. */
  readonly surface: CSSProperties;
  /** The ink of the label, chosen against the tile's fill. */
  readonly labelInk: string;
  /** The fill behind a framed value. */
  readonly valueFill: string;
}

/**
 * Read the face `tileDef` shows on `side` of a rule. The face of a `lit` tile,
 * which the picker's bar acts on, has a lighter ground and is otherwise the same.
 */
export function tileFace(config: BrainEditorConfig, tileDef: IBrainTileDef, side: RuleSide, lit = false): TileFace {
  const visual = resolveTileVisual(config, tileDef);
  const iconUrl = tileIconUrl(config.dataTypeIcons, tileDef, visual);
  const baseColor =
    (side === RuleSide.When ? visual.colorDef?.when : side === RuleSide.Do ? visual.colorDef?.do : undefined) ||
    kDefaultTileHue;
  const ground = lit ? mixColor(baseColor, "#ffffff", kLitShare) : baseColor;

  const showsValue = tileFaceKind(tileDef, visual) === "value";
  const drawsOwnValue = showsValue && customLiteralValueNode(tileDef, config.customLiteralTypes) !== undefined;

  return {
    label: visual.label,
    iconUrl,
    cornerIconUrl: tileCornerIconUrl(config.dataTypeIcons, tileDef, iconUrl, showsValue),
    showsValue,
    isFactory: tileVisualCategory(tileDef) === "factory",
    surface: { background: ground, borderColor: tileBorderColor(baseColor) },
    labelInk: readableInk(ground),
    valueFill: drawsOwnValue ? "var(--color-panel)" : adjustColor(baseColor, 0.4),
  };
}

/** The icon in a tile's top-left corner, or nothing on a face that has none. `style` is layered over its own. */
export function TileCornerIcon({ face, style }: { face: TileFace; style?: CSSProperties }) {
  if (face.cornerIconUrl === undefined) return null;
  return (
    <img
      {...{ [kTileCornerIconAttribute]: "" }}
      src={face.cornerIconUrl}
      alt=""
      className="absolute top-1 left-1 w-4 h-4 object-contain pointer-events-none"
      style={style}
      aria-hidden="true"
    />
  );
}

/** The white frame a value tile draws its value in. `style` is layered over the frame's own. */
export function TileValueFrame({
  tileDef,
  face,
  style,
  ref,
}: {
  tileDef: IBrainTileDef;
  face: TileFace;
  style?: CSSProperties;
  ref?: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      ref={ref}
      {...{ [kTileValueFrameAttribute]: "" }}
      className="truncate border-[3px] rounded px-2 py-1 shadow-inner"
      style={{
        backgroundColor: face.valueFill,
        borderColor: "white",
        boxShadow: "inset 0 0 0 1px #363535",
        ...style,
      }}
    >
      <TileValue tileDef={tileDef} />
    </div>
  );
}
