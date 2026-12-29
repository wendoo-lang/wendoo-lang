import { RuleSide } from "@wendoo/core/brain";
import { createContext, useContext } from "react";
import type { RuleCellDescriptor, RuleMoveDirection, RuleOperation } from "./page-grid-model";

/**
 * What the page's selection grid offers the rules it is assembled from. The cell
 * each rule's own selection rests on is not among them: it is published per
 * rule, by `RuleSelectionProvider`, so a move of the selection reaches the two
 * rules it passes between and no other.
 */
export interface PageGridBinding {
  /**
   * Adds `descriptor` to the page's grid, replacing whatever that rule
   * registered before. Returns the call that takes the rule's cells back out;
   * make it as the rule stops rendering them.
   */
  registerRule(descriptor: RuleCellDescriptor): () => void;
  /**
   * The rule an insertion made, whose card opens the tile picker at the end of
   * its WHEN side once as it renders and then gives the request back. Undefined
   * while no insertion is waiting.
   */
  readonly ruleToArm: string | undefined;
  /** Asks that the tile picker open on `ruleId`, or gives the request back with undefined. */
  requestRuleArming(ruleId: string | undefined): void;
  /** Marks `ruleId`, which opens the rule bar on it, or lets the marked rule go with undefined. */
  markRule(ruleId: string | undefined): void;
  /** Marks `ruleId` unless it is marked already, and opens its menu at `point` of the window. */
  openRuleMenu(ruleId: string, point: { readonly x: number; readonly y: number }): void;
  /**
   * Carries out `operation` on the rule `ruleId` and reads it out. On the marked
   * rule it settles which rule is marked afterwards; on any other it marks none.
   */
  operateRule(ruleId: string, operation: RuleOperation): void;
  /**
   * Takes `ruleId` one step in `direction` and reads the step out, leaving the
   * rule where it stands when the model refuses that step. The steps of the
   * marked rule gather into one history entry; every other step is an entry of
   * its own.
   */
  moveRule(ruleId: string, direction: RuleMoveDirection): void;
  /**
   * Takes `ruleId`'s trigger mode one step forward around the modes its position
   * admits and reads the new mode out, as one undoable document edit. Does
   * nothing for a rule whose position admits one mode only.
   */
  cycleTrigger(ruleId: string): void;
  /**
   * The element the tile picker and the rule bar stand in, at the bottom of the rules and over
   * them. Null until the page has mounted it.
   */
  readonly pickerDock: HTMLElement | null;
  /**
   * Keeps the bottom `height` CSS pixels of the rules clear of what is brought
   * into view, with as much room below the last rule; 0 as the picker closes.
   */
  keepRoomForPicker(height: number): void;
  /**
   * Scrolls as little as it takes to show the card of the rule `ruleId` and, in
   * it, the first cell of `cellKeys` it stands.
   */
  showCell(ruleId: string, cellKeys: readonly string[]): void;
}

const PageGridContext = createContext<PageGridBinding | undefined>(undefined);

/** Supplies the page's selection grid to the rules rendered inside it. */
export const PageGridProvider = PageGridContext.Provider;

/**
 * The page's selection grid, or undefined for a rule rendered outside one,
 * whose cells stand no selection and take no tab stop.
 */
export function usePageGrid(): PageGridBinding | undefined {
  return useContext(PageGridContext);
}

/**
 * The side whose end the tile picker opens at on the rule `ruleId`, while the
 * page's pending request `ruleToArm` names that rule: the end of its WHEN side,
 * exactly where that side's add-tile button arms. Undefined for every other rule
 * and while no request is pending.
 */
export function insertedRuleArmingSide(ruleToArm: string | undefined, ruleId: string): RuleSide | undefined {
  return ruleToArm === ruleId ? RuleSide.When : undefined;
}
