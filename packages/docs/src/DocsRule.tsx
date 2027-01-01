import { assertUnreachable } from "@wendoo/core";
import { type IBrainTileDef, RuleSide, RuleTriggerMode, type Span } from "@wendoo/core/brain";
import type { BrainTileAccessorDef, BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import { createDefaultLocalizer } from "@wendoo/core/localization";
import { adjustColor, cn, formatValue, readableInk } from "@wendoo/ui";
import type { CustomLiteralType } from "@wendoo/ui/brain-editor/BrainEditorContext";
import { SideTiles } from "@wendoo/ui/brain-editor/SideTiles";
import { customLiteralValueNode } from "@wendoo/ui/brain-editor/TileValue";
import {
  fitTileLabel,
  kTileRowHeight,
  kTileRowMinHeight,
  kValueTileWidth,
  placedTileSize,
} from "@wendoo/ui/brain-editor/tile-size";
import {
  kDefaultTileHue,
  resolvedTileIconUrl,
  tileBorderColor,
  tileCornerIconUrl,
  tileFaceKind,
  tileIconUrl,
} from "@wendoo/ui/brain-editor/tile-visual-utils";
import { triggerModeLabel } from "@wendoo/ui/brain-editor/trigger-mode";
import type { TileVisual } from "@wendoo/ui/brain-editor/types";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { useDocsResolveTileVisual, useDocsSidebar } from "./DocsSidebarContext";

// ---------------------------------------------------------------------------
// Single tile chip -- simplified, read-only, no interactivity
// ---------------------------------------------------------------------------

interface DocsTileChipProps {
  tileDef: IBrainTileDef;
  side: RuleSide;
}

/**
 * The boxed value a tile chip displays, or undefined for a tile rendered as an
 * icon chip. Value tiles are literal, variable, and accessor tiles; `italic`
 * marks a variable name, and `node` is what a literal of a type in
 * `customLiteralTypes` draws in place of the text.
 */
function docsTileValue(
  tileDef: IBrainTileDef,
  customLiteralTypes: readonly CustomLiteralType[]
): { text: string; italic: boolean; node?: ReactNode } | undefined {
  switch (tileDef.kind) {
    case "literal": {
      const literalDef = tileDef as BrainTileLiteralDef;
      const raw =
        literalDef.displayFormat && literalDef.displayFormat !== "default"
          ? literalDef.value
          : literalDef.valueLabel || literalDef.value;
      return {
        text: formatValue(raw, literalDef.valueType, customLiteralTypes, literalDef.displayFormat),
        italic: false,
        node: customLiteralValueNode(tileDef, customLiteralTypes),
      };
    }
    case "variable":
      return { text: (tileDef as BrainTileVariableDef).varName, italic: true };
    case "accessor": {
      const accessorDef = tileDef as BrainTileAccessorDef;
      return { text: formatValue(accessorDef.fieldName, accessorDef.fieldTypeId, customLiteralTypes), italic: false };
    }
    case "undefined":
    case "sensor":
    case "actuator":
    case "shaper":
    case "parameter":
    case "operator":
    case "factory":
    case "controlFlow":
    case "modifier":
    case "page":
    case "output":
    case "missing":
      return undefined;
    default:
      return assertUnreachable(tileDef.kind);
  }
}

/** Read-only rendering of a single brain tile, used inside doc tile strips and rule rows. */
export function DocsTileChip({ tileDef, side }: DocsTileChipProps) {
  const resolveTileVisual = useDocsResolveTileVisual();
  const { dataTypeIcons, customLiteralTypes } = useDocsSidebar();
  const visual = resolveTileVisual(tileDef);
  const label = visual?.label || tileDef.tileId.split(".").pop() || tileDef.tileId;
  const iconUrl = tileIconUrl(dataTypeIcons, tileDef, visual);
  const baseColor = (side === RuleSide.When ? visual?.colorDef?.when : visual?.colorDef?.do) || kDefaultTileHue;

  const isValueArt = tileFaceKind(tileDef, visual) === "value-art";
  const value = isValueArt ? undefined : docsTileValue(tileDef, customLiteralTypes);
  const isValueTile = value !== undefined;
  const cornerIconUrl =
    isValueTile || isValueArt ? tileCornerIconUrl(dataTypeIcons, tileDef, iconUrl, isValueTile) : undefined;
  const size = placedTileSize(tileDef);

  const valueFill = value?.node === undefined ? adjustColor(baseColor, 0.4) : "var(--color-panel)";
  const darkerColor = adjustColor(baseColor, 0);

  const [labelBasedWidth, setLabelBasedWidth] = useState<number | undefined>(undefined);

  useLayoutEffect(() => {
    const tempSpan = document.createElement("span");
    tempSpan.style.visibility = "hidden";
    tempSpan.style.position = "absolute";
    tempSpan.style.whiteSpace = "nowrap";
    tempSpan.style.fontSize = "0.875rem";
    tempSpan.style.fontFamily =
      "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace";
    tempSpan.style.fontWeight = "600";
    tempSpan.textContent = label;
    document.body.appendChild(tempSpan);

    const labelWidth = tempSpan.offsetWidth;
    document.body.removeChild(tempSpan);

    setLabelBasedWidth(fitTileLabel(size, labelWidth, isValueTile).width);
  }, [label, isValueTile, size]);

  return (
    <div
      role="img"
      className={`relative flex flex-col ${size.frame} ${isValueTile ? kValueTileWidth : size.iconWidth} overflow-hidden ${size.corner} shrink-0`}
      aria-label={label}
      title={label}
      style={{
        borderColor: tileBorderColor(baseColor),
        background: baseColor,
        ...(labelBasedWidth !== undefined ? { minWidth: labelBasedWidth } : {}),
      }}
    >
      {cornerIconUrl && (
        <img
          src={cornerIconUrl}
          alt=""
          className="absolute top-1 left-1 w-4 h-4 object-contain pointer-events-none"
          aria-hidden="true"
        />
      )}
      <div className="flex-1 flex flex-col items-center justify-center relative z-10">
        {isValueTile ? (
          <div className="min-h-16 flex-1 flex items-center justify-center text-lg font-semibold text-center px-2 overflow-hidden w-full">
            <div
              className="truncate border-[3px] rounded px-2 py-1 shadow-inner"
              style={{
                backgroundColor: valueFill,
                borderColor: "white",
                boxShadow: "inset 0 0 0 1px #363535",
              }}
            >
              {value.node ?? (
                <span className={`font-math text-2xl${value.italic ? " italic" : ""}`} style={{ color: "#1a1a1a" }}>
                  {value.text}
                </span>
              )}
            </div>
          </div>
        ) : (
          <img src={iconUrl} alt="" className={`${size.icon} w-full`} aria-hidden="true" />
        )}
        <span className={`flex-1 flex items-end w-full ${size.label} overflow-hidden justify-center`}>
          <span
            className="whitespace-nowrap inline-block font-mono font-semibold"
            style={{ color: readableInk(darkerColor) }}
          >
            {label}
          </span>
        </span>
      </div>
    </div>
  );
}

/** Blend a hex color toward transparent by setting an alpha. */
function adjustAlpha(hex: string, alpha: number): string {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return hex;
  return `rgba(${r},${g},${b},${alpha})`;
}

// ---------------------------------------------------------------------------
// Inline tile icon -- used in prose for `tile:xxx` references
// ---------------------------------------------------------------------------

interface InlineTileIconProps {
  tileDef: IBrainTileDef;
  /** Additional classes merged onto the chip's root element. */
  className?: string;
}

/** Compact tile rendering used inline in prose for `tile:xxx` references. */
export function InlineTileIcon({ tileDef, className }: InlineTileIconProps) {
  const resolveTileVisual = useDocsResolveTileVisual();
  const { dataTypeIcons } = useDocsSidebar();
  const visual = resolveTileVisual(tileDef);
  const label = visual?.label || tileDef.tileId.split(".").pop() || tileDef.tileId;
  const baseColor = visual?.colorDef?.when || visual?.colorDef?.do || kDefaultTileHue;

  return (
    <InlineTileChip
      label={label}
      iconUrl={resolvedTileIconUrl(dataTypeIcons, tileDef, visual)}
      baseColor={baseColor}
      className={className}
    />
  );
}

interface InlineTileChipProps {
  /** Text the chip reads as. */
  label: string;
  /** Icon drawn before the label, as an image source, or undefined for none. */
  iconUrl: string | undefined;
  /** Hex color of the chip's border, its fill a faint wash of it; the default tile hue when omitted. */
  baseColor?: string;
  /** Additional classes merged onto the chip's root element. */
  className?: string;
}

/**
 * The compact chip an inline `tile:xxx` reference is drawn as, from a label
 * and an icon already resolved.
 */
export function InlineTileChip({ label, iconUrl, baseColor = kDefaultTileHue, className }: InlineTileChipProps) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 min-w-max items-center gap-0.5 align-middle px-1 py-0.5 rounded border text-xs font-mono font-normal text-nowrap",
        className
      )}
      style={{
        borderColor: baseColor,
        backgroundColor: adjustAlpha(baseColor, 0.15),
        color: "var(--color-brain-inline-ink)",
      }}
      title={label}
    >
      {iconUrl && <img src={iconUrl} alt="" className="w-3.5 h-3.5 mr-px inline-block" aria-hidden="true" />}
      {label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Single read-only brain rule row
// ---------------------------------------------------------------------------

/**
 * Shape, spacing and chrome shared by the two capsules at the head of a rule
 * row's sides. Fill, edge and letter ink are supplied by the call site.
 */
const kCapsuleClasses =
  "px-2 py-1 border-2 rounded-md rounded-l-2xl flex h-24 self-end items-center justify-center shadow-sm relative overflow-hidden shrink-0";

/** How a capsule's stacked-upright letters are set, in the ink the capsule around them carries. */
const kCapsuleLettersClasses = "font-semibold text-sm uppercase cursor-default";

/**
 * The leading each stacked letter carries along the capsule's vertical inline
 * axis, which is what `mx-*` sets under the capsule's vertical writing mode.
 * Every letter carries the same, so the word's rows are evenly spaced and
 * bar-heavy letterforms stay apart.
 */
const kCapsuleLetterLeading = "mx-0.75";

/** The fill, edge and ink of a capsule reading in the `when` mode, which the DO capsule also wears. */
const kWhenCapsuleChrome = "bg-brain-capsule border-brain-capsule-edge text-brain-capsule-ink";

/** The fill, edge and ink each trigger mode's capsule is painted in, matching the editor's treatment. */
const kTriggerCapsuleChrome: Record<RuleTriggerMode, string> = {
  [RuleTriggerMode.When]: kWhenCapsuleChrome,
  [RuleTriggerMode.Otherwise]:
    "bg-brain-capsule-otherwise border-brain-capsule-otherwise-edge text-brain-capsule-otherwise-ink",
  [RuleTriggerMode.Then]: "bg-brain-capsule-then border-brain-capsule-then-edge text-brain-capsule-then-ink",
};

/**
 * The connective a rule of each mode opens its reading with when its WHEN side
 * holds tiles: the mode's own word, and after the two marked modes the ordinary
 * "when" the condition clause keeps.
 */
const kTriggerReadingConnective: Record<RuleTriggerMode, string> = {
  [RuleTriggerMode.When]: "When",
  [RuleTriggerMode.Otherwise]: "Otherwise, when",
  [RuleTriggerMode.Then]: "Then, when",
};

/** The word a rule of each mode opens its reading with when its WHEN side holds no tiles. */
const kBareTriggerReading: Record<RuleTriggerMode, string> = {
  [RuleTriggerMode.When]: "Always",
  [RuleTriggerMode.Otherwise]: "Otherwise",
  [RuleTriggerMode.Then]: "Then",
};

/** Localizer the read-only docs chrome reads its mode words through, which renders the English sources. */
const kDocsLocalizer = createDefaultLocalizer();

/** `word` as one upright span per character, which reads down a vertical capsule. */
function stackedLetters(word: string): React.ReactNode[] {
  return [...word].map((character, index) => (
    <span
      // biome-ignore lint/suspicious/noArrayIndexKey: a letter's place in the word is its identity
      key={index}
      className={`inline-block rotate-270 ${kCapsuleLetterLeading}`}
    >
      {character}
    </span>
  ));
}

interface DocsRuleRowProps {
  comment?: string;
  trigger: RuleTriggerMode;
  whenTiles: IBrainTileDef[];
  doTiles: IBrainTileDef[];
  whenAssociations?: readonly Span[];
  doAssociations?: readonly Span[];
  depth?: number;
  lineNumber?: number;
  /** As {@link DocsRuleBlockProps.standalone}. */
  standalone?: boolean;
}

function DocsRuleRow({
  comment,
  trigger,
  whenTiles,
  doTiles,
  whenAssociations = [],
  doAssociations = [],
  depth = 0,
  lineNumber,
  standalone = false,
}: DocsRuleRowProps) {
  const resolveTileVisual = useDocsResolveTileVisual();
  const whenLabel = whenTiles.map((t) => resolveTileVisual(t)?.label ?? t.tileId).join(", ");
  const doLabel = doTiles.map((t) => resolveTileVisual(t)?.label ?? t.tileId).join(", ");
  const triggerReading = whenLabel
    ? `${kTriggerReadingConnective[trigger]} ${whenLabel}`
    : kBareTriggerReading[trigger];
  const reading = `${triggerReading}, do ${doLabel || ""}`;
  const rowLabel = lineNumber !== undefined ? `Rule ${lineNumber}: ${reading}` : reading;

  return (
    <div
      role="img"
      className={`flex flex-col rounded-xl border border-border px-2 ${standalone ? "py-3.5" : "py-2"} mb-1 shadow-(--shadow-brain-rule) overflow-x-auto`}
      aria-label={rowLabel}
      style={{
        marginLeft: depth * 32,
        background: "linear-gradient(55deg, var(--color-brain-rule-from) 0%, var(--color-brain-rule-to) 100%)",
      }}
    >
      {comment && <span className="text-xs text-brain-ink/70 italic mb-3">{comment}</span>}
      <div className="flex flex-1 gap-1">
        {/* Line number badge -- aria-hidden because the number is already in the group aria-label */}
        {lineNumber !== undefined && (
          // A box as tall as the row's first line of tiles, holding the number
          // at the middle of a standard tile standing on that line's baseline.
          <span className={`flex ${kTileRowHeight} items-end pb-7.5 shrink-0`} aria-hidden="true">
            <span className="h-9 w-9 rounded-full bg-brain-pill text-brain-pill-ink text-lg font-semibold flex items-center justify-center border-2 border-brain-pill-edge">
              {lineNumber}
            </span>
          </span>
        )}

        <div className={`ml-2 flex ${standalone ? "flex-wrap " : ""}gap-x-4 gap-y-4.5`}>
          {/* The WHEN side, headed by the trigger capsule, which reads the rule's own mode */}
          <div className={`flex ${kTileRowMinHeight} items-end gap-1`}>
            <div
              className={`${kCapsuleClasses} ${kTriggerCapsuleChrome[trigger]}`}
              style={{ writingMode: "vertical-rl" }}
              aria-hidden="true"
            >
              <span className={kCapsuleLettersClasses}>
                {stackedLetters(triggerModeLabel(trigger, kDocsLocalizer))}
              </span>
            </div>
            <SideTiles side={RuleSide.When} tileCount={whenTiles.length} associations={whenAssociations}>
              {whenTiles.map((tile, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: stable in read-only view
                <DocsTileChip key={i} tileDef={tile} side={RuleSide.When} />
              ))}
            </SideTiles>
          </div>

          {/* The DO side */}
          <div className={`flex ${kTileRowMinHeight} items-end gap-1`}>
            <div
              className={`${kCapsuleClasses} ${kWhenCapsuleChrome}`}
              style={{ writingMode: "vertical-rl" }}
              aria-hidden="true"
            >
              <span className={kCapsuleLettersClasses}>{stackedLetters("Do")}</span>
            </div>
            <SideTiles side={RuleSide.Do} tileCount={doTiles.length} associations={doAssociations}>
              {doTiles.map((tile, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: stable in read-only view
                <DocsTileChip key={i} tileDef={tile} side={RuleSide.Do} />
              ))}
            </SideTiles>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Flat rule representation (tileIds resolved to IBrainTileDef)
// ---------------------------------------------------------------------------

/** Flat representation of a brain rule with `tileId`s already resolved to `IBrainTileDef`s. */
export interface DocsRuleData {
  comment?: string;
  /** Mode arming the rule, which its capsule reads. */
  trigger: RuleTriggerMode;
  whenTiles: IBrainTileDef[];
  doTiles: IBrainTileDef[];
  /** The tiles of `whenTiles` that belong together, each drawn on a panel; absent for a side drawn without panels. */
  whenAssociations?: readonly Span[];
  /** As `whenAssociations`, for `doTiles`. */
  doAssociations?: readonly Span[];
  depth: number;
  children: DocsRuleData[];
}

// ---------------------------------------------------------------------------
// Rendered block of one or more rules
// ---------------------------------------------------------------------------

interface DocsRuleBlockProps {
  rules: DocsRuleData[];
  /**
   * Whether the rules stand on their own, outside a docs page: a row has more
   * room above and below its tiles, and its DO side goes under its WHEN side
   * where there is no room beside it. Off, such a row scrolls.
   */
  standalone?: boolean;
  /** The number the first rule shows, those after it counting on. 1 when omitted. */
  firstLineNumber?: number;
}

function flattenRules(rules: DocsRuleData[], startLine: number = 1): Array<DocsRuleData & { lineNumber: number }> {
  const result: Array<DocsRuleData & { lineNumber: number }> = [];
  let line = startLine;
  for (const rule of rules) {
    result.push({ ...rule, lineNumber: line++ });
    if (rule.children.length > 0) {
      const childFlat = flattenRules(rule.children, line);
      result.push(...childFlat);
      line += childFlat.length;
    }
  }
  return result;
}

/** Render a stack of read-only brain rules as numbered rows. */
export function DocsRuleBlock({ rules, standalone, firstLineNumber }: DocsRuleBlockProps) {
  const flat = flattenRules(rules, firstLineNumber);
  return (
    <div className="rounded-lg overflow-hidden" style={{ zoom: 0.75 }}>
      {flat.map((rule) => (
        <DocsRuleRow
          key={rule.lineNumber}
          comment={rule.comment}
          trigger={rule.trigger}
          whenTiles={rule.whenTiles}
          doTiles={rule.doTiles}
          whenAssociations={rule.whenAssociations}
          doAssociations={rule.doAssociations}
          depth={rule.depth}
          lineNumber={rule.lineNumber}
          standalone={standalone}
        />
      ))}
    </div>
  );
}
