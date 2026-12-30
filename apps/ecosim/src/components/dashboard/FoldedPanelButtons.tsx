import { cn } from "@wendoo/ui";
import { PanelRight } from "lucide-react";
import { ICON_BASE } from "@/brain/icon-base";
import { ProblemMark, problemsInWords } from "@/components/BrainDiagnostics";
import { SIDE_PANEL_ID } from "./PanelTabs";

const BUTTON_CLASSES =
  "relative flex size-10 cursor-pointer items-center justify-center rounded-lg border border-border bg-background/80 shadow-md backdrop-blur pointer-coarse:size-12";

interface FoldedPanelButtonsProps {
  isPanelOpen: boolean;
  onOpenPanel: () => void;
  /** Set to the button that opens the panel. */
  panelButtonRef: (button: HTMLButtonElement | null) => void;
  onEditBrains: () => void;
  /** Set to the button that opens the brain editor. */
  editButtonRef: (button: HTMLButtonElement | null) => void;
  /** Whether brains can be opened now. */
  canEdit: boolean;
  /** How many problems all brains have together. */
  problemCount: number;
}

/** The buttons over the world while the side panel is folded away: one opens the brain editor, the other the panel. */
export function FoldedPanelButtons({
  isPanelOpen,
  onOpenPanel,
  panelButtonRef,
  onEditBrains,
  editButtonRef,
  canEdit,
  problemCount,
}: FoldedPanelButtonsProps) {
  return (
    <div className="absolute top-3 right-3 z-40 flex gap-2">
      <button
        ref={editButtonRef}
        type="button"
        data-testid="edit-brains-over-world"
        onClick={onEditBrains}
        disabled={!canEdit}
        title="Edit Brains"
        className={cn(BUTTON_CLASSES, "disabled:cursor-default")}
      >
        <img src={`${ICON_BASE}/brain2.svg`} alt="" className={cn("size-7", !canEdit && "opacity-40")} />
        <span className="sr-only">Edit Brains</span>
        {problemCount > 0 && (
          <>
            <span className="sr-only">, {problemsInWords(problemCount)}</span>
            <ProblemMark count={problemCount} className="absolute -top-1.5 -right-1.5" />
          </>
        )}
      </button>
      <button
        ref={panelButtonRef}
        type="button"
        data-testid="open-side-panel"
        onClick={onOpenPanel}
        title="Dashboard"
        aria-label="Open the dashboard"
        aria-expanded={isPanelOpen}
        aria-controls={SIDE_PANEL_ID}
        className={BUTTON_CLASSES}
      >
        <PanelRight className="size-5" aria-hidden="true" />
      </button>
    </div>
  );
}
