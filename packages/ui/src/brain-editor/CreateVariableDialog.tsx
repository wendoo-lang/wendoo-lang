import type { BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import { useState } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { kStripPopupAttribute } from "./BrainCandidateStrip";
import { useBrainEditorConfig } from "./BrainEditorContext";
import { variableNameClashNotice } from "./variable-naming";

interface CreateVariableDialogProps {
  isOpen: boolean;
  title: string;
  onOpenChange: (open: boolean) => void;
  /**
   * Called as the dialog closes, before the keyboard is handed back to the
   * element that held it when the dialog opened. Calling `preventDefault` on the
   * event leaves that hand-back to the caller.
   */
  onCloseAutoFocus?: (event: Event) => void;
  onSubmit: (variableName: string) => void;
  /**
   * The variable refusing the name typed so far, or undefined while the name
   * is accepted. A refused name is not submitted, and the dialog says why.
   */
  nameClash?: (variableName: string) => BrainTileVariableDef | undefined;
}

/**
 * Dialog that prompts for a new variable name and submits the trimmed value via
 * `onSubmit`, refusing a name `nameClash` refuses. Its content carries
 * {@link kStripPopupAttribute}, so the keyboard landing in it counts as staying
 * in the candidate strip the dialog was opened from.
 */
export function CreateVariableDialog({
  isOpen,
  title,
  onOpenChange,
  onCloseAutoFocus,
  onSubmit,
  nameClash,
}: CreateVariableDialogProps) {
  const { dataTypeNames } = useBrainEditorConfig();
  const [variableName, setVariableName] = useState("");
  const clash = variableName.trim() ? nameClash?.(variableName) : undefined;

  const handleSubmit = () => {
    const varName = variableName.trim();
    setVariableName(varName);
    if (varName && !clash) {
      onSubmit(varName);
      setVariableName("");
    }
  };

  const handleCancel = () => {
    setVariableName("");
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
          <DialogTitle className="text-foreground font-semibold">{title}</DialogTitle>
          <DialogDescription className="text-muted-foreground">Enter a name for the new variable.</DialogDescription>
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
          <Button variant="cancel" className="rounded-lg" onClick={handleCancel} aria-label="Cancel creating variable">
            Cancel
          </Button>
          <Button
            className="rounded-lg"
            onClick={handleSubmit}
            disabled={!variableName || clash !== undefined}
            aria-label="Create variable"
          >
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
