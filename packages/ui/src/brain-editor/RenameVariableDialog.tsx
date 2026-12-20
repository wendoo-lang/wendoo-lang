import type { BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import { useEffect, useState } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { kStripPopupAttribute } from "./BrainCandidateStrip";
import { useBrainEditorConfig } from "./BrainEditorContext";
import { variableNameClashNotice } from "./variable-naming";

interface RenameVariableDialogProps {
  isOpen: boolean;
  initialName: string;
  onOpenChange: (open: boolean) => void;
  /**
   * Called as the dialog closes, before the keyboard is handed back to the
   * element that held it when the dialog opened. Calling `preventDefault` on the
   * event leaves that hand-back to the caller.
   */
  onCloseAutoFocus?: (event: Event) => void;
  onSubmit: (newName: string) => void;
  /**
   * The variable refusing the name typed so far, or undefined while the name
   * is accepted. A refused name is not submitted, and the dialog says why.
   */
  nameClash?: (newName: string) => BrainTileVariableDef | undefined;
}

/**
 * Dialog that prompts for a new name for an existing variable and submits the
 * trimmed name via `onSubmit`, refusing a name `nameClash` refuses. Its content
 * carries {@link kStripPopupAttribute}, so the keyboard landing in it counts as
 * staying in the candidate strip the tile's menu was opened from.
 */
export function RenameVariableDialog({
  isOpen,
  initialName,
  onOpenChange,
  onCloseAutoFocus,
  onSubmit,
  nameClash,
}: RenameVariableDialogProps) {
  const { dataTypeNames } = useBrainEditorConfig();
  const [variableName, setVariableName] = useState(initialName);
  const clash = variableName.trim() ? nameClash?.(variableName) : undefined;

  useEffect(() => {
    if (isOpen) {
      setVariableName(initialName);
    }
  }, [isOpen, initialName]);

  const handleSubmit = () => {
    const newName = variableName.trim();
    setVariableName(newName);
    if (newName && !clash) {
      onSubmit(newName);
    }
  };

  const handleCancel = () => {
    setVariableName(initialName);
    onOpenChange(false);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-106.25 bg-popover border-2 border-border rounded-2xl"
        onCloseAutoFocus={onCloseAutoFocus}
        {...{ [kStripPopupAttribute]: "" }}
      >
        <DialogHeader className="border-b border-border pb-4">
          <DialogTitle className="text-foreground font-semibold">Rename Variable</DialogTitle>
          <DialogDescription className="text-muted-foreground">Enter a new name for the variable.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="grid grid-cols-4 items-center gap-4">
            <label htmlFor="variableName" className="text-right text-foreground font-medium">
              Name
            </label>
            <Input
              id="variableName"
              value={variableName}
              onChange={(e) => setVariableName(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              className="col-span-3"
              placeholder="myVariable"
              autoComplete="off"
              aria-invalid={clash !== undefined}
              aria-describedby={clash ? "variableNameClash" : undefined}
              autoFocus
            />
            {clash && (
              <p id="variableNameClash" role="alert" className="col-span-3 col-start-2 text-sm text-destructive">
                {variableNameClashNotice(clash, dataTypeNames)}
              </p>
            )}
          </div>
        </div>
        <DialogFooter className="gap-2 pt-4 border-t border-border">
          <Button variant="cancel" className="rounded-lg" onClick={handleCancel} aria-label="Cancel renaming variable">
            Cancel
          </Button>
          <Button
            className="rounded-lg"
            onClick={handleSubmit}
            disabled={!variableName.trim() || variableName.trim() === initialName || clash !== undefined}
            aria-label="Rename variable"
          >
            Rename
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
