import { kBrainDeskFill } from "@wendoo/ui/brain-editor/brain-desk";
import type { ButtonHTMLAttributes, ReactNode, RefObject } from "react";

/** What stands in the assistant's region, and what heads it. */
export interface SurfaceFrameProps {
  /** The name of the entity whose brain is open. */
  name: string;
  /** What stands at the end of the header. */
  controls: ReactNode;
  children: ReactNode;
  ref?: RefObject<HTMLDivElement | null> | undefined;
}

/** The desk the assistant's region stands on, headed by the entity it is about. It can hold the keyboard itself. */
export function SurfaceFrame({ name, controls, children, ref }: SurfaceFrameProps) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="relative flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border outline-none"
      style={{ background: kBrainDeskFill }}
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <span className="h-8 w-8 shrink-0 rounded-full border border-border bg-muted" aria-hidden="true" />
        <span data-assistant-entity className="grow truncate text-sm font-semibold text-card-foreground">
          {name}
        </span>
        {controls}
      </header>
      {children}
    </div>
  );
}

/** One of the small controls at the end of the header, named `label` for a reader who cannot see what it draws. */
export function HeaderButton({
  label,
  children,
  ...button
}: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...button}
      type="button"
      aria-label={label}
      title={label}
      className="flex shrink-0 items-center justify-center rounded-md border border-border p-1.5 text-muted-foreground text-xs hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11"
    >
      {children}
    </button>
  );
}
