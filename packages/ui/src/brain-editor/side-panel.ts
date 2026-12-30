import { kSidePanelLayer } from "./editor-layers";
import { kEditorContentAttribute } from "./editor-return-focus";
import type { SidePanelPlace } from "./hooks/useEditorShape";
import { kPutAwayAttribute } from "./put-away";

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

/** The classes the box holding the rules and the side region carries, by where an open region stands. */
export function sidePanelLayoutClasses(place: SidePanelPlace): string {
  return `relative flex grow min-h-0 gap-2 sm:gap-3 ${place === "beside" ? "flex-row" : "flex-col"}`;
}

/** What the region carries whatever it stands: its column, its own overflow, and its step. */
const regionClasses = `min-h-0 flex-col overflow-hidden ${kSidePanelLayer}`;

/** What an open region takes of the box it shares with the rules, by where it stands. */
const openRegionClasses: Record<SidePanelPlace, string> = {
  beside: "flex shrink-0 grow-0 order-first w-80",
  below: "flex shrink-0 grow-0 basis-[45%]",
  "in-rules-place": "flex absolute inset-0",
};

/**
 * The classes the side region carries while it stands `isOpen` at `place`. A
 * closed region is laid out nowhere, so what it holds takes no space, no pointer
 * and no keyboard.
 */
export function sidePanelRegionClasses(isOpen: boolean, place: SidePanelPlace): string {
  return isOpen ? `${openRegionClasses[place]} ${regionClasses}` : `hidden ${regionClasses}`;
}

/**
 * Attribute the side region carries while it stands open in the rules' place,
 * valued empty. In a low editor `ui.css` puts the header and the footer away while
 * a text field in such a region holds the keyboard.
 */
export const kInRulesPlaceAttribute = "data-in-rules-place";

const kTextFieldSelector = "input, textarea, select, [contenteditable]";

/** The text field in `region` that holds the keyboard, or undefined. */
function heldField(region: Element): HTMLElement | undefined {
  const active = document.activeElement;
  return active instanceof HTMLElement && region.contains(active) && active.matches(kTextFieldSelector)
    ? active
    : undefined;
}

/** Whether anything of the editor around `region` is put away, which leaving a text field may bring back. */
function somethingIsPutAway(region: Element): boolean {
  const marked = region.closest(`[${kEditorContentAttribute}]`)?.querySelectorAll(`[${kPutAwayAttribute}]`) ?? [];
  return [...marked].some((element) => element.getClientRects().length === 0);
}

/**
 * Keep the keyboard in the text field of the region that holds it, as a press goes
 * down elsewhere in the region while something is put away for it, and answer
 * whether it did. Leaving the field brings that back, which would move what is
 * pressed from under the finger before it is let go. Call {@link leaveFieldAfterPress} on the click of a
 * press this kept.
 */
export function keepFieldDuringPress(event: PressEvent): boolean {
  const { currentTarget: region, target } = event;
  if (heldField(region) === undefined || !(target instanceof Element)) return false;
  if (!region.contains(target) || target.closest(kTextFieldSelector) !== null) return false;
  if (!somethingIsPutAway(region)) return false;
  event.preventDefault();
  return true;
}

/** Give the keyboard to what was pressed in the region, or to what stands around it. */
export function leaveFieldAfterPress({ currentTarget: region, target }: PressEvent): void {
  if (!(target instanceof Element) || !region.contains(target)) return;
  const holder = target.closest<HTMLElement>("button:enabled, a[href], summary, [tabindex]");
  if (holder !== null && region.contains(holder)) holder.focus({ preventScroll: true });
  else heldField(region)?.blur();
}

/** What the two press handlers read of a mouse event of the region. */
interface PressEvent {
  readonly currentTarget: Element;
  readonly target: EventTarget;
  preventDefault(): void;
}
