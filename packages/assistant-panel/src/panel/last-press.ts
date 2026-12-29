import { type RefObject, useEffect, useRef } from "react";

const kTextFieldSelector = "input, textarea, [contenteditable]";

/**
 * Whether the last press anywhere in the page was made by touch, with a finger or
 * a pen, starting from `isByTouch` for the press that brought the caller up. Keys
 * typed into a text field change nothing, since an on-screen keyboard sends them
 * too.
 */
export function useLastPressIsByTouch(isByTouch: boolean): RefObject<boolean> {
  const last = useRef(isByTouch);
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      last.current = event.pointerType !== "mouse";
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (!(event.target instanceof Element && event.target.matches(kTextFieldSelector))) last.current = false;
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, []);
  return last;
}
