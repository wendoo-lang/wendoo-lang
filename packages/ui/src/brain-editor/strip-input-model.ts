import {
  decideStripEscape,
  isStripFilterTypingKey,
  moveStripCursorAlongChips,
  moveStripCursorBetweenRows,
  type StripCandidate,
  type StripCellGeometry,
  type StripCursor,
  type StripFocusTarget,
  type StripHighlightMode,
  type StripOption,
  tileDefersToCreateDialog,
} from "./candidate-strip-model";
import type { PlacedTile, TileGap } from "./edit-point";
import type { EditorMode } from "./editor-mode";
import { type RuleMoveDirection, ruleMoveDirectionForKey } from "./page-grid-model";
import type { StripCommand } from "./strip-commands";

/** The strip's input state: the filter text and where the keyboard's cursor stands over the offering. */
export interface StripInputState {
  /** The text the filter box holds. */
  readonly filter: string;
  /** The cell of the offering's grid the cursor stands on, or undefined when it stands on none. */
  readonly cursor: StripCursor | undefined;
  /** Which element the highlight is anchored on. */
  readonly highlightMode: StripHighlightMode;
}

/** Which way an arrow key steps. */
export type StripArrowDirection = "up" | "down" | "left" | "right";

/**
 * Which of the strip's keyboard surfaces a keystroke arrived from: the filter
 * box, the listbox of the band whose chips are being browsed, or the strip's
 * close button.
 */
export type StripKeySurface = "filter" | "band" | "close";

/**
 * One input the strip interprets: a key on a named surface, the filter box's
 * own content change (`text`), a chip tapped or dropped, a removal asked for,
 * or the keyboard leaving the element the highlight was anchored on
 * (`focus-lost`, whose `leftStrip` says the keyboard went outside the strip
 * altogether, which closes it). Every token is raw input, so
 * {@link reduceStripInput} is the only place that decides what it means. The
 * vocabulary is listed in `docs/devs/candidate-strip.md`.
 */
export type StripInputToken =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "escape" }
  | { readonly kind: "printable" }
  | { readonly kind: "delete-tile"; readonly tile: PlacedTile }
  | { readonly kind: "candidate-tapped"; readonly candidate: StripCandidate }
  | { readonly kind: "enter"; readonly from: "filter" | "band" }
  | { readonly kind: "backspace"; readonly from: "filter" | "band" | "heading" }
  | { readonly kind: "arrow"; readonly direction: StripArrowDirection; readonly from: StripKeySurface }
  | { readonly kind: "move-rule"; readonly direction: RuleMoveDirection }
  | { readonly kind: "heading-arrow"; readonly direction: StripArrowDirection; readonly sectionKey: string }
  | { readonly kind: "focus-lost"; readonly leftStrip: boolean };

/**
 * What the strip asks its driver to do, carried out in the order listed. Every
 * member is a description; the model performs none of it. `consume-key` keeps
 * the keystroke from the browser; `delete-tile` takes a placed tile out and
 * `arm-gap` arms the picker beside the gap it left; `close-strip` closes the strip
 * placing nothing; the rest set the filter text, the cursor, the accordion and
 * the keyboard's place, place a tile, run a command, announce a placement, or
 * step the armed rule. The vocabulary is listed in `docs/devs/candidate-strip.md`.
 */
export type StripInputEffect =
  | { readonly kind: "consume-key" }
  | { readonly kind: "set-filter"; readonly text: string }
  | { readonly kind: "highlight"; readonly cursor: StripCursor | undefined; readonly mode: StripHighlightMode }
  | { readonly kind: "open-section"; readonly sectionKey: string }
  | { readonly kind: "close-section"; readonly sectionKey: string }
  | { readonly kind: "place-tile"; readonly candidate: StripCandidate }
  | { readonly kind: "run-command"; readonly command: StripCommand }
  | { readonly kind: "announce-placement"; readonly label: string }
  | {
      readonly kind: "move-focus";
      /** Where the keyboard goes. */
      readonly target: StripFocusTarget;
      /** True when the move must leave the scroll position where it is. */
      readonly keepScroll: boolean;
    }
  | { readonly kind: "delete-tile"; readonly tile: PlacedTile }
  | { readonly kind: "arm-gap"; readonly gap: TileGap }
  | { readonly kind: "close-strip" }
  | { readonly kind: "move-rule"; readonly direction: RuleMoveDirection };

/**
 * What the strip reads about the offering. Every field is read at the moment
 * the token arrives, so a token dispatched after a placement carries the facts
 * that placement produced.
 */
