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
      className="h-4 w-4"
    >
      {children}
    </svg>
  );
}

/** The mark of the control leading to the key. */
export function KeyGlyph() {
  return (
    <Glyph>
      <circle cx="5" cy="11" r="3" />
      <path d="M7.2 8.8 13.5 2.5M11 5l2 2" />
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
