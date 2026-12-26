import { type RefObject, useLayoutEffect, useRef } from "react";
import type { ProviderAccessState } from "./provider-access";
import { connectedText, removedText } from "./words";

/** What a surface showing the access is told once a change of it is drawn. */
export interface AccessChange {
  /** What to say of it to a person who cannot see it; empty when there is nothing to say. */
  readonly said: string;
  /** Whether the keyboard was in the surface, or on something that went away with the change. */
  readonly heldKeyboard: boolean;
}

/**
 * Calls `onChange` each time the access comes to stand as another `kind`, by
 * something done in the surface `root` holds, elsewhere in the page, or in
 * another tab.
 */
export function useAccessChange(
  kind: ProviderAccessState["kind"],
  root: RefObject<HTMLElement | null>,
  onChange: (change: AccessChange) => void
): void {
  const drawn = useRef(kind);
  const latest = useRef(onChange);
  latest.current = onChange;

  useLayoutEffect(() => {
    const before = drawn.current;
    if (before === kind) return;
    drawn.current = kind;
    const at = document.activeElement;
    latest.current({
      said: before === "ready" ? removedText : before === "setup" ? connectedText : "",
      heldKeyboard: at === null || at === document.body || root.current?.contains(at) === true,
    });
  }, [kind, root]);
}
