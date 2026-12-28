import { ChevronDown, ChevronRight } from "lucide-react";

interface FoldButtonProps {
  /** The name of the section, which is what the button shows. */
  label: string;
  isFolded: boolean;
  onToggleFolded: () => void;
}

/**
 * The name of a section as the button that folds it. The area to press is the
 * whole of the nearest positioned element around it.
 */
export function FoldButton({ label, isFolded, onToggleFolded }: FoldButtonProps) {
  return (
    <button
      type="button"
      onClick={onToggleFolded}
      aria-label={`${label} details`}
      aria-expanded={!isFolded}
      className="cursor-pointer after:absolute after:-inset-x-1 after:inset-y-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring pointer-coarse:min-h-0 pointer-coarse:min-w-0"
    >
      {label}
    </button>
  );
}

/** The arrow that shows whether a section is folded. It brightens with the pointer over the `group` around it. */
export function FoldArrow({ isFolded }: { isFolded: boolean }) {
  const Chevron = isFolded ? ChevronRight : ChevronDown;
  return (
    <Chevron
      className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
      aria-hidden="true"
    />
  );
}
