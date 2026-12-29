import type { LucideIcon } from "lucide-react";
import { type ButtonHTMLAttributes, forwardRef } from "react";
import { kPickerWellFill } from "./brain-desk";

/** The shadow the bar's controls cast on the rules they stand over. */
export const kBarShadow = "0 4px 14px var(--color-brain-desk-shade)";

/** The colours each kind of bar button is drawn in. */
const toneClasses = {
  plain: "border-brain-accent/40 text-brain-ink/80 enabled:hover:border-brain-accent enabled:hover:text-brain-ink",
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

/** One round icon button of the tile picker's bar and of the rule bar, sized for a finger. Forwards a ref to the button. */
export const StripBarButton = forwardRef<HTMLButtonElement, StripBarButtonProps>(
  ({ icon: Icon, name, tone = "plain", ...props }, ref) => (
    // The rules show through neither a dimmed button nor a tinted one.
    <span
      className="pointer-events-auto flex shrink-0 rounded-full"
      style={{ background: kPickerWellFill, boxShadow: kBarShadow }}
    >
      <button
        ref={ref}
        type="button"
        aria-label={name}
        title={name}
        {...props}
        className={`inline-flex min-h-11 w-11 cursor-pointer items-center justify-center rounded-full border-2 transition-colors disabled:cursor-default disabled:opacity-40 aria-disabled:cursor-default aria-disabled:opacity-40 ${toneClasses[tone]}`}
      >
        <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
      </button>
    </span>
  )
);

StripBarButton.displayName = "StripBarButton";
