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
