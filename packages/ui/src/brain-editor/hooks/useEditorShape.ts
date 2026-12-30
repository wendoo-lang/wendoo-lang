import { useLayoutEffect, useState, useSyncExternalStore } from "react";

/**
 * How the window holds the brain editor. In a `roomy` one the editor is a dialog
 * with a margin around it. In a `narrow` one, below the `sm` breakpoint, and in a
 * `low` one, a phone held sideways above all, it fills the window. A window both
 * narrow and low is `low`. The soft keyboard changes none of this.
 */
export type EditorWindow = "roomy" | "narrow" | "low";

/**
 * Where an open side panel stands: `beside` the rules, `below` them, or
 * `in-rules-place`, where the editor shows either the one or the other.
 */
export type SidePanelPlace = "beside" | "below" | "in-rules-place";

/** The shape the brain editor stands in. */
export interface EditorShape {
  readonly window: EditorWindow;
  /** Whether the header and the footer each are one slim row, rather than the full toolbar and footer. */
  readonly isSlim: boolean;
  /** Where the side panel stands while it is open. */
  readonly sidePanelPlace: SidePanelPlace;
}

/**
 * The least width of the dialog, border and padding included, that the full
 * toolbar stands in on one row with names of an ordinary length, in CSS pixels.
 * Its buttons are 12 px wider under a coarse pointer.
 */
const kFullToolbarWidth = { fine: 916, coarse: 1024 } as const;

/** How much less is enough without the brain's name, which leaves the page's name some of its room. */
const kBrainNameWidth = 200;

/** What the close button at the end of the toolbar adds, the gap before it included. */
const kCloseButtonWidth = { fine: 52, coarse: 56 } as const;

/** What the full toolbar holds in an editor whose host changes it. */
export interface ToolbarContent {
  readonly withoutBrainName: boolean;
  readonly withCloseButton: boolean;
}

/** The least width of the dialog that the full toolbar stands in with `content`, in CSS pixels. */
export function fullToolbarWidth(pointer: "fine" | "coarse", content: ToolbarContent): number {
  return (
    kFullToolbarWidth[pointer] -
    (content.withoutBrainName ? kBrainNameWidth : 0) +
    (content.withCloseButton ? kCloseButtonWidth[pointer] : 0)
  );
}

const kLowQuery = "(height < 560px)";
const kNarrowQuery = "(width < 40rem)";
const kCoarseQuery = "(pointer: coarse)";
/** A window with room for the rules and the side panel side by side. */
const kBesideQuery = "(width >= 64rem)";
/**
 * A window with room for the rules and the side panel one above the other: the
 * rules then hold the tile picker with one whole rule above it.
 */
const kBelowQuery = "(width >= 40rem) and (height >= 880px)";

function subscribe(onChange: () => void): () => void {
  const queries = [kLowQuery, kNarrowQuery, kCoarseQuery, kBesideQuery, kBelowQuery].map((query) =>
    window.matchMedia(query)
  );
  for (const query of queries) query.addEventListener("change", onChange);
  return () => {
    for (const query of queries) query.removeEventListener("change", onChange);
  };
}

function readWindow(): EditorWindow {
  if (window.matchMedia(kLowQuery).matches) return "low";
  return window.matchMedia(kNarrowQuery).matches ? "narrow" : "roomy";
}

function readPointer(): keyof typeof kFullToolbarWidth {
  return window.matchMedia(kCoarseQuery).matches ? "coarse" : "fine";
}

function readSidePanelPlace(): SidePanelPlace {
  if (window.matchMedia(kBesideQuery).matches) return "beside";
  return window.matchMedia(kBelowQuery).matches ? "below" : "in-rules-place";
}

/**
 * The shape for the window and for the width of `dialog`, the editor's dialog
 * content, or null while none stands. Neither depends on the shape: `dialog`
 * takes its width from the window and the documentation panel alone. `toolbar` says
 * what the full toolbar would hold.
 */
export function useEditorShape(dialog: HTMLElement | null, toolbar: ToolbarContent): EditorShape {
  const window = useSyncExternalStore<EditorWindow>(subscribe, readWindow, () => "roomy");
  const pointer = useSyncExternalStore(subscribe, readPointer, () => "fine" as const);
  const sidePanelPlace = useSyncExternalStore<SidePanelPlace>(subscribe, readSidePanelPlace, () => "beside");
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    if (dialog === null) return;
    const measure = () => setWidth(dialog.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dialog);
    return () => observer.disconnect();
  }, [dialog]);
  return { window, isSlim: window !== "roomy" || width < fullToolbarWidth(pointer, toolbar), sidePanelPlace };
}
