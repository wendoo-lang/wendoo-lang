import type { LucideIcon } from "lucide-react";
import { type ButtonHTMLAttributes, forwardRef } from "react";

/** The colours each kind of bar button is drawn in. */
const toneClasses = {
  plain:
    "border-brain-ink/15 bg-brain-recess/30 text-brain-ink/70 enabled:hover:border-brain-ink/40 enabled:hover:text-brain-ink",
  active: "border-brain-accent bg-brain-accent/20 text-brain-ink",
  destructive:
    "border-destructive/40 bg-destructive/15 text-destructive enabled:hover:border-destructive enabled:hover:bg-destructive/30 enabled:hover:text-destructive-foreground",
} as const;

interface StripBarButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** The glyph the button carries. */
  icon: LucideIcon;
  /** The button's accessible name, which is its tooltip as well. */
  name: string;
  /** How the button is coloured; `plain` when left out. */
  tone?: keyof typeof toneClasses;
}

/** One icon button of the tile picker's bar, sized for a finger. Forwards a ref to the button. */
export const StripBarButton = forwardRef<HTMLButtonElement, StripBarButtonProps>(
  ({ icon: Icon, name, tone = "plain", ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      aria-label={name}
      title={name}
      {...props}
      className={`inline-flex min-h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border-2 transition-colors disabled:cursor-default disabled:opacity-40 ${toneClasses[tone]}`}
    >
      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
    </button>
  )
);

StripBarButton.displayName = "StripBarButton";
