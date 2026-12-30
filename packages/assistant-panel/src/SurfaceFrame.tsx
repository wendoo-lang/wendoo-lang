import { kBrainDeskFill } from "@wendoo/ui/brain-editor/brain-desk";
import { kPutAwayAttribute } from "@wendoo/ui/brain-editor/put-away";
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

/**
 * The desk the assistant's region stands on, headed by the entity it is about. It
 * can hold the keyboard itself, and is the size container `assistant`. While it is
 * less than 240 px high and a text field in it holds the keyboard, it stands no
 * header. In a narrow one the name keeps its room, and what stands beside it gives
 * way.
 */
export function SurfaceFrame({ name, controls, children, ref }: SurfaceFrameProps) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="group/assistant [container:assistant/size] relative flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border outline-none"
      style={{ background: kBrainDeskFill }}
    >
      <header
        {...{ [kPutAwayAttribute]: "typing" }}
        className="flex min-h-12 shrink-0 items-center gap-2 border-b border-border px-3 py-2 [@container_assistant_(width<18rem)]:gap-1 [@container_assistant_(width<18rem)]:px-2 [@container_assistant_(height<240px)]:group-has-[textarea:focus]/assistant:hidden"
      >
        <span
          data-assistant-entity
          className="max-w-1/2 shrink-0 grow truncate text-sm font-semibold text-card-foreground"
        >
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
      className="flex shrink-0 items-center justify-center rounded-md border border-border p-1.5 text-muted-foreground text-xs [@container_assistant_(width<18rem)]:p-1 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11"
    >
      {children}
    </button>
  );
}
