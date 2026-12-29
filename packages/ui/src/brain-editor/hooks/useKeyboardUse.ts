import { type RefObject, useLayoutEffect } from "react";

/**
 * Attribute an element carries while the person is using the keyboard, valued
 * empty. The ring that shows where the keyboard is ("Keyboard ring" in `ui.css`)
 * is painted inside such an element alone.
 */
export const kKeyboardUseAttribute = "data-keyboard-use";

/** The keys that only modify another, which on their own are part of a press as often as of a chord. */
const kModifierKeys: readonly string[] = ["Shift", "Control", "Alt", "Meta"];

/**
 * Keep {@link kKeyboardUseAttribute} on the element of `ref` for as long as the
 * last input was a key, anywhere in the document. A press ends it. As the element
 * mounts, it follows whether what holds the keyboard was reached by a key.
 */
export function useKeyboardUse(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const show = (isInUse: boolean) => ref.current?.toggleAttribute(kKeyboardUseAttribute, isInUse);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!kModifierKeys.includes(event.key)) show(true);
    };
    const handlePointerDown = () => show(false);
    show(document.activeElement?.matches(":focus-visible") === true);
    document.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [ref]);
}
