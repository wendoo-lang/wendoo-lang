import { type ReactNode, useEffect, useRef, useState } from "react";
import type { SidePanelPlace } from "./hooks/useEditorShape";
import { SidePanelTitleContext } from "./SidePanelTitleContext";
import { SidePanelTitleRow, type SidePanelTitleRowProps } from "./SidePanelTitleRow";
import {
  kInRulesPlaceAttribute,
  kSidePanelRegionId,
  kTakesEditorAttribute,
  kTitleAloneAttribute,
  settlePresses,
  sidePanelRegionClasses,
  standsSidePanelContent,
} from "./side-panel";
import { kPanelHeight, type SplitStand } from "./split";

/** Props for {@link BrainEditorSidePanel}. */
export interface BrainEditorSidePanelProps {
  /** Whether the region stands open. */
  isOpen: boolean;
  /** Where the region stands while it is open. */
  place: SidePanelPlace;
  /** How it stands below the rules. */
  stand: SplitStand;
  /** Whether an on-screen keyboard is up for a text field in it. */
  isTypedInOnScreen: boolean;
  /** Its title row, which it has below the rules. */
  title: Omit<SidePanelTitleRowProps, "controlsRef">;
  /** What the region holds, put in on its first open. */
  content: ReactNode;
}

/**
 * The region the editor lays out with its rules, or in their place, holding
 * whatever the host put in it. It takes no space while it is closed. The content
 * stays mounted through every change of place and stand.
 */
export function BrainEditorSidePanel({
  isOpen,
  place,
  stand,
  isTypedInOnScreen,
  title,
  content,
}: BrainEditorSidePanelProps) {
  const [hasBeenOpened, setHasBeenOpened] = useState(isOpen);
  const [titleControls, setTitleControls] = useState<HTMLElement | null>(null);
  const regionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) setHasBeenOpened(true);
  }, [isOpen]);
  useEffect(() => (regionRef.current ? settlePresses(regionRef.current) : undefined), []);

  const isBelow = isOpen && place === "below";
  const isTitleAlone = isBelow && stand === "title";
  return (
    <div
      ref={regionRef}
      id={kSidePanelRegionId}
      {...{
        ...(isOpen && place === "in-rules-place" && { [kInRulesPlaceAttribute]: "" }),
        ...(isBelow && isTypedInOnScreen && { [kTakesEditorAttribute]: "" }),
        ...(isTitleAlone && { [kTitleAloneAttribute]: "" }),
      }}
      className={sidePanelRegionClasses(isOpen, place, stand)}
      style={isBelow && stand === "split" ? { flexBasis: kPanelHeight } : undefined}
    >
      {place === "below" && <SidePanelTitleRow {...title} controlsRef={setTitleControls} />}
      <SidePanelTitleContext.Provider value={titleControls ?? undefined}>
        <div className={isTitleAlone ? "hidden" : "flex min-h-0 grow flex-col"}>
          {standsSidePanelContent(isOpen, hasBeenOpened) && content}
        </div>
      </SidePanelTitleContext.Provider>
    </div>
  );
}
