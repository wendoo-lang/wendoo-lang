import type { IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import type { BrainCommandHistory, BrainRuleDef } from "@wendoo/core/brain/model";
import { useId, useState } from "react";
import { type ArmedTileTarget, isTileTargetForTile, useArmedTargetActions } from "./ArmedTargetContext";
import { useBrainEditorConfig } from "./BrainEditorContext";
import { BrainTile } from "./BrainTile";
import { BrainTileMenu, type MarkedTileDuplication } from "./BrainTileMenu";
import type { EditPointPosition } from "./edit-point";
import { editPointPositionOf } from "./edit-point";
import { usePageGrid } from "./PageGridContext";
import { kPageGridCellAttribute, pageGridCellKey } from "./page-grid-model";
import { useRuleSelection } from "./RuleSelectionContext";
import type { TileBadge } from "./tile-badges";
import { tileAccessibleName } from "./tile-visual-utils";

/** What the armed edit point on this tile is described as, by the position it sits at. */
const editPointHints: Record<EditPointPosition, string> = {
  before: "armed to insert a tile before it",
  replace: "armed to be replaced",
  after: "armed to insert a tile after it",
};

/** The line around the marked tile at Replace, where the next tile lands. Painted as a shadow, it takes no room. */
const kReplaceLineClasses = "ring-[3px] ring-brain-armed";

interface BrainTileEditorProps {
  tileDef: IBrainTileDef;
  tileIndex: number;
  side: RuleSide;
  ruleDef: BrainRuleDef;
  commandHistory: BrainCommandHistory;
  badge?: TileBadge;
  /**
   * The target armed on this tile's own rule, or null while the editor's arming
   * stands elsewhere. The tile reads its own arming out of it.
   */
  targetOnRule: ArmedTileTarget | null;
  /** Arms the edit point on this tile at `position`, which the tile picker then serves. */
  armEditPoint: (position: EditPointPosition) => void;
  /** How the tile's menu duplicates it, passed for the marked tile alone. */
  markedDuplication?: MarkedTileDuplication;
}

/**
 * A {@link BrainTile} carrying the gestures of a placed tile: a tap arms the
 * edit point in the tile's place, and a right-click or touch long-press opens
 * the tile's own menu of edit actions.
 */
export function BrainTileEditor({
  tileDef,
  tileIndex,
  side,
  ruleDef,
  commandHistory,
  badge,
  targetOnRule,
  armEditPoint,
  markedDuplication,
}: BrainTileEditorProps) {
  const tileTarget = isTileTargetForTile(targetOnRule, ruleDef, side, tileIndex) ? targetOnRule : null;
  const position = tileTarget === null ? undefined : editPointPositionOf(tileTarget, tileIndex);
  const armedHintId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const editorConfig = useBrainEditorConfig();
  const { disarm } = useArmedTargetActions();
  const { brokenTileAction } = editorConfig;

  // The tile's place in the page's selection grid: one cell of its rule's
  // structural row, named by where it stands among the tiles of its side.
  const pageGrid = usePageGrid();
  const selectedCell = useRuleSelection();
  const cellKey = pageGridCellKey({ kind: "tile", ruleId: ruleDef.ruleId(), side, tileIndex });
  const cellName = `Tile ${tileIndex + 1} of ${ruleDef.side(side).tiles().size()}, ${tileAccessibleName(editorConfig, tileDef)}`;
  const isSelectedCell = selectedCell !== undefined && pageGridCellKey(selectedCell) === cellKey;
  const cellProps =
    pageGrid === undefined
      ? undefined
      : {
          [kPageGridCellAttribute]: cellKey,
          tabIndex: isSelectedCell ? 0 : -1,
        };

  // A long-press opens the menu and the touch still reports a click on release,
  // which must not also arm the edit point the tap arms.
  const handleTileTap = () => {
    if (menuOpen) return;
    armEditPoint("replace");
  };

  return (
    <>
      <BrainTileMenu
        tileDef={tileDef}
        side={side}
        tileIndex={tileIndex}
        ruleDef={ruleDef}
        commandHistory={commandHistory}
        markedDuplication={markedDuplication}
        onOpenChange={setMenuOpen}
      >
        <BrainTile
          tileDef={tileDef}
          side={side}
          badge={badge}
          badgeAction={
            badge?.isOfBrokenTile && brokenTileAction
              ? {
                  label: brokenTileAction.label,
                  run: () => {
                    // What the host shows can be the panel under the rules, which stands shut beside an open picker.
                    disarm();
                    brokenTileAction.run();
                  },
                }
              : undefined
          }
          placed
          aria-label={cellName}
          aria-describedby={position ? armedHintId : undefined}
          onClick={handleTileTap}
          lit={position !== undefined}
          className={position === "replace" ? kReplaceLineClasses : ""}
          {...cellProps}
        />
      </BrainTileMenu>

      {position && (
        <span id={armedHintId} className="sr-only">
          {editPointHints[position]}
        </span>
      )}
    </>
  );
}