export interface StripInputFacts {
  /** The candidate the cursor stands on, or the lead chip while it stands on none; undefined on no chip. */
  readonly highlightedCandidate: StripCandidate | undefined;
  /** The command the cursor stands on, or undefined when it stands on no command chip. */
  readonly highlightedCommand: StripCommand | undefined;
  /**
   * The cell the offering already draws the highlight on while the cursor stands
   * on none: the chip of the lead candidate. Undefined when the offering draws no
   * highlight of its own.
   */
  readonly leadCursor: StripCursor | undefined;
  /** Every rendered chip, in the order the cursor walks them. */
  readonly options: readonly StripOption[];
  /** Where every cell of the offering's grid sits: its chips and its group headings. */
  readonly cellGeometry: readonly StripCellGeometry[];
}

/** The state the strip moves to for one token, and what it asks its driver to do. */
export interface StripInputOutcome {
  readonly state: StripInputState;
  readonly effects: readonly StripInputEffect[];
}

const filterFocus: StripFocusTarget = { kind: "input" };

/** The direction an arrow key steps, or undefined for every other key. */
function arrowDirection(key: string): StripArrowDirection | undefined {
  if (key === "ArrowDown") return "down";
  if (key === "ArrowUp") return "up";
  if (key === "ArrowRight") return "right";
  if (key === "ArrowLeft") return "left";
  return undefined;
}

/**
 * The token a press of `key` on `surface` means, or undefined when the key is
 * the browser's or the panel's: every character the filter box types for
 * itself, Space included, its editing keys but Backspace, Tab, Escape off the
 * box, and every key the close button does not steer the cursor with.
 *
 * `withCommand` is true while Meta or Control is held, which steps the armed
 * rule on the arrows and makes Enter the browser's, so the chord places nothing.
 */
export function stripTokenForKey(
  key: string,
  surface: StripKeySurface,
  withCommand: boolean
): StripInputToken | undefined {
  if (withCommand) {
    const move = ruleMoveDirectionForKey(key);
    if (move !== undefined) return { kind: "move-rule", direction: move };
    if (key === "Enter") return undefined;
  }
  const direction = arrowDirection(key);
  if (direction !== undefined) return { kind: "arrow", direction, from: surface };
  if (surface === "close") return undefined;
  if (key === "Escape") return surface === "filter" ? { kind: "escape" } : undefined;
  if (key === "Enter") return { kind: "enter", from: surface };
  if (key === "Backspace") return { kind: "backspace", from: surface };
  if (surface === "band") return isStripFilterTypingKey(key) ? { kind: "printable" } : undefined;
  return undefined;
}

/**
 * The token a press of `key` on the accordion heading of `sectionKey` means, or
 * undefined when the key is the heading button's own: Enter and every key that
 * neither steers the offering nor edits the filter text. All four arrows reach
 * the offering here; the keys that type hand the keyboard back to the filter
 * box.
 */
export function stripHeadingToken(key: string, sectionKey: string): StripInputToken | undefined {
  const direction = arrowDirection(key);
  if (direction !== undefined) return { kind: "heading-arrow", direction, sectionKey };
  if (key === "Backspace") return { kind: "backspace", from: "heading" };
  return isStripFilterTypingKey(key) ? { kind: "printable" } : undefined;
}

/**
 * The token a press of `key` means in the filter box while it is hidden, or
 * undefined when the press means nothing there.
 *
 * Delete yields a `delete-tile` token taking out `marked`, the marked tile, and
 * so does Backspace while the box holds no text, `filter` being what it holds.
 * A press the held key repeats (`isRepeat`), every other key, a `mode` other than `tray-armed`, and a `marked` of
 * undefined -- what an empty side carries -- each yield undefined.
 */
export function stripTrayToken(
  key: string,
  mode: EditorMode,
  marked: PlacedTile | undefined,
  filter: string,
  isRepeat = false
): StripInputToken | undefined {
  if (isRepeat || mode !== "tray-armed" || marked === undefined) return undefined;
  const removes = key === "Delete" || (key === "Backspace" && filter === "");
  return removes ? { kind: "delete-tile", tile: marked } : undefined;
}

/**
 * The `inputmode` the filter box carries in `mode`: `text` while the box is
 * shown, which is exactly `tray-filtering`, so an on-screen keyboard rises over
 * it, and `none` in every other mode, where the box takes what a physical
 * keyboard types but asks for no on-screen one.
 */
export function filterBoxInputMode(mode: EditorMode): "text" | "none" {
  return mode === "tray-filtering" ? "text" : "none";
}

/** True when `effects` asks the driver to keep the keystroke from the browser. */
export function consumesKey(effects: readonly StripInputEffect[]): boolean {
  return effects.some((effect) => effect.kind === "consume-key");
}

/** The step an arrow direction takes along a sequence or between rows. */
function arrowStep(direction: StripArrowDirection): 1 | -1 {
  return direction === "down" || direction === "right" ? 1 : -1;
}

