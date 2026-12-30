import type { BrainDef } from "@wendoo/core/brain/model";
import { FileText, Form, Printer } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { printPortalViaTransport } from "../print/standalone-print-document";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { useBrainEditorConfig } from "./BrainEditorContext";
import { BrainPrintTextView } from "./BrainPrintTextView";
import { BrainPrintView } from "./BrainPrintView";
import { kEditorPopupAttribute } from "./rule-elements";

type PrintMode = "visual" | "text";

interface BrainPrintDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  brainDef: BrainDef;
  /** What the print is named, in place of the brain's own name. */
  name?: string | undefined;
  /** Called as the dialog has closed, to give the keyboard a place in the editor. */
  onReturnKeyboard: () => void;
}

/** Print preview dialog for a brain. Lets the user pick visual or text mode and triggers the browser print dialog. */
export function BrainPrintDialog({
  isOpen,
  onOpenChange,
  brainDef,
  name = brainDef.name(),
  onReturnKeyboard,
}: BrainPrintDialogProps) {
  const [mode, setMode] = useState<PrintMode>("visual");
  const printRootRef = useRef<HTMLDivElement | null>(null);
  const { printTransport } = useBrainEditorConfig();

  const handlePrint = useCallback(() => {
    // Print uses a portal outside the React tree. The hidden root div is toggled
    // visible before printing, then hidden again afterward.
    let printRoot = document.getElementById("brain-print-root");
    if (!printRoot) {
      printRoot = document.createElement("div");
      printRoot.id = "brain-print-root";
      printRoot.style.display = "none";
      document.body.appendChild(printRoot);
    }

    printRootRef.current = printRoot as HTMLDivElement;

    // Force the root visible before printing
    printRoot.style.display = "block";

    // Wait one frame for React to render the portal content into the visible root,
    // then trigger printing.
    requestAnimationFrame(() => {
      const hide = () => {
        const root = document.getElementById("brain-print-root");
        if (root) {
          root.style.display = "none";
        }
      };
      if (printTransport) {
        // The host cannot open the browser print dialog: serialize the print
        // view into a self-contained document and route it to the transport.
        void printPortalViaTransport(printRoot as HTMLDivElement, "brain-print-root", name, printTransport)
          .catch(() => undefined)
          .finally(hide);
        return;
      }
      window.print();
      hide();
    });
  }, [printTransport, name]);

  // Ensure the print root element exists in the DOM for the portal
  const getPrintRoot = useCallback((): HTMLDivElement => {
    let printRoot = document.getElementById("brain-print-root") as HTMLDivElement | null;
    if (!printRoot) {
      printRoot = document.createElement("div");
      printRoot.id = "brain-print-root";
      printRoot.style.display = "none";
      document.body.appendChild(printRoot);
    }
    return printRoot;
  }, []);

  return (
    <>
      <Dialog open={isOpen} onOpenChange={onOpenChange}>
        <DialogContent
          {...{ [kEditorPopupAttribute]: "" }}
          className="max-w-md bg-popover border-2 border-border rounded-2xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onReturnKeyboard();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-foreground">Print: {name}</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Choose a print format and click Print.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-2">
              <div className="flex gap-2" role="radiogroup" aria-label="Print mode">
                {/* biome-ignore lint/a11y/useSemanticElements: styled radio buttons; native radio would require excessive restyling */}
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === "visual"}
                  className={`flex-1 flex items-center gap-2 px-3 py-2 rounded-lg border-2 text-sm font-medium transition-colors cursor-pointer ${
                    mode === "visual"
                      ? "border-primary bg-accent text-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-accent"
                  }`}
                  onClick={() => setMode("visual")}
                >
                  <Form className="h-4 w-4" aria-hidden="true" />
                  Visual
                </button>
                {/* biome-ignore lint/a11y/useSemanticElements: styled radio buttons; native radio would require excessive restyling */}
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === "text"}
                  className={`flex-1 flex items-center gap-2 px-3 py-2 rounded-lg border-2 text-sm font-medium transition-colors cursor-pointer ${
                    mode === "text"
                      ? "border-primary bg-accent text-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-accent"
                  }`}
                  onClick={() => setMode("text")}
                >
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  Text Only
                </button>
              </div>
              <p className="text-xs text-muted-foreground">
                {mode === "visual"
                  ? "Prints with formatting faithful to what's shown in the editor."
                  : "Prints a compact text representation of the brain logic."}
              </p>
            </div>
          </div>
          <DialogFooter className="flex gap-2 pt-2">
            <Button variant="cancel" className="rounded-lg" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button className="rounded-lg" onClick={handlePrint}>
              <Printer className="h-4 w-4 mr-1" />
              Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Portal for print content -- always rendered so it is ready when print fires */}
      {isOpen &&
        createPortal(
          mode === "visual" ? (
            <BrainPrintView brainDef={brainDef} name={name} />
          ) : (
            <BrainPrintTextView brainDef={brainDef} name={name} />
          ),
          getPrintRoot()
        )}
    </>
  );
}
