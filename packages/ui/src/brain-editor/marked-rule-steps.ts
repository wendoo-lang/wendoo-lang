import type { BrainCommand, BrainCommandHistory, BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import {
  IndentRuleCommand,
  MoveRuleDownCommand,
  MoveRuleUpCommand,
  OutdentRuleCommand,
} from "@wendoo/core/brain/model";
import { flattenRules } from "./flatten-rules";
import { type RuleMoveDirection, ruleMoveDirections } from "./page-grid-model";

/** The command that takes `ruleDef` one step in `direction`. */
export function ruleMoveCommand(ruleDef: BrainRuleDef, direction: RuleMoveDirection): BrainCommand {
  switch (direction) {
    case "up":
      return new MoveRuleUpCommand(ruleDef);
    case "down":
      return new MoveRuleDownCommand(ruleDef);
    case "indent":
      return new IndentRuleCommand(ruleDef);
    case "outdent":
      return new OutdentRuleCommand(ruleDef);
  }
}

/** The steps `ruleDef` can take from where it stands right now. */
export function currentMoveDirections(ruleDef: BrainRuleDef): RuleMoveDirection[] {
  return ruleMoveDirections({
    canMoveUp: ruleDef.canMoveUp(),
    canMoveDown: ruleDef.canMoveDown(),
    canIndent: ruleDef.canIndent(),
    canOutdent: ruleDef.canOutdent(),
  });
}

/**
 * The rule of `pageDef` to mark once the one numbered `lineNumber` was taken out:
 * the one that has the number now, or the last rule where none has. Undefined on
 * a page holding no rule.
 */
export function ruleInPlaceOf(pageDef: BrainPageDef, lineNumber: number): BrainRuleDef | undefined {
  const rules = flattenRules(pageDef.children().toArray() as BrainRuleDef[]);
  return (rules[lineNumber - 1] ?? rules[rules.length - 1])?.ruleDef;
}

/**
 * The steps the marked rule has taken since it was marked, which `history` holds
 * as one entry. The steps are open, and further ones join them, until
 * {@link close} is called or any other command runs.
 */
export class MarkedRuleSteps {
  private entry: BrainCommand | undefined;

  constructor(private readonly history: BrainCommandHistory) {}

  /**
   * Take `ruleDef` one step in `direction`. Answers false, changing nothing,
   * where the rule cannot take that step and while a batch stands open on the
   * history, which is a tool's.
   */
  take(ruleDef: BrainRuleDef, direction: RuleMoveDirection): boolean {
    if (this.history.isBatchOpen() || !currentMoveDirections(ruleDef).includes(direction)) return false;
    this.entry = this.history.executeInEntry(ruleMoveCommand(ruleDef, direction), this.entry, "Move rule");
    return true;
  }

  /** Take back the open steps, in one undo. Does nothing where none are open. */
  takeBack(): void {
    if (this.history.isEntryOpen(this.entry)) this.history.undo();
    this.close();
  }

  /** Keep the steps as they are, so that the next one starts an entry of its own. */
  close(): void {
    this.entry = undefined;
  }
}
