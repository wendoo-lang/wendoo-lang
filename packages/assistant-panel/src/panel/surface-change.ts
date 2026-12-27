import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * Calls `onChange` each time `stands` comes to be another, by something done in
 * the surface `root` holds, elsewhere in the page, or in another tab. It is told
 * whether the keyboard was in the surface, or on something that went away with
 * the change.
 */
export function useChangeOfSurface(
  stands: string,
  root: RefObject<HTMLElement | null>,
  onChange: (heldKeyboard: boolean) => void
): void {
  const drawn = useRef(stands);
  const latest = useRef(onChange);
  latest.current = onChange;

  useLayoutEffect(() => {
    if (drawn.current === stands) return;
    drawn.current = stands;
    const at = document.activeElement;
    latest.current(at === null || at === document.body || root.current?.contains(at) === true);
  }, [stands, root]);
}
