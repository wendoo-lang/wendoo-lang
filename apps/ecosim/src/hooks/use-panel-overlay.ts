import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { PanelOpener } from "@/components/dashboard/panel-overlay";

/** The folded side panel as an overlay, from {@link usePanelOverlay}. */
export interface PanelOverlayState {
  /** What it was opened by, or undefined while it is closed. */
  openedBy: PanelOpener | undefined;
  /** Opens it for the person. */
  open: (by: PanelOpener) => void;
  /** Closes it for the person, and gives a keyboard it held back to what it was opened by. */
  close: () => void;
  /** Opens or closes it for the app, which leaves the keyboard alone. */
  set: (openedBy: PanelOpener | undefined) => void;
}

/**
 * Whether the folded side panel stands open as an overlay, and where the keyboard
 * goes with it. One that dims takes the keyboard, given by `takesKeyboard`. Set
 * the refs to the panel and, while they stand, to what opens it.
 */
export function usePanelOverlay(
  takesKeyboard: boolean,
  panelRef: RefObject<HTMLElement | null>,
  openersRef: RefObject<Partial<Record<PanelOpener, HTMLElement | null>>>
): PanelOverlayState {
  const [openedBy, set] = useState<PanelOpener | undefined>();
  const returnToRef = useRef<PanelOpener | undefined>(undefined);
  const close = useCallback(() => {
    returnToRef.current = openedBy;
    set(undefined);
  }, [openedBy]);

  // Done once what was behind the overlay is back in reach, or out of it.
  const isOpen = openedBy !== undefined;
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const active = document.activeElement;
    const isInPanel = panel?.contains(active) === true;
    if (isOpen) {
      // What held it in the panel can have gone with the other tab.
      if (takesKeyboard && !(isInPanel && active?.checkVisibility())) panel?.focus({ preventScroll: true });
      return;
    }
    const returnTo = returnToRef.current;
    returnToRef.current = undefined;
    if (returnTo === undefined) return;
    // The assistant's overlay leaves the rules in use, and what holds the keyboard there keeps it.
    if (isInPanel || active === null || active === document.body) {
      openersRef.current[returnTo]?.focus({ preventScroll: true });
    }
  }, [isOpen, takesKeyboard, panelRef, openersRef]);

  return { openedBy, open: set, close, set };
}

/**
 * Gives the keyboard back to the overlay of the side panel as documentation that was
 * opened from inside it closes: to what opened it, or else to the panel. What holds
 * the keyboard outside the documentation keeps it.
 */
export function useKeyboardBackFromDocs(
  isDocsOpen: boolean,
  isOverlayOpen: boolean,
  panelRef: RefObject<HTMLElement | null>
): void {
  const openedFromRef = useRef<HTMLElement | undefined>(undefined);
  const isOverlayOpenRef = useRef(isOverlayOpen);
  isOverlayOpenRef.current = isOverlayOpen;
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const active = document.activeElement;
    if (isDocsOpen) {
      const isFromPanel = isOverlayOpenRef.current && active instanceof HTMLElement && panel?.contains(active);
      openedFromRef.current = isFromPanel ? active : undefined;
      return;
    }
    const openedFrom = openedFromRef.current;
    openedFromRef.current = undefined;
    if (openedFrom === undefined || !isOverlayOpenRef.current) return;
    const isHeldElsewhere = active !== null && active !== document.body && active.closest("#docs-sidebar") === null;
    if (isHeldElsewhere) return;
    (openedFrom.checkVisibility() ? openedFrom : panel)?.focus({ preventScroll: true });
  }, [isDocsOpen, panelRef]);
}
