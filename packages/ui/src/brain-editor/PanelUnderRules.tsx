import { ChevronDown, ChevronUp } from "lucide-react";
import type { ReactNode } from "react";

/** Something of the host's own that stands under the rules, inside the editor, and that the host opens and shuts. */
export interface PanelUnderRules {
  /** What the panel's bar shows, such as its icon and its name. The bar is a button, which takes its accessible name from this. */
  readonly title: ReactNode;
  /** What stands under the bar while the panel is open, in a box of {@link kPanelUnderRulesHeight}. It scrolls for itself. */
  readonly content: ReactNode;
  readonly isOpen: boolean;
  /** Called as the person presses the bar. */
  readonly setOpen: (isOpen: boolean) => void;
}

/** Id of the box that holds the content of an open panel, which the bar names as what it controls. */
const kContentId = "brain-editor-under-rules";

/** How high the content of an open panel is: less in a low editor, where a rule has to stay in sight. A CSS length. */
export const kPanelUnderRulesHeight = "min(12.25rem, 30cqh)";

interface PanelUnderRulesRegionProps {
  panel: PanelUnderRules;
  /** Whether the tile picker is open, for which an open panel is shut. */
  isGivingWay: boolean;
  /** Asked to close the tile picker, as the person presses the bar beside it. */
  onClosePicker: () => void;
}

/**
 * A host's {@link PanelUnderRules} at the bottom of the rules' region: its bar,
 * and its content while it is open. The content stays mounted while it gives way
 * to the tile picker.
 */
export function PanelUnderRulesRegion({ panel, isGivingWay, onClosePicker }: PanelUnderRulesRegionProps) {
  const isShown = panel.isOpen && !isGivingWay;
  const Arrow = isShown ? ChevronDown : ChevronUp;
  return (
    <div data-under-rules="" className="shrink-0 border-t border-border bg-background text-foreground">
      <button
        type="button"
        aria-expanded={isShown}
        aria-controls={isShown ? kContentId : undefined}
        className="flex h-11 w-full cursor-pointer items-center gap-2 px-4 -outline-offset-2"
        onClick={() => {
          if (isGivingWay) onClosePicker();
          panel.setOpen(!isShown);
        }}
      >
        {panel.title}
        <Arrow aria-hidden="true" className="ml-auto h-4.5 w-4.5 shrink-0" />
      </button>
      {panel.isOpen && (
        <div
          id={kContentId}
          hidden={isGivingWay}
          className="border-t border-border"
          style={{ height: kPanelUnderRulesHeight }}
        >
          {panel.content}
        </div>
      )}
    </div>
  );
}
