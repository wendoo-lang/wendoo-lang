import { type IBrainTileDef, RuleTriggerMode } from "@wendoo/core/brain";
import type { BrainDef, BrainPageDef } from "@wendoo/core/brain/model";
import { useBrainEditorConfig, useLocalizer } from "./BrainEditorContext";
import { printedRules } from "./flatten-rules";
import { resolveTileVisual } from "./tile-visual-utils";
import { triggerModeLabel } from "./trigger-mode";

/** The text of a rule side holding `tiles`, led by `heading` where it has one. */
function sideText(tiles: IBrainTileDef[], getLabel: (tileDef: IBrainTileDef) => string, heading?: string): string {
  const words = tiles.map((tileDef) => `[${getLabel(tileDef)}]`);
  if (heading !== undefined) words.unshift(heading);
  return words.length === 0 ? "(empty)" : words.join(" ");
}

// -- Main text-only view component --------------------------------------------

interface BrainPrintTextViewProps {
  brainDef: BrainDef;
  /** What the print is headed with, in place of the brain's own name. */
  name?: string | undefined;
}

/** Plain-text print layout for a brain. Renders pages and rules as indented WHEN/DO labels. */
export function BrainPrintTextView({ brainDef, name = brainDef.name() }: BrainPrintTextViewProps) {
  const editorConfig = useBrainEditorConfig();
  const localizer = useLocalizer();
  const pages = brainDef.pages().toArray() as BrainPageDef[];
  const getLabel = (tileDef: IBrainTileDef) => resolveTileVisual(editorConfig, tileDef).label;

  return (
    <div className="brain-print-text-view">
      <h1 className="brain-print-text-title">{name}</h1>
      {pages.map((pageDef, idx) => {
        const rules = printedRules(pageDef);
        return (
          <div key={pageDef.pageId()} className="brain-print-text-page">
            <h2 className="brain-print-text-page-header">
              Page {idx + 1}: {pageDef.name()}
            </h2>
            {rules.length === 0 ? (
              <div className="brain-print-text-empty">(empty page)</div>
            ) : (
              <table className="brain-print-text-table">
                <thead>
                  <tr>
                    <th scope="col" className="brain-print-text-th brain-print-text-th-num">
                      #
                    </th>
                    <th scope="col" className="brain-print-text-th">
                      WHEN
                    </th>
                    <th scope="col" className="brain-print-text-th">
                      DO
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map(({ ruleDef, depth, lineNumber }) => {
                    const mode = ruleDef.trigger();
                    // The column is headed WHEN, so only another mode names itself.
                    const heading =
                      mode === RuleTriggerMode.When ? undefined : triggerModeLabel(mode, localizer).toUpperCase();
                    const indent = { paddingLeft: `${depth * 20 + 8}px` };
                    return (
                      <tr key={lineNumber} className="brain-print-text-row">
                        <td className="brain-print-text-td brain-print-text-td-num">{lineNumber}</td>
                        <td className="brain-print-text-td" style={indent}>
                          {sideText(ruleDef.when().tiles().toArray(), getLabel, heading)}
                        </td>
                        <td className="brain-print-text-td" style={indent}>
                          {sideText(ruleDef.do().tiles().toArray(), getLabel)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        );
      })}
    </div>
  );
}
