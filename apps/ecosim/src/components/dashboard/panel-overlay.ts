import type { WindowRoom } from "@/hooks/use-editor-place";
import type { PanelTab } from "./PanelTabs";

/** What opens the folded side panel: its button over the world, or the editor's button for one of its tabs. */
export type PanelOpener = "panel-button" | PanelTab;

/** How wide the overlay is, as a CSS length. */
export const PANEL_OVERLAY_WIDTH = "min(20rem, 88vw)";

/** What an open overlay is after the window changed its room. */
interface RoomChange {
  room: WindowRoom;
  previous: WindowRoom;
  isEditorOpen: boolean;
  /** The tab the panel shows where it has tabs, which is Assistant wherever the assistant is open. */
  shown: PanelTab;
  /** Whether the keyboard is in the panel, or in the assistant in the editor. */
  holdsKeyboard: boolean;
}

/**
 * What the overlay of the side panel counts as opened by after `change`, given what
 * it was `openedBy` before, or undefined for no overlay. What loses its place,
 * the panel beside the world or the assistant in the editor, stays as one while it
 * holds the keyboard. None stands where the panel has its place, nor where the
 * assistant it would show moves into the editor or out of it from behind the overlay.
 */
export function overlayAfterRoomChange(
  openedBy: PanelOpener | undefined,
  { room, previous, isEditorOpen, shown, holdsKeyboard }: RoomChange
): PanelOpener | undefined {
  if (room === "beside") return undefined;
  const isAssistant = isEditorOpen && shown === "assistant";
  if (openedBy !== undefined) return isAssistant ? undefined : openedBy;
  if (!holdsKeyboard || (isAssistant && room === "tight")) return undefined;
  return isEditorOpen ? shown : "panel-button";
}

/**
 * Whether an overlay with the tab `shown`, or without tabs, dims what is behind it
 * and takes it out of reach. The assistant's leaves the rules in use.
 */
export function overlayDims(shown: PanelTab | undefined): boolean {
  return shown !== "assistant";
}

/**
 * Whether the brain editor ends where the overlay begins, given whether it did
 * before. It does from the time the assistant is shown until the overlay closes, so
 * that nothing behind the overlay moves as it turns to World.
 */
export function overlayTakesRoom(tookRoom: boolean, isOpen: boolean, dims: boolean): boolean {
  return isOpen && (tookRoom || !dims);
}
