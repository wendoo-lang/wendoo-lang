/**
 * The context the brain editor's keyboard stands in. Exactly one mode stands at
 * a time, and it names which keys act and what they do.
 *
 * - `grid-selection` -- the page's selection rests on a cell, nothing is armed
 * - `rule-marked` -- a rule is marked, and the arrows step it
 * - `picker-armed` -- the keyboard is in the tile picker, with no search open
 * - `picker-searching` -- the same with a search open
 */
export type EditorMode = "grid-selection" | "rule-marked" | "picker-armed" | "picker-searching";

/**
 * Every mode, in the order a reader meets them: the page's two, then each
 * arming from the least to the most typed into.
 */
export const kEditorModes: readonly EditorMode[] = [
  "grid-selection",
  "rule-marked",
  "picker-armed",
  "picker-searching",
];

/** What an armed tile picker reads about itself. */
export interface EditorArmingFacts {
  /** True while the picker's search box stands. */
  readonly boxIsShown: boolean;
}

/** What {@link deriveEditorMode} reads. */
export interface EditorModeFacts {
  /** The tile picker's arming, or undefined while the keyboard is not in the picker. */
  readonly arming?: EditorArmingFacts;
  /** True while a rule is marked. Read only without an arming. */
  readonly ruleIsMarked?: boolean;
}

/**
 * The mode `facts` stand in.
 *
 * An arming decides the mode on its own: `picker-searching` while the picker's
 * search box stands and `picker-armed` otherwise. Without one the keyboard is the
 * page's: `rule-marked` while a rule is marked, and `grid-selection`
 * otherwise.
 */
export function deriveEditorMode(facts: EditorModeFacts): EditorMode {
  const arming = facts.arming;
  if (arming === undefined) return facts.ruleIsMarked === true ? "rule-marked" : "grid-selection";
  return arming.boxIsShown ? "picker-searching" : "picker-armed";
}
