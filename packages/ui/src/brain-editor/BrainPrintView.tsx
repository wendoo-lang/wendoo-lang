import { type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import type { BrainDef, BrainPageDef } from "@wendoo/core/brain/model";
import { staticAssetUrl } from "../asset-url";
import { useBrainEditorConfig, useLocalizer } from "./BrainEditorContext";
import { type FlattenedRule, printedRules } from "./flatten-rules";
import { TileValue } from "./TileValue";
import { kActionTileSize, placedTileSize, tileScaleStyle } from "./tile-size";
import {
  kDefaultTileHue,
  resolveTileVisual,
  tileFaceKind,
  tileVisualCategory,
  valueTileCornerIconUrl,
} from "./tile-visual-utils";
import { triggerModeLabel } from "./trigger-mode";

// -- Print tile (simplified, no glass, no gradients) -------------------------

interface PrintTileProps {
  tileDef: IBrainTileDef;
  side: RuleSide;
}

function PrintTile({ tileDef, side }: PrintTileProps) {
  const editorConfig = useBrainEditorConfig();

  const visual = resolveTileVisual(editorConfig, tileDef);
  const label = visual.label;
  const iconUrl = visual.iconUrl || staticAssetUrl("assets/brain/icons/question_mark.svg");
  const baseColor =
    (side === RuleSide.When ? visual?.colorDef?.when : side === RuleSide.Do ? visual?.colorDef?.do : undefined) ||
    kDefaultTileHue;

  const category = tileVisualCategory(tileDef);
  // A printed accessor reads its field name in a value box, its own icon in the corner.
  const kind = tileFaceKind(tileDef, visual);
  const isValueTile = kind === "value" || category === "accessor";
  const hasCornerIcon = isValueTile || kind === "value-art";
  const isFactoryTile = category === "factory";
  const cornerIconUrl = valueTileCornerIconUrl(editorConfig.dataTypeIcons, tileDef, iconUrl);

  return (
    <div className="brain-print-tile" style={{ ...tileScaleStyle(placedTileSize(tileDef)), borderColor: baseColor }}>
      {hasCornerIcon && <img src={cornerIconUrl} alt="" className="brain-print-tile-icon-small" aria-hidden="true" />}
      <div className="brain-print-tile-content">
        {isValueTile ? (
          <div className="brain-print-tile-value">
            <TileValue tileDef={tileDef} />
          </div>
        ) : (
          <img
            src={iconUrl}
            alt=""
            className={`brain-print-tile-icon ${isFactoryTile ? "brain-print-tile-icon-factory" : ""}`}
            aria-hidden="true"
          />
        )}
        <span className="brain-print-tile-label">{label}</span>
      </div>
    </div>
  );
}

// -- Print rule (simplified, no glass, no interactive elements) ---------------

function PrintRule({ ruleDef, depth, lineNumber }: FlattenedRule) {
  const localizer = useLocalizer();
  const whenTiles = ruleDef.when().tiles().toArray();
  const doTiles = ruleDef.do().tiles().toArray();

  return (
    <div className="brain-print-rule" style={{ marginLeft: `${depth * 24}px` }}>
      {/* Line number */}
      <div className="brain-print-rule-number" style={tileScaleStyle(kActionTileSize)}>
        {lineNumber}
      </div>

      {/* The rule's trigger mode, heading its WHEN side */}
      <div className="brain-print-chip brain-print-chip-when">
        {triggerModeLabel(ruleDef.trigger(), localizer).toUpperCase()}
      </div>

      {/* WHEN tiles */}
      {whenTiles.map((tileDef, idx) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: tiles have no stable IDs in print view
        <PrintTile key={`w${idx}`} tileDef={tileDef} side={RuleSide.When} />
      ))}

      {/* DO chip */}
      <div className="brain-print-chip brain-print-chip-do">DO</div>

      {/* DO tiles */}
      {doTiles.map((tileDef, idx) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: tiles have no stable IDs in print view
        <PrintTile key={`d${idx}`} tileDef={tileDef} side={RuleSide.Do} />
      ))}
    </div>
  );
}

// -- Print page ---------------------------------------------------------------

interface PrintPageProps {
  pageDef: BrainPageDef;
  pageNumber: number;
}

function PrintPage({ pageDef, pageNumber }: PrintPageProps) {
  const rules = printedRules(pageDef);

  return (
    <div className="brain-print-page">
      <h2 className="brain-print-page-header">
        <span className="brain-print-page-number">Page {pageNumber}</span>
        <span className="brain-print-page-name">{pageDef.name()}</span>
      </h2>
      <div className="brain-print-page-rules">
        {rules.length === 0 ? (
          <div className="brain-print-empty">(empty page)</div>
        ) : (
          rules.map((fr) => (
            <PrintRule key={fr.lineNumber} ruleDef={fr.ruleDef} depth={fr.depth} lineNumber={fr.lineNumber} />
          ))
        )}
      </div>
    </div>
  );
}

// -- Main print view ----------------------------------------------------------

interface BrainPrintViewProps {
  brainDef: BrainDef;
  /** What the print is headed with, in place of the brain's own name. */
  name?: string | undefined;
}

/** Visual print layout for a brain. Renders each page as a series of WHEN/DO rule rows of tiles. */
export function BrainPrintView({ brainDef, name = brainDef.name() }: BrainPrintViewProps) {
  const pages = brainDef.pages().toArray() as BrainPageDef[];

  return (
    <div className="brain-print-view">
      <div className="brain-print-header">
        <h1 className="brain-print-title">{name}</h1>
      </div>
      {pages.map((pageDef, idx) => (
        <PrintPage key={pageDef.pageId()} pageDef={pageDef} pageNumber={idx + 1} />
      ))}
    </div>
  );
}
