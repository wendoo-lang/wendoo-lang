/** A step along the editor's command history. */
export type HistoryStep = "undo" | "redo";

/** One press, as the history shortcut reads it. */
export interface HistoryPress {
  /** The key, spelled as a `KeyboardEvent` spells it. */
  readonly key: string;
  /** True while Meta or Control is held. */
  readonly withCommand: boolean;
  /** True while Shift is held. Read as not held when omitted. */
  readonly withShift?: boolean;
}

/**
 * Attribute marking a control that takes a step along the editor's history,
 * valued by the {@link HistoryStep}.
 */
export const kHistoryStepAttribute = "data-history-step";

/**
 * The history step `press` asks for, or undefined for every press the editor's
 * history leaves alone. Undo is Z held with the command modifier; redo is the
 * same chord with Shift, which spells the key as `Z`, or Y held with the command
 * modifier.
 */
export function decideHistoryShortcut(press: HistoryPress): HistoryStep | undefined {
  if (!press.withCommand) return undefined;
  if (press.key === "z" && press.withShift !== true) return "undo";
  return press.key === "z" || press.key === "Z" || press.key === "y" ? "redo" : undefined;
}

/**
 * Attribute marking a text field, valued empty, whose undo and redo keys are the
 * editor's while the field holds no text.
 */
export const kEditorHistoryWhenEmptyAttribute = "data-editor-history-when-empty";

/** The types of `<input>` that text is typed into. */
const kTextInputTypes: readonly string[] = ["text", "search", "url", "tel", "email", "password", "number"];

/** Whether `element` is one the person types text into: a text input, a text area or editable content. */
function isTextField(element: Partial<HTMLInputElement>): boolean {
  if (element.isContentEditable === true || element.tagName === "TEXTAREA") return true;
  return element.tagName === "INPUT" && element.type !== undefined && kTextInputTypes.includes(element.type);
}

/**
 * Whether undo and redo pressed on `target`, the target of a key event, are its
 * own and not the editor's. They are in every text field, whether or not it has
 * anything to undo, except in an empty one that carries
 * {@link kEditorHistoryWhenEmptyAttribute}.
 */
export function keepsHistoryKeys(target: EventTarget | null): boolean {
  if (target === null) return false;
  const element = target as Partial<HTMLInputElement>;
  if (!isTextField(element)) return false;
  return element.value !== "" || element.hasAttribute?.(kEditorHistoryWhenEmptyAttribute) !== true;
}
