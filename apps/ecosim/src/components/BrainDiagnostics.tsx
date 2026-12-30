import type { BrainDiagnosticEntry } from "@wendoo/bridge-app";
import { cn } from "@wendoo/ui";
import { ConsoleOutputList } from "./ConsoleOutputList";

/** `count` problems in words, such as "2 problems". */
export function problemsInWords(count: number): string {
  return `${count} ${count === 1 ? "problem" : "problems"}`;
}

/** The mark that says how many problems there are. It is for the eye alone: name the control it stands in as well. */
export function ProblemMark({ count, className }: { count: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-testid="problem-mark"
      className={cn(
        "flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[0.8125rem] leading-none font-bold text-background tabular-nums",
        className
      )}
    >
      {count}
    </span>
  );
}

interface BrainDiagnosticsListProps {
  /** The diagnostics to list, one row each. */
  diagnostics: readonly BrainDiagnosticEntry[];
}

/**
 * The problems of one brain: one console-style row per diagnostic, on the shared
 * console-output control capped at about five single-line rows.
 */
export function BrainDiagnosticsList({ diagnostics }: BrainDiagnosticsListProps) {
  return (
    <ConsoleOutputList
      testId="brain-diagnostics"
      rowTestId="brain-diagnostic-row"
      maxVisibleRows={5}
      className="rounded"
      rows={diagnostics.map((diagnostic) => ({ location: diagnostic.location, message: diagnostic.message }))}
    />
  );
}
