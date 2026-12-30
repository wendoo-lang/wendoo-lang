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
  /** The tab the panel shows, or would show in an open editor. */
  shown: PanelTab;
  /** Whether the keyboard is in the panel, or in what an editor that is a dialog holds of it. */
  holdsKeyboard: boolean;
}

/**
 * What the overlay of the side panel counts as opened by after `change`, given what
 * it was `openedBy` before, or undefined for no overlay. A panel that loses its
 * place, beside the world or in the editor's dialog, stays as one while it holds
 * the keyboard. None stands where the panel has its place, nor with an editor that
 * is a dialog.
 */
export function overlayAfterRoomChange(
  openedBy: PanelOpener | undefined,
  { room, previous, isEditorOpen, shown, holdsKeyboard }: RoomChange
): PanelOpener | undefined {
  if (room === "beside" || (room === "tight" && isEditorOpen)) return undefined;
  const wasOverlay = previous === "folded" || (previous === "tight" && !isEditorOpen);
  if (wasOverlay) return openedBy;
  if (!holdsKeyboard) return undefined;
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
