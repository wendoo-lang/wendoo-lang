import { type IBrainTileDef, isActionTileDef, type RuleSide } from "@wendoo/core/brain";
import { CircleAlert, ClockFading } from "lucide-react";
import { type ButtonHTMLAttributes, forwardRef, useLayoutEffect, useState } from "react";
import { BrainBadge, problemBadgeClasses } from "./BrainBadge";
import { useBrainEditorConfig } from "./BrainEditorContext";
import { kRuleChromeLayer, kRuleContentLayer } from "./editor-layers";
import { kPageGridSelectionAttribute } from "./page-grid-selection";
import { kTileBoxAttribute } from "./rule-elements";
import { TileCornerIcon, TileValueFrame, tileFace } from "./TileFace";
import type { TileBadge } from "./tile-badges";
import { fitTileLabel, kStandardTileSize, kValueTileWidth, placedTileSize } from "./tile-size";
import { tileAccessibleName } from "./tile-visual-utils";

interface BrainTileProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  tileDef: IBrainTileDef;
  side: RuleSide;
  badge?: TileBadge;
  /** Whether the tile stands in a rule, where a sensor or an actuator is drawn larger. False by default. */
  placed?: boolean;
}

/** The font a tile's label is laid out in, which its measurement reproduces. */
const kTileLabelFontSize = "0.875rem";
const kTileLabelFontFamily =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace";
const kTileLabelFontWeight = "600";

/**
 * Widths already measured, keyed by the document's font-loading status followed
 * by a newline and the label. A width depends only on the label and the tile
 * font, so a hit is exact; carrying the font-loading status in the key keeps a
 * width measured before a webfont resolved from being served afterwards.
 */
const tileLabelWidths = new Map<string, number>();

/**
 * The width `label` renders at in the tile font, in CSS pixels, rounded as
 * `offsetWidth` rounds. The first call for a label lays the text out in a hidden
 * span appended to `document.body`, which forces a synchronous layout of the
 * whole document; every later call for the same label and font-loading status is
 * served from {@link tileLabelWidths} and lays nothing out.
 */
function measureTileLabelWidth(label: string): number {
  const key = `${document.fonts.status}\n${label}`;
  const cached = tileLabelWidths.get(key);
  if (cached !== undefined) return cached;

  const tempSpan = document.createElement("span");
  tempSpan.style.visibility = "hidden";
  tempSpan.style.position = "absolute";
  tempSpan.style.whiteSpace = "nowrap";
  tempSpan.style.fontSize = kTileLabelFontSize;
  tempSpan.style.fontFamily = kTileLabelFontFamily;
  tempSpan.style.fontWeight = kTileLabelFontWeight;
  tempSpan.textContent = label;
  document.body.appendChild(tempSpan);
  const labelWidth = tempSpan.offsetWidth;
  document.body.removeChild(tempSpan);

  tileLabelWidths.set(key, labelWidth);
  return labelWidth;
}

/**
 * Renders a single brain tile as a styled button with icon, label, and optional
 * data-type indicator and badge. A `placed` sensor or actuator is
 * larger than every other tile. Forwards a ref to the underlying button.
 */
export const BrainTile = forwardRef<HTMLButtonElement, BrainTileProps>(
  ({ tileDef, side, badge, placed = false, className = "", style, ...props }, ref) => {
    const editorConfig = useBrainEditorConfig();
    const [isOverflowing, setIsOverflowing] = useState(false);
    const [isHovered, setIsHovered] = useState(false);
    const [labelBasedWidth, setLabelBasedWidth] = useState<number | undefined>(undefined);

    const face = tileFace(editorConfig, tileDef, side);
    const { label, showsValue } = face;
    const size = placed ? placedTileSize(tileDef) : kStandardTileSize;
    const isAsyncAction = isActionTileDef(tileDef) && tileDef.action.isAsync === true;

    // A tile the page's selection rests on stands grown, and takes no further
    // growth from the pointer resting on it as well.
    const isPageGridSelected = kPageGridSelectionAttribute in props;

    useLayoutEffect(() => {
      const fit = fitTileLabel(size, measureTileLabelWidth(label), showsValue);
      setLabelBasedWidth(fit.width);
      setIsOverflowing(fit.overflows);
    }, [label, showsValue, size]);

    return (
      <div
        {...{ [kTileBoxAttribute]: "" }}
        className={`relative self-end ${size.corner} transition-transform duration-100 ${isPageGridSelected ? "brain-tile-selected" : "hover:scale-105"}`}
      >
        {isAsyncAction && (
          <BrainBadge
            className={`absolute -top-1.5 -left-1.5 ${kRuleChromeLayer} flex items-center justify-center rounded-full w-6 h-6 shadow-md border pointer-events-auto bg-brain-timed border-brain-timed-ink text-brain-timed-ink`}
            message="May take time to complete"
          >
            <ClockFading className="w-4 h-4" />
          </BrainBadge>
        )}
        {badge && (
          <BrainBadge className={problemBadgeClasses(badge.type)} message={badge.message}>
            <CircleAlert className="w-4 h-4" />
          </BrainBadge>
        )}
        <button
          ref={ref}
          data-scrollable={isOverflowing}
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
          // A caller's own style is layered over the tile's, never in place of it.
          style={{
            ...face.surface,
            ...(labelBasedWidth !== undefined ? { minWidth: labelBasedWidth } : {}),
            ...style,
          }}
          className={`flex flex-col ${size.frame} ${showsValue ? kValueTileWidth : size.iconWidth} overflow-hidden ${size.corner} text-black text-sm font-medium cursor-pointer self-center shadow-sm relative transition-[outline-offset] duration-150 ${className}`}
          aria-label={tileAccessibleName(editorConfig, tileDef)}
          {...props}
        >
          <TileCornerIcon face={face} />
          <div className={`flex-1 flex flex-col items-center justify-center relative ${kRuleContentLayer}`}>
            {showsValue ? (
              <div className="min-h-16 flex-1 flex items-center justify-center text-lg font-semibold text-center px-2 overflow-hidden w-full">
                <TileValueFrame tileDef={tileDef} face={face} />
              </div>
            ) : (
              <img
                src={face.iconUrl}
                alt=""
                className={`${size.icon} w-full object-contain ${face.isFactory ? "scale-50" : ""}`}
                aria-hidden="true"
              />
            )}
            <span
              className={`flex-1 flex items-end w-full ${size.label} ${isOverflowing ? "overflow-visible justify-start" : "overflow-hidden justify-center"}`}
            >
              <span
                className="whitespace-nowrap inline-block font-mono font-semibold"
                style={{
                  color: face.labelInk,
                  ...(isOverflowing && isHovered ? { animation: "marquee-scroll 4s linear infinite" } : {}),
                }}
              >
                {isOverflowing
                  ? `${label}\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0${label}\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0${label}\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0`
                  : label}
              </span>
            </span>
          </div>
        </button>
      </div>
    );
  }
);

BrainTile.displayName = "BrainTile";
