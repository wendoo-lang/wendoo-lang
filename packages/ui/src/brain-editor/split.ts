/**
 * The least height the rules and a side panel below them each keep, in CSS pixels:
 * one whole rule at its own size, and a panel with its title row, a few lines and a
 * box to type in.
 */
export const kSplitLeast = { rules: 140, panel: 200 } as const;

/** The share of the height a side panel below the rules opens with. */
export const kOpeningPanelShare = 0.5;

/** How far past an end a drag of the divider goes before one of the two gives way, in CSS pixels. */
const kPastEnd = 64;

/** How far an arrow key moves the divider, in CSS pixels. */
const kKeyStep = 24;

/** Custom property the box around the rules and the panel carries: the panel's share of the box, as a percentage. */
export const kPanelShareVar = "--side-panel-share";

/** `share` as {@link kPanelShareVar} holds it. */
export function panelShareValue(share: number): string {
  return `${share * 100}%`;
}

/** The height of the panel in the split, as a CSS length that keeps to {@link kSplitLeast} in any box. */
export const kPanelHeight = `clamp(${kSplitLeast.panel}px, var(${kPanelShareVar}), max(${kSplitLeast.panel}px, 100% - ${kSplitLeast.rules}px))`;

/**
 * How a panel below the rules stands: in the `split` with them, as its `title` row
 * alone, or as the `panel` that has the place of the rules too.
 */
export type SplitStand = "split" | "title" | "panel";

/** What the stand of a panel below the rules is decided from. */
export interface SplitFacts {
  /** Whose text field an on-screen keyboard is up for, in the panel or in the rest of the editor. Undefined with none up. */
  readonly keyboardIsFor: "panel" | "rest" | undefined;
  readonly pickerIsOpen: boolean;
  /** Whether the person gave the panel the whole place. */
  readonly isPanelAlone: boolean;
}

/** How an open panel below the rules stands. */
export function splitStand({ keyboardIsFor, pickerIsOpen, isPanelAlone }: SplitFacts): SplitStand {
  if (keyboardIsFor === "panel") return "panel";
  if (pickerIsOpen || keyboardIsFor === "rest") return "title";
  return isPanelAlone ? "panel" : "split";
}

/** The least and the most height of the panel in a box `boxHeight` high. */
function panelEnds(boxHeight: number): { readonly least: number; readonly most: number } {
  return { least: kSplitLeast.panel, most: Math.max(kSplitLeast.panel, boxHeight - kSplitLeast.rules) };
}

function shareWithin(boxHeight: number, panelHeight: number): number {
  const { least, most } = panelEnds(boxHeight);
  return Math.min(most, Math.max(least, panelHeight)) / boxHeight;
}

/** Where a drag of the divider has got to: how the panel stands there, with its share in the split. */
export type DraggedSplit =
  | { readonly stand: "split"; readonly share: number }
  | { readonly stand: "title" }
  | { readonly stand: "panel" };

/**
 * Where a drag that asks for a panel `panelHeight` high has got to, in a box
 * `boxHeight` high. It stops at each end, and well past one the part that would be
 * too small gives way.
 */
export function draggedSplit(boxHeight: number, panelHeight: number): DraggedSplit {
  const { least, most } = panelEnds(boxHeight);
  if (panelHeight < least - kPastEnd) return { stand: "title" };
  if (panelHeight > most + kPastEnd) return { stand: "panel" };
  return { stand: "split", share: shareWithin(boxHeight, panelHeight) };
}

/**
 * The panel's share after `key` on the divider, of a panel `panelHeight` high in a
 * box `boxHeight` high. The keys go as the divider does: up gives the panel more.
 * Undefined for a key that moves nothing.
 */
export function shareAfterKey(key: string, boxHeight: number, panelHeight: number): number | undefined {
  const { least, most } = panelEnds(boxHeight);
  switch (key) {
    case "ArrowUp":
      return panelHeight >= most ? undefined : shareWithin(boxHeight, panelHeight + kKeyStep);
    case "ArrowDown":
      return panelHeight <= least ? undefined : shareWithin(boxHeight, panelHeight - kKeyStep);
    case "Home":
      return shareWithin(boxHeight, most);
    case "End":
      return shareWithin(boxHeight, least);
    default:
      return undefined;
  }
}
