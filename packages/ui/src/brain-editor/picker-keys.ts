import { type RuleMoveDirection, ruleMoveDirectionForKey } from "./page-grid-model";

/** One key pressed while the keyboard is in the tile picker. */
export interface PickerPress {
  /** The key, spelled as a `KeyboardEvent` spells it. */
  readonly key: string;
  /** What holds the keyboard: the dial, the search box, or any button of the picker. */
  readonly on: "dial" | "search" | "button";
  /** True while Meta or Control is held to give a command, which AltGr does not. */
  readonly withCommand: boolean;
  /** True while Shift or Alt is held. Read as not held when omitted. */
  readonly withShiftOrAlt?: boolean;
  /** True for a press the held key repeats. Read as a first press when omitted. */
  readonly isRepeat?: boolean;
}

/** What the picker stands at when a key is pressed. Tiles are counted over the dial's whole list. */
export interface PickerFacts {
  readonly searchIsOpen: boolean;
  /** The tile the keyboard ring stands on, or undefined while a turn by hand has dropped the ring. */
  readonly ringed: number | undefined;
  /** The first whole tile in view, or undefined on a dial holding none. */
  readonly firstWholeTile: number | undefined;
  readonly tileCount: number;
  /** The first tile of each part of the list, in order: the suggestions, then each group. */
  readonly partStarts: readonly number[];
  /** Whether a placed tile is marked, for Delete to take out. */
  readonly tileIsMarked: boolean;
}

/**
 * What a key asks of the picker. `ring` stands the keyboard ring on a tile, and
 * with a `part` turns the dial so that part starts at the left. `other-side` arms
 * the end of the rule's other side. `none` is a key of the picker's own that has
 * nothing to do where it is pressed.
 */
export type PickerEffect =
  | { readonly kind: "ring"; readonly index: number; readonly part?: number }
  | { readonly kind: "place"; readonly index: number }
  | { readonly kind: "other-side" }
  | { readonly kind: "open-search" }
  | { readonly kind: "close-search" }
  | { readonly kind: "delete-tile" }
  | { readonly kind: "move-rule"; readonly direction: RuleMoveDirection }
  | { readonly kind: "close" }
  | { readonly kind: "none" };

const none: PickerEffect = { kind: "none" };

/** The ring on `index`, or nothing to do where the dial holds no such tile. */
function ring(index: number | undefined): PickerEffect {
  return index === undefined ? none : { kind: "ring", index };
}

/** True for a key that enters text: a character, or a key that begins composing one. */
function entersText(key: string): boolean {
  return key.length === 1 || key === "Dead" || key === "Process";
}

/** The ring one tile along the list, which stops at both ends. */
function stepAlong(step: 1 | -1, { ringed, firstWholeTile, tileCount }: PickerFacts): PickerEffect {
  if (ringed === undefined) return ring(firstWholeTile);
  const next = ringed + step;
  return next < 0 || next >= tileCount ? none : ring(next);
}

/** The ring on the first tile of the next or the previous part, which stops at both ends. */
function stepPart(step: 1 | -1, { ringed, firstWholeTile, partStarts, searchIsOpen }: PickerFacts): PickerEffect {
  const from = ringed ?? firstWholeTile;
  if (from === undefined || searchIsOpen) return none;
  const part = partStarts.filter((start) => start <= from).length - 1 + step;
  const index = partStarts[part];
  return index === undefined ? none : { kind: "ring", index, part };
}

/**
 * What `press` asks of the picker, or undefined for a key that is left to
 * whatever holds the keyboard: the search box's own text editing, a button's
 * Enter and Space, Tab, and every command chord but the arrows. Keep every other
 * press from the browser, except the one `open-search` answers, whose character
 * the search box then takes. The keys are listed in `docs/devs/dial-picker.md`.
 */
export function pickerKeyEffect(press: PickerPress, facts: PickerFacts): PickerEffect | undefined {
  const { key, on } = press;
  if (press.withCommand) {
    const direction = ruleMoveDirectionForKey(key);
    return direction && { kind: "move-rule", direction };
  }
  if (on === "button" && (key === "Enter" || key === " ")) return undefined;
  switch (key) {
    case "ArrowLeft":
    case "ArrowRight":
      return press.withShiftOrAlt ? undefined : stepAlong(key === "ArrowRight" ? 1 : -1, facts);
    case "ArrowUp":
    case "ArrowDown":
      return press.withShiftOrAlt ? undefined : stepPart(key === "ArrowDown" ? 1 : -1, facts);
    case "Enter":
      if (press.isRepeat) return none;
      return facts.ringed === undefined ? ring(facts.firstWholeTile) : { kind: "place", index: facts.ringed };
    case " ":
      if (on === "search") return undefined;
      return press.isRepeat ? none : { kind: "other-side" };
    case "Escape":
      return { kind: facts.searchIsOpen ? "close-search" : "close" };
    case "Delete":
    case "Backspace":
      if (facts.searchIsOpen) return undefined;
      return facts.tileIsMarked && !press.isRepeat ? { kind: "delete-tile" } : none;
    default:
      return on !== "search" && entersText(key) ? { kind: "open-search" } : undefined;
  }
}
