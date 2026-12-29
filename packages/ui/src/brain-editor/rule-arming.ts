import type { IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import type { BrainCommand, BrainCommandHistory, BrainRuleDef } from "@wendoo/core/brain/model";
import { AddTileCommand, BrainChangeKind, InsertTileCommand, ReplaceTileCommand } from "@wendoo/core/brain/model";
import type { ArmedTileTarget, LiteralCreationSeed } from "./ArmedTargetContext";
import {
  armEditPoint,
  type EditPointArming,
  markAfterPlacement,
  markAtGap,
  type TileGap,
  type TileMark,
} from "./edit-point";

/** What arming the picker on a rule works through. */
export interface RuleArming {
  /** The rule the picker is armed on. */
  readonly ruleDef: BrainRuleDef;
  /** History every placement is recorded on. */
  readonly commandHistory: BrainCommandHistory;
  /** Arm `target`, in place of whatever is armed. */
  arm(target: ArmedTileTarget): void;
  /**
   * Run `place` with the tile the choice of `tileDef` comes to: at once for a
   * tile that stands on its own, and once its create dialog is submitted for a
   * factory tile, whose literal dialog opens on `seed`. An abandoned dialog
   * never runs it.
   */
  select(tileDef: IBrainTileDef, place: (tileDef: IBrainTileDef) => void, seed?: LiteralCreationSeed): void;
}

/** The command that places `tileDef` where `arming` addresses on `side` of `ruleDef`. */
function placementCommand(
  arming: EditPointArming,
  ruleDef: BrainRuleDef,
  side: RuleSide,
  tileDef: IBrainTileDef
): BrainCommand {
  switch (arming.mode) {
    case "append":
      return new AddTileCommand(ruleDef, side, tileDef);
    case "insert":
      return new InsertTileCommand(ruleDef, side, arming.tileIndex, tileDef);
    case "replace":
      return new ReplaceTileCommand(ruleDef, side, arming.tileIndex, tileDef);
  }
}

/**
 * Arm the picker on `side` at the edit point `mark` names, or on an empty side
 * at its one position, which `mark` leaves undefined. Each tile placed there
 * arms the picker again, on that tile ({@link markAfterPlacement}), at a target
 * carrying `followsPlacement`.
 */
export function armRuleSide(
  arming: RuleArming,
  side: RuleSide,
  mark: TileMark | undefined,
  followsPlacement = false
): void {
  const { ruleDef, commandHistory } = arming;
  const tileCount = () => ruleDef.side(side).tiles().size();
  const position: EditPointArming =
    mark === undefined ? { mode: "append" } : armEditPoint(mark.position, mark.tileIndex, tileCount());
  arming.arm({
    ruleDef,
    side,
    mode: position.mode,
    tileIndex: position.mode === "append" ? undefined : position.tileIndex,
    anchorTileIndex: mark?.tileIndex,
    followsPlacement,
    onTileSelected: (tileDef, seed) =>
      arming.select(
        tileDef,
        (placed) => {
          commandHistory.executeCommand(placementCommand(position, ruleDef, side, placed));
          armRuleSide(arming, side, markAfterPlacement(position, tileCount()), true);
        },
        seed
      ),
  });
}

/** Arm the picker at `gap`, on the tile beside it ({@link markAtGap}). */
export function armRuleGap(arming: RuleArming, gap: TileGap): void {
  armRuleSide(arming, gap.side, markAtGap(gap.tileIndex, arming.ruleDef.side(gap.side).tiles().size()));
}

/** Arm the picker at the end of `side`. */
export function armRuleSideEnd(arming: RuleArming, side: RuleSide): void {
  armRuleGap(arming, { side, tileIndex: arming.ruleDef.side(side).tiles().size() });
}

/**
 * Keep the picker armed at `target` while the rule is edited by other means than
 * the picker's own, until the returned call ends it. After a step along the
 * history, and after any other edit that leaves the side with more or fewer
 * tiles, the picker is armed at the end of the side, since the tile that was
 * marked may be gone or have moved. A rule that has left its page arms nothing.
 * An edit of the picker's own arms its own position after this one.
 */
export function followRuleEdits(arming: RuleArming, target: ArmedTileTarget): () => void {
  const { ruleDef, commandHistory } = arming;
  const tileCount = () => ruleDef.side(target.side).tiles().size();
  const armedCount = tileCount();
  let stands = true;
  const stopWatchingRule = ruleDef.events().on("rule_deleted", () => {
    stands = false;
  });
  const stopWatchingEdits = commandHistory.onChange((_origin, kind) => {
    const stepped = kind === BrainChangeKind.Undo || kind === BrainChangeKind.Redo;
    if (stands && (stepped || tileCount() !== armedCount)) armRuleSideEnd(arming, target.side);
  });
  return () => {
    stopWatchingRule();
    stopWatchingEdits();
  };
}
