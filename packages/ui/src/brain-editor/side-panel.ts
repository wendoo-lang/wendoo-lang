import { kSidePanelLayer } from "./editor-layers";
import { kEditorContentAttribute } from "./editor-return-focus";
import type { SidePanelPlace } from "./hooks/useEditorShape";
import { kPutAwayAttribute } from "./put-away";
import type { SplitStand } from "./split";

/** The id the editor's side region carries, which its toolbar toggle names as the region it controls. */
export const kSidePanelRegionId = "brain-editor-side-panel";

/** Whether the keyboard rests in the side region, which the editor then leaves it in. */
export function keyboardIsInSidePanel(): boolean {
  return document.activeElement?.closest(`#${kSidePanelRegionId}`) != null;
}

/**
 * Attribute a host puts on the element that holds the panel's content while it
 * stands outside the editor, valued empty. An editor whose side region comes while
 * it is open reads by it that the keyboard was in that content.
 */
export const kOutsidePanelAttribute = "data-brain-editor-outside-panel";

/** Whether the keyboard rests in what the host stands outside the editor in place of the side region. */
export function keyboardIsInOutsidePanel(): boolean {
  return document.activeElement?.closest(`[${kOutsidePanelAttribute}]`) != null;
}

/**
 * Whether the side region holds its content, given whether it stands open now
 * and whether it has stood open before. Content is put in on the first open and
 * kept from then on.
 */
export function standsSidePanelContent(isOpen: boolean, hasBeenOpened: boolean): boolean {
  return isOpen || hasBeenOpened;
}

/**
 * The accessible name the control toggling the side region carries, for a
 * region the host calls `label`. Falls back to a generic name when `label` is
 * absent or empty.
 */
export function sidePanelToggleLabel(label: string | undefined): string {
  return label ? `Toggle ${label}` : "Toggle side panel";
}

/**
 * The classes the box holding the rules and the side region carries, by where an
 * open region stands. With `isFlush` nothing stands between the two.
 */
export function sidePanelLayoutClasses(place: SidePanelPlace, isFlush = false): string {
  return `relative flex grow min-h-0 ${isFlush ? "" : "gap-2 sm:gap-3 "}${place === "beside" ? "flex-row" : "flex-col"}`;
}

/** What the region carries whatever it stands: its column, its own overflow, and its step. */
const regionClasses = `min-h-0 flex-col overflow-hidden ${kSidePanelLayer}`;

/** What an open region takes of the box it shares with the rules, by where it stands. */
const openRegionClasses: Record<Exclude<SidePanelPlace, "below">, string> = {
  beside: "flex shrink-0 grow-0 order-first w-80",
  "in-rules-place": "flex absolute inset-0",
};

/** What a region below the rules takes of that box, by how it stands. In the split its height is `kPanelHeight`. */
const belowRegionClasses: Record<SplitStand, string> = {
  split: "flex shrink-0 grow-0",
  title: "flex shrink-0 grow-0",
  panel: openRegionClasses["in-rules-place"],
};

/**
 * The classes the side region carries while it stands `isOpen` at `place`, one
 * below the rules as `stand` says. A closed region is laid out nowhere, so what it
 * holds takes no space, no pointer and no keyboard.
 */
export function sidePanelRegionClasses(isOpen: boolean, place: SidePanelPlace, stand: SplitStand = "split"): string {
  if (!isOpen) return `hidden ${regionClasses}`;
  return `${place === "below" ? belowRegionClasses[stand] : openRegionClasses[place]} ${regionClasses}`;
}

/**
 * Attribute the side region carries while it stands open in the rules' place,
 * valued empty. In a low editor `ui.css` puts the header and the footer away while
 * a text field in such a region holds the keyboard.
 */
export const kInRulesPlaceAttribute = "data-in-rules-place";

/**
 * Attribute the side region carries, valued empty, while an on-screen keyboard is up
 * for it below the rules. `ui.css` then puts the header and the footer away.
 */
export const kTakesEditorAttribute = "data-takes-editor";

/** Attribute the side region carries, valued empty, while its title row stands alone, which `ui.css` puts away as the tile picker searches. */
export const kTitleAloneAttribute = "data-side-panel-alone";

const kTextFieldSelector = "input, textarea, select, [contenteditable]";

/** Whether `element` is something that is typed in or chosen in with the keyboard. */
export function isTextField(element: Element): boolean {
  return element.matches(kTextFieldSelector);
}

/** The text field in `region` that holds the keyboard, or undefined. */
function heldField(region: Element): HTMLElement | undefined {
  const active = document.activeElement;
  return active instanceof HTMLElement && region.contains(active) && isTextField(active) ? active : undefined;
}

/** Whether anything of the editor around `region` is put away, which leaving a text field may bring back. */
function somethingIsPutAway(region: Element): boolean {
  const marked = region.closest(`[${kEditorContentAttribute}]`)?.querySelectorAll(`[${kPutAwayAttribute}]`) ?? [];
  return [...marked].some((element) => element.getClientRects().length === 0);
}

/**
 * Keep the keyboard in the text field of `region` that holds it, as a press goes
 * down elsewhere in the region while something is put away for it, and answer
 * whether it did. Leaving the field brings that back, which would move what is
 * pressed from under the finger before it is let go.
 */
function keepFieldDuringPress(region: HTMLElement, event: MouseEvent): boolean {
  const { target } = event;
  if (heldField(region) === undefined || !(target instanceof Element)) return false;
  if (target.closest(kTextFieldSelector) !== null || !somethingIsPutAway(region)) return false;
  event.preventDefault();
  return true;
}

/** Give the keyboard to what was pressed in `region`, or to what stands around it. */
function leaveFieldAfterPress(region: HTMLElement, { target }: MouseEvent): void {
  if (!(target instanceof Element)) return;
  const holder = target.closest<HTMLElement>("button:enabled, a[href], summary, [tabindex]");
  if (holder !== null && region.contains(holder)) holder.focus({ preventScroll: true });
  else heldField(region)?.blur();
}

/**
 * Have a press in `region` take the keyboard from a text field there only as it
 * ends, while something is put away for the field. It listens on the element, so it
 * hears a press on content rendered from elsewhere in React's tree too. Returns the
 * way to stop.
 */
export function settlePresses(region: HTMLElement): () => void {
  let isKept = false;
  const handleMouseDown = (event: MouseEvent) => {
    isKept = keepFieldDuringPress(region, event);
  };
  const handleClick = (event: MouseEvent) => {
    if (isKept) leaveFieldAfterPress(region, event);
    isKept = false;
  };
  region.addEventListener("mousedown", handleMouseDown);
  region.addEventListener("click", handleClick);
  return () => {
    region.removeEventListener("mousedown", handleMouseDown);
    region.removeEventListener("click", handleClick);
  };
}
