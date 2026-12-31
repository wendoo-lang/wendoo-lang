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
  /** Whether something of the host's stands over the editor, which the key closes. */
  readonly isUnderSurface: boolean;
  /** Whether the person can close the editor. */
  readonly canClose: boolean;
  /** Whether closing asks about work it would lose. */
  readonly closeAsks: boolean;
}

/**
 * What Escape does to the editor. `leave` is none of the editor's business, and
 * the key goes on to the rest of the page. `served` is a key that something inside
 * the editor serves. `put-rule-back` is for a marked rule that the key does not
 * reach.
 */
export type EscapeEffect =
  | "leave"
  | "served"
  | "close-picker"
  | "put-rule-back"
  | "close-docs"
  | "close-surface"
  | "ask-to-discard"
  | "close-editor";

/**
 * The first of these that applies: a name being edited, the tile picker or a
 * marked rule, the documentation panel, what the host stands over the editor, the
 * editor, unless it never closes. With the keyboard elsewhere in the page only the documentation closes,
 * unless the editor is modal or stands under something of the host's.
 */
export function decideEditorEscape(facts: EscapeFacts): EscapeEffect {
  if (facts.isInNameField) return "served";
  const isElsewhere =
    facts.keyboard === "outside" || (facts.keyboard === "nothing" && facts.docsAreOpen && !facts.isBesidePage);
  const isOfPage = isElsewhere && (facts.docsAreOpen || facts.isBesidePage) && !facts.isUnderSurface;
  if ((facts.ruleIsMarked || facts.pickerIsOpen) && !isOfPage) {
    if (facts.pickerIsOpen) return facts.isInPicker ? "served" : "close-picker";
    return isElsewhere && facts.isUnderSurface ? "put-rule-back" : "served";
  }
  if (facts.docsAreOpen) return "close-docs";
  if (facts.isUnderSurface) return "close-surface";
  if (!facts.canClose || (isElsewhere && facts.isBesidePage)) return "leave";
  return facts.closeAsks ? "ask-to-discard" : "close-editor";
}
