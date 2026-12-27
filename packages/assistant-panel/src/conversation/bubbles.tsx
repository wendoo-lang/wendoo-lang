/** The bubble every line of the assistant's own voice is drawn in, its presence mark included. */
export const assistantBubbleClasses = "max-w-[85%] self-start rounded-[14px] rounded-bl-[4px] bg-brain-ink/8 px-3 py-2";

/** The bubble what the person asked is drawn in, standing at the side of the conversation they speak from. */
export const askBubbleClasses = "max-w-[85%] self-end rounded-[14px] rounded-br-[4px] bg-primary/20 px-3 py-2";

/** The look of the small controls standing beside a note. */
export const noteControlClasses =
  "inline-flex shrink-0 items-center justify-center rounded-md border border-border px-2 py-1 text-xs text-card-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11";

/** Animation offsets of the presence mark's dots, in the order they are drawn. */
const presenceDotDelays = ["0ms", "160ms", "320ms"] as const;

/**
 * The three dots that say the assistant is at work. They move until the person
 * asks for reduced motion, when they stand still and dimmed. Assistive
 * technology is not told of them.
 */
export function PresenceDots() {
  return (
    <span className="flex items-center gap-1" aria-hidden="true">
      {presenceDotDelays.map((delay) => (
        <span
          key={delay}
          style={{ animationDelay: delay }}
          className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground motion-reduce:animate-none motion-reduce:opacity-50"
        />
      ))}
    </span>
  );
}
