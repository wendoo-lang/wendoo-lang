import { cn } from "@wendoo/ui/lib/utils";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { boxOutlineClasses, boxPlaceClasses } from "../conversation/RequestBox";
import { SurfaceFrame } from "../SurfaceFrame";
import { LoadAgain } from "../setup/LoadAgain";
import type { ProviderStanding, Providers } from "../setup/providers";
import { AssistantGlyph } from "./glyphs";

/**
 * What stands in the panel while the conversation does not: that a provider is
 * needed, or that the code of the one in use did not load.
 */
export function NoConversation({
  name,
  providers,
  inUse,
  controls,
  isPlain,
  heading,
  onChoose,
  onLeave,
}: {
  name: string;
  providers: Providers;
  /** The provider in use, whose code did not load; absent while none is in use. */
  inUse: ProviderStanding | undefined;
  /** What stands at the end of the header. */
  controls: ReactNode;
  /** Whether it stands without a frame, and its header without the name. */
  isPlain: boolean;
  /** Set to the heading, which can hold the keyboard. */
  heading: RefObject<HTMLHeadingElement | null>;
  /** Take the person to the choice of a provider. */
  onChoose: () => void;
  /** Called on Escape. */
  onLeave: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;

  // Served at the window, whose capture pass runs ahead of the document the
  // editor listens for Escape on, so the press leaves this and not the editor.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || !(event.target instanceof Node)) return;
      if (!frame.current?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      leave.current();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, []);

  return (
    <SurfaceFrame ref={frame} name={name} controls={controls} isPlain={isPlain}>
      <div className="flex min-h-0 grow flex-col items-start gap-3 overflow-y-auto px-3 py-4 text-sm text-foreground">
        <h2 ref={heading} tabIndex={-1} className="font-semibold outline-none">
          {inUse ? "The assistant did not load" : "Connect the assistant"}
        </h2>
        {inUse ? (
          <LoadAgain onLoadAgain={() => void providers.load(inUse.listed.id)} />
        ) : (
          <>
            <p>
              The assistant changes a brain for you when you say what you want. It needs a provider: an account of your
              own with an AI service, or a model you run yourself.
            </p>
            <button
              type="button"
              data-assistant-choose-provider
              onClick={onChoose}
              className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground pointer-coarse:min-h-11"
            >
              Choose a provider
            </button>
          </>
        )}
      </div>
    </SurfaceFrame>
  );
}

/** The way to a provider in a folded panel while none is in use: one button in the place of the request box. */
export function SetUpAssistant({
  name,
  isPlain,
  button,
  onChoose,
}: {
  name: string;
  /** Whether it stands without a frame. */
  isPlain: boolean;
  /** Set to the button. */
  button: RefObject<HTMLButtonElement | null>;
  /** Take the person to the choice of a provider. */
  onChoose: () => void;
}) {
  return (
    <SurfaceFrame name={name} controls={undefined} isPlain={isPlain} isFolded>
      <div className={boxPlaceClasses}>
        <button
          ref={button}
          type="button"
          data-assistant-choose-provider
          aria-haspopup="dialog"
          onClick={onChoose}
          className={cn(boxOutlineClasses, "flex min-h-13.5 w-full items-center justify-center gap-2.5 font-medium")}
        >
          <AssistantGlyph />
          Set up the assistant
        </button>
      </div>
    </SurfaceFrame>
  );
}
