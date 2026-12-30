import { useSyncExternalStore } from "react";
import { keyboardInsetPx, readOcclusion } from "./keyboard-inset";

/**
 * The least height that counts as a keyboard, in CSS pixels. A browser's own bars,
 * and the row of keys a tablet shows for a hardware keyboard, cover less.
 */
const kLeastKeyboardPx = 100;

function subscribe(onChange: () => void): () => void {
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", onChange);
  viewport?.addEventListener("scroll", onChange);
  return () => {
    viewport?.removeEventListener("resize", onChange);
    viewport?.removeEventListener("scroll", onChange);
  };
}

function isUp(): boolean {
  const metrics = readOcclusion();
  return metrics !== undefined && keyboardInsetPx(metrics) >= kLeastKeyboardPx;
}

/** Whether an on-screen keyboard covers the bottom of the page. False where the browser does not tell. */
export function useOnScreenKeyboard(): boolean {
  return useSyncExternalStore(subscribe, isUp, () => false);
}
