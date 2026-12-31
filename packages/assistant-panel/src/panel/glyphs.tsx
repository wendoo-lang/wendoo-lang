import type { ReactNode } from "react";

/** The frame every mark of the header is drawn in. */
function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-4 w-4 shrink-0"
    >
      {children}
    </svg>
  );
}

/** The mark of a control that opens onto a choice below it. */
export function ChevronGlyph() {
  return (
    <Glyph>
      <path d="m4 6 4 4 4-4" />
    </Glyph>
  );
}

/** The mark of the control that begins a new conversation: a speech bubble holding a plus. */
export function NewConversationGlyph() {
  return (
    <Glyph>
      <path d="M3 2.5h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7.5L4.5 14v-2.5H3a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z" />
      <path d="M8 4.8v4.4M5.8 7h4.4" />
    </Glyph>
  );
}

/** The mark that stands for the assistant: a speech bubble holding two lines of words. */
export function AssistantGlyph() {
  return (
    <Glyph>
      <path d="M3 2.5h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7.5L4.5 14v-2.5H3a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z" />
      <path d="M5 5.6h6M5 8.4h3.6" />
    </Glyph>
  );
}

/** The mark of the button that sends a request: an arrow up. */
export function SendGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-5"
    >
      <path d="M12 19V5" />
      <path d="m6 11 6-6 6 6" />
    </svg>
  );
}

/** The mark of the button that stops the running turn: a filled square. */
export function StopGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5">
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
    </svg>
  );
}
