import type { ReactNode } from "react";

/**
 * The chevron a fold's expander ends with: pointing right while the fold is
 * closed, down while it stands open. Rotation keys on the summary's own open
 * details, so nested folds each turn their own chevron.
 */
export function FoldChevron() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="size-3 shrink-0 transition-transform [details[open]>summary_&]:rotate-90"
    >
      <path
        d="M6 4l4 4-4 4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * A disclosure the reader opens to read the long form of the block it sits in.
 * Whether it stands open is held by the element itself.
 */
export function Fold({ kind, summary, children }: { kind: string; summary: string; children: ReactNode }) {
  return (
    <details data-assistant-fold={kind} className="text-xs text-muted-foreground">
      <summary className="flex cursor-pointer list-none items-center gap-1 pointer-coarse:min-h-11 pointer-coarse:py-2">
        {summary}
        <FoldChevron />
      </summary>
      <div className="mt-1 flex flex-col gap-0.5 border-border border-l pl-2">{children}</div>
    </details>
  );
}
