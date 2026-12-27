import { Toaster as SonnerToaster } from "sonner";

/**
 * Raises a toast in the region {@link Toaster} renders. Render `Toaster` on the
 * page for the toast to show.
 */
export { toast } from "sonner";

/**
 * Pre-configured Toaster component. Render once at the app root.
 * Uses dark theme to match the brain editor's visual style. A toast can be used
 * while a modal dialog is open, and using it leaves the dialog open.
 */
export function Toaster() {
  return (
    // A modal dialog closes on a press outside it that reaches the document.
    <div role="presentation" onPointerDown={(event) => event.stopPropagation()}>
      <SonnerToaster
        position="bottom-center"
        theme="dark"
        toastOptions={{
          className: "pointer-events-auto bg-popover text-popover-foreground border-border text-sm",
        }}
      />
    </div>
  );
}
