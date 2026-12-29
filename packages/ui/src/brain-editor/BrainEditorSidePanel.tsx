import { type ReactNode, useEffect, useRef, useState } from "react";
import type { SidePanelPlace } from "./hooks/useEditorShape";
import {
  keepFieldDuringPress,
  kInRulesPlaceAttribute,
  kSidePanelRegionId,
  leaveFieldAfterPress,
  sidePanelRegionClasses,
  standsSidePanelContent,
} from "./side-panel";

/** Props for {@link BrainEditorSidePanel}. */
export interface BrainEditorSidePanelProps {
  /** Whether the region stands open. */
  isOpen: boolean;
  /** Where the region stands while it is open. */
  place: SidePanelPlace;
  /** What the region holds, put in on its first open. */
  content: ReactNode;
}

/**
 * The region the editor lays out with its rules, or in their place, holding
 * whatever the host put in it. It takes no space while it is closed.
 */
export function BrainEditorSidePanel({ isOpen, place, content }: BrainEditorSidePanelProps) {
  const [hasBeenOpened, setHasBeenOpened] = useState(isOpen);

  useEffect(() => {
    if (isOpen) setHasBeenOpened(true);
  }, [isOpen]);

  // Whether the last press left the keyboard in a text field, for its click to settle.
  const pressIsKept = useRef(false);
  const isInRulesPlace = isOpen && place === "in-rules-place";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the handlers settle when a press takes the keyboard and act on nothing
    // biome-ignore lint/a11y/useKeyWithClickEvents: a key press never takes the keyboard from a field
    <div
      id={kSidePanelRegionId}
      {...(isInRulesPlace && { [kInRulesPlaceAttribute]: "" })}
      className={sidePanelRegionClasses(isOpen, place)}
      onMouseDown={(event) => {
        pressIsKept.current = keepFieldDuringPress(event);
      }}
      onClick={(event) => {
        if (pressIsKept.current) leaveFieldAfterPress(event);
        pressIsKept.current = false;
      }}
    >
      {standsSidePanelContent(isOpen, hasBeenOpened) && content}
    </div>
  );
}
