import { cn } from "@wendoo/ui/lib/utils";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { SendGlyph, StopGlyph } from "../panel/glyphs";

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

/** Where the box stands: at the foot of the panel, at the same place in a low one as in a high one. */
export const boxPlaceClasses =
  "shrink-0 px-1.5 py-1.5 [@container_assistant_(height<240px)]:pt-0 group-data-plain/assistant:px-3.5 group-data-plain/assistant:pb-3.5";

/** The one outline around the box and its buttons. */
export const boxOutlineClasses =
  "rounded-[1.6875rem] border border-input bg-background text-sm text-foreground pointer-coarse:text-base group-data-plain/assistant:text-base";

/** What the round button at the end of the box is drawn as, whichever it is. */
const roundButtonClasses =
  "flex size-11 shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-50";

/** The measures of the text in the box: one line high to four, or to two in a low panel. */
const boxTextClasses =
  "col-start-1 row-start-1 min-h-11 max-h-26.5 min-w-0 whitespace-pre-wrap py-2.75 leading-5.25 [overflow-wrap:anywhere] [@container_assistant_(height<240px)]:max-h-16";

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
  /** What stands in the box before its button. */
  control?: ReactNode;
}

/**
 * The box the next request is typed into, with the control that sends it or stops
 * the running turn. It is one line high and grows with what is typed in it.
 */
export function RequestBox({
  name,
  text,
  onTextChange,
  onSend,
  onStop,
  onLeave,
  asksForKeyboard,
  control,
}: RequestBoxProps) {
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
    <div className={boxPlaceClasses}>
      <div
        className={cn(boxOutlineClasses, "flex items-end gap-2 p-1 pl-3.5 has-[textarea:focus]:outline-2 outline-ring")}
      >
        <div className="grid min-w-0 grow">
          <textarea
            ref={box}
            data-assistant-intent
            className={cn(
              boxTextClasses,
              "resize-none overflow-y-auto bg-transparent outline-none placeholder:whitespace-nowrap placeholder:text-muted-foreground"
            )}
            rows={1}
            value={text}
            onChange={(event) => onTextChange(event.target.value)}
            aria-label={label}
            placeholder={`${label}...`}
          />
          {/* Lies under the text with the same words, and so is as high as they are. The space keeps an empty last line. */}
          <div aria-hidden="true" className={cn(boxTextClasses, "invisible overflow-hidden")}>
            {`${text} `}
          </div>
        </div>
        {control}
        {onStop ? (
          <button
            type="button"
            data-assistant-stop
            onClick={onStop}
            aria-label="Stop"
            title="Stop"
            className={cn(roundButtonClasses, "bg-foreground text-background")}
          >
            <StopGlyph />
          </button>
        ) : (
          <button
            type="button"
            data-assistant-send
            onClick={onSend}
            disabled={text.trim().length === 0}
            aria-label="Send"
            title="Send"
            className={cn(roundButtonClasses, "bg-primary text-primary-foreground")}
          >
            <SendGlyph />
          </button>
        )}
      </div>
    </div>
  );
}
