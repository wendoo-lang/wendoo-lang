import { kBrainDeskFill } from "@wendoo/ui/brain-editor/brain-desk";
import { kPutAwayAttribute } from "@wendoo/ui/brain-editor/put-away";
import { SidePanelTitleContext } from "@wendoo/ui/brain-editor/SidePanelTitleContext";
import { cn } from "@wendoo/ui/lib/utils";
import { type ButtonHTMLAttributes, type ReactNode, type RefObject, useContext } from "react";
import { createPortal } from "react-dom";

/** What stands in the assistant's region, and what heads it. */
export interface SurfaceFrameProps {
  /** The name of the entity whose brain is open. */
  name: string;
  /** What stands at the end of the header. */
  controls: ReactNode;
  /** What a title row shows in place of the controls while it stands without this. */
  lastWords?: string | undefined;
  /**
   * Whether it stands without a frame around it, and its header without the name,
   * its controls starting at the left.
   */
  isPlain?: boolean | undefined;
  /** Whether it has neither header nor ground, with what stands in it at its foot. */
  isFolded?: boolean | undefined;
  children: ReactNode;
  ref?: RefObject<HTMLDivElement | null> | undefined;
}

/**
 * The desk the assistant's region stands on, headed by the entity it is about. It
 * can hold the keyboard itself, and is the size container `assistant`. While it is
 * less than 240 px high and a text field in it holds the keyboard, it stands no
 * header. In a narrow one the name keeps its room, and what stands beside it gives
 * way. Under a title row of the brain editor's it has no header, and the controls
 * stand in that row.
 */
export function SurfaceFrame({
  name,
  controls,
  lastWords,
  isPlain = false,
  isFolded = false,
  children,
  ref,
}: SurfaceFrameProps) {
  const title = useContext(SidePanelTitleContext);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      data-plain={isPlain || undefined}
      className={cn(
        "group/assistant [container:assistant/size] relative flex h-full min-h-0 flex-col overflow-hidden outline-none",
        title === undefined && "rounded-lg border border-border",
        isPlain && "border-transparent",
        isFolded && "justify-end"
      )}
      style={isFolded ? undefined : { background: kBrainDeskFill }}
    >
      {title === undefined ? (
        <header
          {...{ [kPutAwayAttribute]: "typing" }}
          hidden={isFolded}
          className="flex min-h-12 shrink-0 items-center gap-2 border-b border-border px-3 py-2 [@container_assistant_(width<18rem)]:gap-1 [@container_assistant_(width<18rem)]:px-2 [@container_assistant_(height<240px)]:group-has-[textarea:focus]/assistant:hidden group-data-plain/assistant:gap-0.5 group-data-plain/assistant:border-b-0 group-data-plain/assistant:px-2 group-data-plain/assistant:pt-2 group-data-plain/assistant:pb-0"
        >
          {!isPlain && (
            <span
              data-assistant-entity
              className="mr-auto max-w-1/2 shrink-0 truncate text-sm font-semibold text-card-foreground"
            >
              {name}
            </span>
          )}
          {controls}
        </header>
      ) : (
        createPortal(
          <>
            <span
              data-assistant-last-words
              className="hidden min-w-0 grow truncate text-[0.8125rem] text-muted-foreground group-data-title-alone/side-panel-title:block"
            >
              {lastWords}
            </span>
            <div className="flex min-w-0 items-center gap-1 group-data-title-alone/side-panel-title:hidden">
              {controls}
            </div>
          </>,
          title
        )
      )}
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
      className="flex shrink-0 items-center justify-center rounded-md border border-border p-1.5 text-muted-foreground text-xs [@container_assistant_(width<18rem)]:p-1 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11 group-data-plain/assistant:size-10 group-data-plain/assistant:border-0 group-data-plain/assistant:[&_svg]:size-4.5"
    >
      {children}
    </button>
  );
}
