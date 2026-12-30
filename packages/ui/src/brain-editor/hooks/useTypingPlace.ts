import { useEffect, useState } from "react";
import { useOnScreenKeyboard } from "../../ui/use-on-screen-keyboard";
import { isTextField, kSidePanelRegionId } from "../side-panel";
import type { SplitFacts } from "../split";

/** Whose text field `element` is: the side panel's or the rest of the editor's. Undefined for anything else. */
function placeOf(element: EventTarget | null): SplitFacts["keyboardIsFor"] {
  if (!(element instanceof Element) || !isTextField(element)) return undefined;
  return element.closest(`#${kSidePanelRegionId}`) === null ? "rest" : "panel";
}

/**
 * Whose text field in `editor` an on-screen keyboard is up for. It follows the
 * field and the keyboard, so letting either go ends it.
 */
export function useTypingPlace(editor: HTMLElement | null): SplitFacts["keyboardIsFor"] {
  const [field, setField] = useState<SplitFacts["keyboardIsFor"]>();
  const keyboardIsUp = useOnScreenKeyboard();
  useEffect(() => {
    if (editor === null) return;
    const handleFocusIn = ({ target }: FocusEvent) => setField(placeOf(target));
    const handleFocusOut = ({ relatedTarget }: FocusEvent) => setField(placeOf(relatedTarget));
    setField(editor.contains(document.activeElement) ? placeOf(document.activeElement) : undefined);
    editor.addEventListener("focusin", handleFocusIn);
    editor.addEventListener("focusout", handleFocusOut);
    return () => {
      editor.removeEventListener("focusin", handleFocusIn);
      editor.removeEventListener("focusout", handleFocusOut);
    };
  }, [editor]);
  return keyboardIsUp ? field : undefined;
}
