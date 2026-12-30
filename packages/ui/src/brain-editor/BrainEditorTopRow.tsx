import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import type { EditorWindow } from "./hooks/useEditorShape";
import { kPutAwayAttribute } from "./put-away";

/** Attribute marking the row above the header, valued empty. */
export const kTopRowAttribute = "data-brain-editor-top-row";

/** Whether the keyboard rests in the row above the header, which the editor then leaves it in. */
export function keyboardIsInTopRow(): boolean {
  return document.activeElement?.closest(`[${kTopRowAttribute}]`) != null;
}

/** Attribute marking the close button of an editor without a footer, valued empty. */
export const kCloseButtonAttribute = "data-brain-editor-close";

/** Holds a button to 40 px on a side under a coarse pointer, for a tight row. */
export const kTightTargetClasses = "pointer-coarse:min-h-10 pointer-coarse:min-w-10";

interface EditorCloseButtonProps {
  /** Whether it stands in a tight row, 40 px high. */
  isTight: boolean;
  onClose: () => void;
}

/** The button that closes an editor without a footer, at the end of the row it stands in. */
export function EditorCloseButton({ isTight, onClose }: EditorCloseButtonProps) {
  return (
    <Button
      {...{ [kCloseButtonAttribute]: "" }}
      title="Close"
      aria-label="Close the brain editor"
      onClick={onClose}
      className={cn(
        "size-10 shrink-0 p-0 rounded-lg bg-transparent text-foreground hover:bg-muted [&_svg]:size-5",
        isTight && kTightTargetClasses
      )}
    >
      <X aria-hidden="true" />
    </Button>
  );
}

/** Takes the row over the dialog's padding to its edges, which each window gives another and an area none. */
const kBleedClasses: Record<EditorWindow | "area", string> = {
  area: "",
  roomy: "-mx-4 -mt-4",
  narrow: "-mx-2 -mt-2",
  low: "-mx-1 -mt-1",
};

export interface BrainEditorTopRowProps {
  /** The window that holds the editor's dialog, or `area` for an editor in an area of the page. */
  window: EditorWindow | "area";
  /** Whether the row is tight, 40 px high rather than 48. */
  isTight: boolean;
  /** Closes the editor, where the close button stands in this row. */
  onClose?: (() => void) | undefined;
  /** What the host put in the row. */
  children: ReactNode;
}

/**
 * The row above the editor's header, across the whole width of the editor, on the
 * app's darkest ground. It gives its content its full height and the width the
 * close button leaves.
 */
export function BrainEditorTopRow({ window, isTight, onClose, children }: BrainEditorTopRowProps) {
  return (
    <div
      {...{ [kTopRowAttribute]: "", [kPutAwayAttribute]: "picker" }}
      className={cn(
        "flex shrink-0 items-center gap-1 bg-background pr-1",
        isTight ? "h-10" : "h-12",
        kBleedClasses[window]
      )}
    >
      <div className="h-full min-w-0 grow">{children}</div>
      {onClose && <EditorCloseButton isTight={isTight} onClose={onClose} />}
    </div>
  );
}