/** True when the direction steps between the wrapped rows the chips are drawn in. */
function isRowDirection(direction: StripArrowDirection): direction is "up" | "down" {
  return direction === "up" || direction === "down";
}

/** The outcome that leaves the strip as it stands and lets the browser have the keystroke. */
function inert(state: StripInputState): StripInputOutcome {
  return { state, effects: [] };
}

/**
 * Stand the cursor at `cursor` anchored per `mode`, keeping the keyboard with
 * the filter box while typing. A cursor on a heading always anchors on that
 * heading, which holds the keyboard itself. An undefined `cursor` leaves the
 * strip as it stands, which is what a grid with no cell in the asked-for
 * direction returns.
 */
function moveHighlight(
  state: StripInputState,
  cursor: StripCursor | undefined,
  mode: StripHighlightMode
): StripInputOutcome {
  if (cursor === undefined) return inert(state);
  const anchored: StripHighlightMode = cursor.kind === "heading" ? "browsing" : mode;
  const effects: StripInputEffect[] = [{ kind: "highlight", cursor, mode: anchored }];
  if (anchored === "typing") effects.push({ kind: "move-focus", target: filterFocus, keepScroll: false });
  effects.push({ kind: "consume-key" });
  return { state: { ...state, cursor, highlightMode: anchored }, effects };
}

/**
 * Place `candidate`: the filter text and the highlight begin again in the
 * filter box, which takes the keyboard back. A candidate that opens a create
 * dialog is handed on the same way, and placing it opens that dialog, which
 * takes the keyboard instead.
 */
function placeCandidate(state: StripInputState, candidate: StripCandidate): StripInputOutcome {
  const placed: StripInputState = { ...state, filter: "", cursor: undefined, highlightMode: "typing" };
  if (tileDefersToCreateDialog(candidate.tileDef)) {
    return {
      state: placed,
      effects: [
        { kind: "consume-key" },
        { kind: "place-tile", candidate },
        { kind: "highlight", cursor: undefined, mode: "typing" },
      ],
    };
  }
  return {
    state: placed,
    effects: [
      { kind: "consume-key" },
      { kind: "place-tile", candidate },
      { kind: "announce-placement", label: candidate.label },
      { kind: "highlight", cursor: undefined, mode: "typing" },
      { kind: "move-focus", target: filterFocus, keepScroll: true },
    ],
  };
}

/** Make the filter text `text`, with the highlight back in the filter box. */
function retypeFilter(state: StripInputState, text: string, leading: readonly StripInputEffect[]): StripInputOutcome {
  return {
    state: { ...state, filter: text, cursor: undefined, highlightMode: "typing" },
    effects: [...leading, { kind: "set-filter", text }, { kind: "highlight", cursor: undefined, mode: "typing" }],
  };
}

/**
 * Backspace's outcome: from the filter box the key is the box's own edit of
 * its text; from a chip or a heading, which carry no text cursor, the text is
 * shortened here and the keyboard goes back to the box.
 */
function reduceBackspace(state: StripInputState, from: "filter" | "band" | "heading"): StripInputOutcome {
  if (from === "filter") return inert(state);
  return retypeFilter(state, state.filter.slice(0, -1), [
    { kind: "move-focus", target: filterFocus, keepScroll: false },
    { kind: "consume-key" },
  ]);
}

/**
 * Release the cursor: it stands on no cell afterwards and anchors on the filter
 * box. The keyboard, the rule's tiles and the filter text are all left as they
 * stand.
 */
function releaseHighlight(state: StripInputState): StripInputOutcome {
  return {
    state: { ...state, cursor: undefined, highlightMode: "typing" },
    effects: [{ kind: "highlight", cursor: undefined, mode: "typing" }],
  };
}

/** Leave the offering: the cursor is released and the keyboard goes back to the filter box. */
function leaveOffering(state: StripInputState): StripInputOutcome {
  const released = releaseHighlight(state);
  return {
    state: released.state,
    effects: [
      { kind: "consume-key" },
      ...released.effects,
      { kind: "move-focus", target: filterFocus, keepScroll: false },
    ],
  };
}

/**
 * A vertical arrow's outcome: one step of the cursor between the grid's rows,
 * which nothing wraps. A cursor standing on no cell steps from
 * `facts.leadCursor`, the cell the offering already draws highlighted, so one
 * press moves the highlight one row off it. Stepping up off the grid's first row
 * leaves the offering, releasing the cursor and returning the keyboard to the
 * filter box; stepping down off its last row keeps the key and stands the
 * cursor where it is. A step from the lead reaching no row leaves the key to
 * the box, where the cursor stands on no cell still.
 */
