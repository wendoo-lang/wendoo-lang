import { useState } from "react";
import { keyboardIsInOutsidePanel, keyboardIsInSidePanel } from "../side-panel";
import type { SidePanelPlace } from "./useEditorShape";

/** Which of the two an editor without room for both shows. */
export type RulesPlaceHolder = "panel" | "rules";

/** Whether the host has the side panel open, and whether it does so without the person having asked. */
export interface SidePanelStanding {
  readonly isOpen: boolean;
  readonly isOpenByDefault: boolean;
}

/**
 * Whether the side panel is in sight at `place`. With room for both it is
 * wherever it is open. In the rules' place an open one is in sight where `holder`
 * says so, and with no holder settled, unless it is open by default alone.
 */
export function sidePanelIsShown(
  { isOpen, isOpenByDefault }: SidePanelStanding,
  place: SidePanelPlace | undefined,
  holder: RulesPlaceHolder | undefined
): boolean {
  if (!isOpen || place !== "in-rules-place") return isOpen;
  return holder === undefined ? !isOpenByDefault : holder === "panel";
}

/**
 * Whether the side panel is in sight, by {@link sidePanelIsShown}, and the way to
 * note that the person showed or hid it. As the window loses the room for both,
 * the one the keyboard is in keeps the place, and the rules where it is in
 * neither. `place` is undefined while the host gives the editor no side panel, and
 * one that comes then had its room outside. What was settled ends with the editor
 * closing.
 */
export function useShownSidePanel(
  editorIsOpen: boolean,
  standing: SidePanelStanding,
  place: SidePanelPlace | undefined
): { readonly isShown: boolean; readonly noteShown: (isShown: boolean) => void } {
  const [holder, setHolder] = useState<RulesPlaceHolder>();
  const [drawn, setDrawn] = useState({ editorIsOpen, place });
  let current = holder;
  if (drawn.editorIsOpen !== editorIsOpen || drawn.place !== place) {
    if (drawn.editorIsOpen !== editorIsOpen) current = undefined;
    // Read while the panel still stands where it stood, before the change of place is committed.
    else if (place === "in-rules-place" && standing.isOpen) {
      current = keyboardIsInSidePanel() || keyboardIsInOutsidePanel() ? "panel" : "rules";
    }
    setDrawn({ editorIsOpen, place });
    setHolder(current);
  }
  return {
    isShown: sidePanelIsShown(standing, place, current),
    noteShown: (isShown) => setHolder(isShown ? "panel" : "rules"),
  };
}
