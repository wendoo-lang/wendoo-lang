import { useLayoutEffect, useState, useSyncExternalStore } from "react";

/**
 * How the window holds the brain editor, or the area a host gives it in place of
 * the window. In a `roomy` window the editor is a dialog with a margin around it.
 * In a `narrow` one, below the `sm` breakpoint, and in a `low` one, a phone held
 * sideways above all, it fills the window. One both narrow and low is `low`. The
 * soft keyboard changes none of this.
 */
export type EditorWindow = "roomy" | "narrow" | "low";

/**
 * Where an open side panel stands: `beside` the rules, `below` them in a split the
 * person moves, or `in-rules-place`, where the editor shows either the one or the
 * other.
 */
export type SidePanelPlace = "beside" | "below" | "in-rules-place";

/** The shape the brain editor stands in. */
export interface EditorShape {
  readonly window: EditorWindow;
  /** Where the side panel stands while it is open. */
  readonly sidePanelPlace: SidePanelPlace;
}

const kLowQuery = "(height < 560px)";
const kNarrowQuery = "(width < 40rem)";
/** A window with room for the rules and the side panel side by side. */
const kBesideQuery = "(width >= 64rem)";
/**
 * A window with room for the rules and the side panel one above the other: for the
 * rows above them, and for the least of each in `split.ts` with some to spare.
 */
const kBelowQuery = "(height >= 600px)";

function subscribe(onChange: () => void): () => void {
  const queries = [kLowQuery, kNarrowQuery, kBesideQuery, kBelowQuery].map((query) => window.matchMedia(query));
  for (const query of queries) query.addEventListener("change", onChange);
  return () => {
    for (const query of queries) query.removeEventListener("change", onChange);
  };
}

function readWindow(): EditorWindow {
  if (window.matchMedia(kLowQuery).matches) return "low";
  return window.matchMedia(kNarrowQuery).matches ? "narrow" : "roomy";
}

function readSidePanelPlace(): SidePanelPlace {
  if (window.matchMedia(kBesideQuery).matches) return "beside";
  return window.matchMedia(kBelowQuery).matches ? "below" : "in-rules-place";
}

/** A size in CSS pixels. */
interface AreaSize {
  readonly width: number;
  readonly height: number;
}

/** What an area of `size` is to the editor, by the limits a window has. */
export function areaWindow({ width, height }: AreaSize): EditorWindow {
  if (height < 560) return "low";
  return width < 640 ? "narrow" : "roomy";
}

/** Where an open side panel stands in an area of `size`, by the limits a window has. */
export function areaSidePanelPlace({ width, height }: AreaSize): SidePanelPlace {
  if (width >= 1024) return "beside";
  return height >= 600 ? "below" : "in-rules-place";
}

/** The shape for `area`, the element the editor stands in, or for the window where that is null. */
export function useEditorShape(area: HTMLElement | null): EditorShape {
  const browserWindow = useSyncExternalStore<EditorWindow>(subscribe, readWindow, () => "roomy");
  const windowPanelPlace = useSyncExternalStore<SidePanelPlace>(subscribe, readSidePanelPlace, () => "beside");
  const [areaAsWindow, setAreaAsWindow] = useState<EditorWindow>("roomy");
  const [areaPanelPlace, setAreaPanelPlace] = useState<SidePanelPlace>("beside");
  useLayoutEffect(() => {
    if (area === null) return;
    const measure = () => {
      const size = { width: area.offsetWidth, height: area.offsetHeight };
      setAreaAsWindow(areaWindow(size));
      setAreaPanelPlace(areaSidePanelPlace(size));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    // An observer answers a frame late, in which a panel at its old place would lose its scroll position.
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [area]);
  return area === null
    ? { window: browserWindow, sidePanelPlace: windowPanelPlace }
    : { window: areaAsWindow, sidePanelPlace: areaPanelPlace };
}