function reduceRowArrow(
  state: StripInputState,
  facts: StripInputFacts,
  direction: "up" | "down",
  cursor: StripCursor | undefined
): StripInputOutcome {
  const stepped = moveStripCursorBetweenRows(facts.cellGeometry, cursor ?? facts.leadCursor, arrowStep(direction));
  if (stepped !== undefined) return moveHighlight(state, stepped, state.highlightMode);
  if (cursor === undefined) return inert(state);
  if (direction === "up") return leaveOffering(state);
  return { state, effects: [{ kind: "consume-key" }] };
}

/**
 * An arrow key's outcome: a step of the cursor across the offering's grid. A
 * horizontal step made while the cursor stands on no chip starts from
 * `facts.leadCursor`, the chip the offering already draws highlighted, exactly
 * as a vertical step does; a step from the lead reaching no chip leaves the key
 * to the box, where the cursor stands on no cell still. A horizontal step off
 * either end of the chip sequence keeps the key and stands the cursor where it
 * is.
 */
function reduceArrow(
  state: StripInputState,
  facts: StripInputFacts,
  direction: StripArrowDirection,
  from: StripKeySurface
): StripInputOutcome {
  if (isRowDirection(direction)) return reduceRowArrow(state, facts, direction, state.cursor);
  if (from === "close") return inert(state);
  const stepped = moveStripCursorAlongChips(facts.options, state.cursor ?? facts.leadCursor, arrowStep(direction));
  if (stepped !== undefined) return moveHighlight(state, stepped, state.highlightMode);
  if (state.cursor === undefined) return inert(state);
  return { state, effects: [{ kind: "consume-key" }] };
}

/**
 * An accordion heading arrow's outcome, taken from that heading whether or not
 * the cursor already stood on it: up and down are the ordinary steps between the
 * grid's rows, taken from the heading's own row, and right and left open and
 * close the section the heading names.
 */
function reduceHeadingArrow(
  state: StripInputState,
  facts: StripInputFacts,
  direction: StripArrowDirection,
  sectionKey: string
): StripInputOutcome {
  if (isRowDirection(direction)) return reduceRowArrow(state, facts, direction, { kind: "heading", sectionKey });
  const toggled: StripInputEffect =
    direction === "right" ? { kind: "open-section", sectionKey } : { kind: "close-section", sectionKey };
  return { state, effects: [{ kind: "consume-key" }, toggled] };
}

/**
 * What the strip does with one input. `state` is where the strip stands, the
 * token says what arrived and where from, and `facts` says what the offering
 * reads at that moment. Returns the outcome: the state the strip stands in
 * next, and the effects its driver carries out, in the order they are listed.
 * The keys and cursor this serves are described in
 * `docs/devs/candidate-strip.md`.
 */
export function reduceStripInput(
  state: StripInputState,
  token: StripInputToken,
  facts: StripInputFacts
): StripInputOutcome {
  switch (token.kind) {
    case "text":
      return retypeFilter(state, token.text, []);
    case "escape":
      if (decideStripEscape(state.filter) === "clear-filter") {
        return retypeFilter(state, "", [{ kind: "consume-key" }]);
      }
      return { state, effects: [{ kind: "consume-key" }, { kind: "close-strip" }] };
    case "backspace":
      return reduceBackspace(state, token.from);
    case "enter":
      if (facts.highlightedCommand !== undefined) {
        return {
          state,
          effects: [{ kind: "consume-key" }, { kind: "run-command", command: facts.highlightedCommand }],
        };
      }
      if (facts.highlightedCandidate !== undefined) return placeCandidate(state, facts.highlightedCandidate);
      return inert(state);
    case "candidate-tapped":
      return placeCandidate(state, token.candidate);
    case "printable": {
      // A heading anchors the cursor on itself, so the cursor comes away with the keyboard.
      const kept = state.cursor?.kind === "heading" ? undefined : state.cursor;
      return {
        state: { ...state, cursor: kept, highlightMode: "typing" },
        effects: [
          { kind: "move-focus", target: filterFocus, keepScroll: false },
          { kind: "highlight", cursor: kept, mode: "typing" },
        ],
      };
    }
    case "arrow":
      return reduceArrow(state, facts, token.direction, token.from);
    case "move-rule":
      return { state, effects: [{ kind: "consume-key" }, { kind: "move-rule", direction: token.direction }] };
    case "delete-tile":
      return {
        state,
        effects: [
          { kind: "consume-key" },
          { kind: "delete-tile", tile: token.tile },
          { kind: "arm-gap", gap: { side: token.tile.side, tileIndex: token.tile.tileIndex } },
        ],
      };
    case "heading-arrow":
      return reduceHeadingArrow(state, facts, token.direction, token.sectionKey);
    case "focus-lost": {
      const released =
        state.cursor === undefined && state.highlightMode === "typing" ? inert(state) : releaseHighlight(state);
      if (!token.leftStrip) return released;
      return { state: released.state, effects: [...released.effects, { kind: "close-strip" }] };
    }
  }
}
