import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

/**
 * What a key pressed in the intent box does: send the intent, leave the box,
 * swallow the key, or fall through to typing.
 */
export type IntentKeyAction = "send" | "leave" | "swallow" | "pass";

/**
 * Resolve a keydown in the intent box. Enter sends -- while a turn is running
 * the send queues, waiting its own turn -- and Shift+Enter falls through to
 * the newline it types; an Enter mid-IME-composition belongs to the
 * composition. A plain Enter with nothing but whitespace to send is swallowed,
 * keeping Shift+Enter the one newline gesture.
 *
 * Escape leaves the box, keeping what is typed in it; an Escape
 * mid-IME-composition belongs to the composition, which cancels on it.
 */
export function intentKeyAction(key: string, shiftKey: boolean, isComposing: boolean, intent: string): IntentKeyAction {
  if (isComposing) return "pass";
  if (key === "Escape") return "leave";
  if (key !== "Enter" || shiftKey) return "pass";
  if (intent.trim().length === 0) return "swallow";
  return "send";
}

/**
 * Land the keyboard in `box` for something the person did, leaving what stands
 * around the box scrolled where it is. `asks` counts what they did that asks for
 * it; an absent count lands the keyboard nowhere.
 */
export function landKeyboardInIntent(box: HTMLTextAreaElement | null, asks: number | undefined): void {
  if (asks === undefined) return;
  box?.focus({ preventScroll: true });
}

/**
 * Where the person was typing in a box that is going away, until the render that
 * takes it away is done.
 */
let leftTypingAt: { readonly start: number; readonly end: number } | undefined;

/** Has the keyboard and the caret go on in `box` where it takes the place of one the person is typing in. */
function useTypingGoesOn(box: RefObject<HTMLTextAreaElement | null>): void {
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    if (leftTypingAt) {
      element.focus({ preventScroll: true });
      element.setSelectionRange(leftTypingAt.start, leftTypingAt.end);
    }
    return () => {
      if (document.activeElement !== element) return;
      leftTypingAt = { start: element.selectionStart, end: element.selectionEnd };
      queueMicrotask(() => {
        leftTypingAt = undefined;
      });
    };
  }, [box]);
}

/** What the box a request is typed into stands over. */
export interface RequestBoxProps {
  /** The name of the entity whose brain is open, which the box asks for a change to. */
  name: string;
  text: string;
  onTextChange: (text: string) => void;
  /** Send what the box holds. Called only while it holds something. */
  onSend: () => void;
  /** Ask the running turn to stop; absent while none runs, which stands a send control in place of the stop. */
  onStop?: (() => void) | undefined;
  /** Called as the person leaves the box with Escape; the text stays. */
  onLeave: () => void;
  /**
   * How many times something the person did asked for the keyboard here. Each
   * new count lands it in the box; absent lands it nowhere.
   */
  asksForKeyboard?: number | undefined;
}

/** The box the next request is typed into, with the control that sends it or stops the running turn. */
export function RequestBox({ name, text, onTextChange, onSend, onStop, onLeave, asksForKeyboard }: RequestBoxProps) {
  const box = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ text, onSend, onLeave });
  latest.current = { text, onSend, onLeave };
  useTypingGoesOn(box);

  // Served at the window, whose capture pass runs ahead of the document the
  // editor listens for Escape on, so a leaving press goes no further.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (box.current === null || event.target !== box.current) return;
      const held = latest.current;
      const action = intentKeyAction(event.key, event.shiftKey, event.isComposing, held.text);
      if (action === "pass") return;
      event.preventDefault();
      if (action === "send") held.onSend();
      if (action === "leave") {
        event.stopPropagation();
        held.onLeave();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, []);

  useEffect(() => {
    landKeyboardInIntent(box.current, asksForKeyboard);
  }, [asksForKeyboard]);

  const label = `Ask for a change to ${name}`;
  return (
    <div className="flex shrink-0 items-end gap-2 border-t border-border p-2">
      <textarea
        ref={box}
        data-assistant-intent
        // In a panel too low for two lines it is one line high, and grows to two as it is typed in.
        className="min-h-16 grow resize-none rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:text-base [@container_assistant_(height<240px)]:h-11 [@container_assistant_(height<240px)]:max-h-16 [@container_assistant_(height<240px)]:min-h-11 [@container_assistant_(height<240px)]:supports-[field-sizing:content]:field-sizing-content [@container_assistant_(height<240px)]:supports-[field-sizing:content]:h-auto"
        rows={2}
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        aria-label={label}
        placeholder={`${label}...`}
      />
      {onStop ? (
        <button
          type="button"
          data-assistant-stop
          onClick={onStop}
          className="shrink-0 rounded-md border border-border px-3 py-1.5 text-sm font-medium text-card-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        >
          Stop
        </button>
      ) : (
        <button
          type="button"
          data-assistant-send
          onClick={onSend}
          disabled={text.trim().length === 0}
          className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        >
          Send
        </button>
      )}
    </div>
  );
}
