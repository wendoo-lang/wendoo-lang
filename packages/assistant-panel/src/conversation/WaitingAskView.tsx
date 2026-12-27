import { askBubbleClasses } from "./bubbles";

/** One request waiting its turn. */
export interface WaitingAsk {
  /** Names it for as long as it waits. */
  readonly id: string;
  readonly text: string;
}

/** How much of itself an ask still waiting for its turn keeps on screen. */
const waitingAskClasses = "opacity-60";

/** The mark the send-now control carries: an arrow running past the line it jumps. */
function SendNowGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-4 w-4"
    >
      <path d="M2.5 8h8" />
      <path d="M7.5 4.5 11 8l-3.5 3.5" />
      <path d="M13.5 3.5v9" />
    </svg>
  );
}

/**
 * One ask waiting its turn, drawn in the bubble the person speaks from and
 * dimmed for as long as it waits, with the control that takes it now standing
 * beside it. Tapping the bubble takes the ask back and tapping the control sends
 * it ahead of everything else waiting; each takes no tap where the host takes
 * none.
 */
export function WaitingAskView({
  ask,
  onCancelAsk,
  onSendNow,
}: {
  ask: WaitingAsk;
  onCancelAsk?: ((id: string) => void) | undefined;
  onSendNow?: ((id: string) => void) | undefined;
}) {
  return (
    <div className="flex w-full items-end justify-end gap-1">
      <button
        type="button"
        data-assistant-send-now={ask.id}
        disabled={onSendNow === undefined}
        onClick={onSendNow === undefined ? undefined : () => onSendNow(ask.id)}
        aria-label="Send this one now"
        title="Send this one now"
        className="flex shrink-0 items-center justify-center rounded-md border border-border p-1.5 text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      >
        <SendNowGlyph />
      </button>
      <button
        type="button"
        data-assistant-pending={ask.id}
        data-assistant-bubble="ask"
        disabled={onCancelAsk === undefined}
        onClick={onCancelAsk === undefined ? undefined : () => onCancelAsk(ask.id)}
        className={`${askBubbleClasses} ${waitingAskClasses} text-left text-sm text-foreground pointer-coarse:min-h-11`}
      >
        {ask.text}
      </button>
    </div>
  );
}
