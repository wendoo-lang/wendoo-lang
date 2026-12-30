import type { KeyboardPlace } from "./editor-keyboard";

/** What the editor's Escape key is decided from. */
export interface EscapeFacts {
  readonly keyboard: KeyboardPlace;
  /** Whether the keyboard is in a name being edited. */
  readonly isInNameField: boolean;
  /** Whether the keyboard is in the tile picker, which reads the key for itself. */
  readonly isInPicker: boolean;
  readonly pickerIsOpen: boolean;
  readonly ruleIsMarked: boolean;
  readonly docsAreOpen: boolean;
  /** Whether the editor stands beside a page that stays in use. */
  readonly isBesidePage: boolean;
  /** Whether closing asks about work it would lose. */
  readonly closeAsks: boolean;
}

/**
 * What Escape does to the editor. `leave` is none of the editor's business, and
 * the key goes on to the rest of the page. `served` is a key that something inside
 * the editor serves.
 */
export type EscapeEffect = "leave" | "served" | "close-picker" | "close-docs" | "ask-to-discard" | "close-editor";

/**
 * The first of these that applies: a name being edited, the tile picker or a
 * marked rule, the documentation panel, the editor. With the keyboard elsewhere in
 * the page only the documentation closes, unless the editor is modal.
 */
export function decideEditorEscape(facts: EscapeFacts): EscapeEffect {
  if (facts.isInNameField) return "served";
  const isElsewhere =
    facts.keyboard === "outside" || (facts.keyboard === "nothing" && facts.docsAreOpen && !facts.isBesidePage);
  if ((facts.ruleIsMarked || facts.pickerIsOpen) && !(isElsewhere && (facts.docsAreOpen || facts.isBesidePage))) {
    return facts.pickerIsOpen && !facts.isInPicker ? "close-picker" : "served";
  }
  if (facts.docsAreOpen) return "close-docs";
  if (isElsewhere && facts.isBesidePage) return "leave";
  return facts.closeAsks ? "ask-to-discard" : "close-editor";
}
