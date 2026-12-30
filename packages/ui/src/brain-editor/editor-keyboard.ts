import { useEffect } from "react";
import { kEditorContentAttribute } from "./editor-return-focus";
import { kEditorPopupAttribute } from "./rule-elements";

/**
 * Attribute the editor carries, valued empty, from a press outside it until the
 * keyboard or a press comes back to it. An editor that is not modal reads by it
 * that a keyboard held by nothing was not lost by the editor itself.
 */
export const kPressedOutsideAttribute = "data-pressed-outside";

/**
 * Where the keyboard is, as the editor sees it: in the editor, in a menu or a
 * dialog opened from it, in anything else of the page, or lost by the editor and
 * held by `nothing`. A press on empty ground of the page takes the keyboard
 * `outside`, though nothing there holds it.
 */
export type KeyboardPlace = "editor" | "popup" | "outside" | "nothing";

/** Where the keyboard is now. */
export function keyboardPlace(doc: Document = document): KeyboardPlace {
  const active = doc.activeElement;
  if (active === null || active === doc.body) {
    return doc.querySelector(`[${kPressedOutsideAttribute}]`) === null ? "nothing" : "outside";
  }
  if (active.closest(`[${kEditorContentAttribute}]`) !== null) return "editor";
  return active.closest(`[${kEditorPopupAttribute}]`) === null ? "outside" : "popup";
}

/**
 * Keep the keyboard of an editor that is not modal from getting lost: where what
 * held it in `editor`, or a popup of its that held it, is removed, `editor` itself
 * takes it. It also keeps
 * {@link kPressedOutsideAttribute}. Pass null while the editor is modal, or while
 * none stands.
 */
export function useKeyboardKept(editor: HTMLElement | null): void {
  useEffect(() => {
    if (editor === null) return;
    const isOfEditor = (target: EventTarget | null) =>
      target instanceof Element && (editor.contains(target) || target.closest(`[${kEditorPopupAttribute}]`) !== null);
    let isHeld = isOfEditor(document.activeElement);
    const handleFocusIn = ({ target }: FocusEvent) => {
      isHeld = isOfEditor(target);
      if (isHeld) editor.removeAttribute(kPressedOutsideAttribute);
    };
    const handlePointerDown = ({ target }: PointerEvent) => {
      editor.toggleAttribute(kPressedOutsideAttribute, !isOfEditor(target));
    };
    const isLost = () =>
      isHeld && document.activeElement === document.body && !editor.hasAttribute(kPressedOutsideAttribute);
    const take = () => {
      if (isLost()) editor.focus({ preventScroll: true });
    };
    const lostSome = (mutations: MutationRecord[]) => mutations.some(({ removedNodes }) => removedNodes.length > 0);
    const observer = new MutationObserver((mutations) => {
      if (lostSome(mutations)) take();
    });
    // A popup stands in the body, and places the keyboard itself on a delay as it goes.
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const popupObserver = new MutationObserver((mutations) => {
      if (!lostSome(mutations) || !isLost()) return;
      clearTimeout(waiting);
      waiting = setTimeout(take);
    });
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("pointerdown", handlePointerDown, true);
    observer.observe(editor, { childList: true, subtree: true });
    popupObserver.observe(document.body, { childList: true });
    return () => {
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      observer.disconnect();
      popupObserver.disconnect();
      clearTimeout(waiting);
      editor.removeAttribute(kPressedOutsideAttribute);
    };
  }, [editor]);
}
