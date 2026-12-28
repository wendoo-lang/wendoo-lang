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
