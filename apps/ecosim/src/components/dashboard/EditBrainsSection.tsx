import { CircleAlert } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import type { BrainLoadFailure } from "@/brain/brain-load-failure";
import { ICON_BASE } from "@/brain/icon-base";
import { ProblemMark, problemsInWords } from "@/components/BrainDiagnostics";

interface EditBrainsSectionProps {
  /** How many problems all brains have together. */
  problemCount: number;
  /** Whether brains can be opened now. */
  canEdit: boolean;
  /** Why the brains could not be loaded, when a load has failed. */
  loadFailure: BrainLoadFailure | undefined;
  onEdit: () => void;
  /** Set to the button while it stands. */
  buttonRef?: RefObject<HTMLButtonElement | null>;
  /** The panel's tabs, which take the button's place and size while they are given. */
  tabs?: ReactNode;
}

/** The button that opens the brain editor, and under it why it cannot be used where the brains failed to load. */
export function EditBrainsSection({
  problemCount,
  canEdit,
  loadFailure,
  onEdit,
  buttonRef,
  tabs,
}: EditBrainsSectionProps) {
  const button = (
    <button
      ref={buttonRef}
      type="button"
      data-testid="edit-brains"
      onClick={onEdit}
      disabled={!canEdit}
      className="relative flex size-full cursor-pointer items-center justify-center gap-2.5 rounded-xl bg-panel-action text-[1.0625rem] font-semibold text-primary-foreground transition-colors hover:bg-panel-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:bg-secondary disabled:text-muted-foreground"
    >
      <img src={`${ICON_BASE}/brain2.svg`} alt="" className="size-7" />
      Edit Brains
      {problemCount > 0 && (
        <>
          <span className="sr-only">, {problemsInWords(problemCount)}</span>
          <ProblemMark count={problemCount} className="absolute right-3" />
        </>
      )}
    </button>
  );
  return (
    <div className="shrink-0 space-y-2">
      <div data-testid="panel-heading" className="h-11">
        {tabs ?? button}
      </div>
      {loadFailure && (
        <div
          role="alert"
          data-testid="brain-load-failure"
          className="flex gap-2.5 rounded-2xl border border-destructive bg-panel px-3.5 py-3"
        >
          <CircleAlert className="mt-px size-5 shrink-0 text-destructive" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium">
              Brains failed to load, so they cannot be edited. Reload the page to try again.
            </p>
            <p className="font-mono text-[0.8125rem] break-words text-muted-foreground">
              {loadFailure.code ? `${loadFailure.code}: ` : ""}
              {loadFailure.message}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
