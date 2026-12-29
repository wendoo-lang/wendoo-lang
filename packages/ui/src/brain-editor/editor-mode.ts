/**
 * The context the brain editor's keyboard stands in. Exactly one mode stands at
 * a time, and it names which keys act and what they do.
 *
 * - `grid-selection` -- the page's selection rests on a cell, nothing is armed
 * - `rule-held` -- a rule has been picked up from its handle, and the arrows step it
 * - `tray-armed` -- the keyboard is in the tile picker, with no search open
 * - `tray-filtering` -- the same with a search open
 */
export type EditorMode = "grid-selection" | "rule-held" | "tray-armed" | "tray-filtering";

/**
 * Every mode, in the order a reader meets them: the page's two, then each
 * arming from the least to the most typed into.
 */
export const kEditorModes: readonly EditorMode[] = ["grid-selection", "rule-held", "tray-armed", "tray-filtering"];

/** What an armed tile picker reads about itself. */
export interface EditorArmingFacts {
  /** True while the picker's search box stands. */
  readonly boxIsShown: boolean;
}

/** What {@link deriveEditorMode} reads. */
export interface EditorModeFacts {
  /** The tile picker's arming, or undefined while the keyboard is not in the picker. */
  readonly arming?: EditorArmingFacts;
  /** True while the page has picked a rule up. Read only without an arming. */
  readonly ruleIsHeld?: boolean;
}

/**
 * The mode `facts` stand in.
 *
 * An arming decides the mode on its own: `tray-filtering` while the picker's
 * search box stands and `tray-armed` otherwise. Without one the keyboard is the
 * page's: `rule-held` while a rule has been picked up, and `grid-selection`
 * otherwise.
 */
export function deriveEditorMode(facts: EditorModeFacts): EditorMode {
  const arming = facts.arming;
  if (arming === undefined) return facts.ruleIsHeld === true ? "rule-held" : "grid-selection";
  return arming.boxIsShown ? "tray-filtering" : "tray-armed";
}
