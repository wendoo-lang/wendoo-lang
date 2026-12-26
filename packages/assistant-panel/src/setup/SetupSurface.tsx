import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { HeaderButton, SurfaceFrame } from "../SurfaceFrame";
import { KeySetup } from "./KeySetup";
import { LoadAgain } from "./LoadAgain";
import type { ProviderAccess, ProviderAccessState } from "./provider-access";

/**
 * What stands in the panel while the conversation does not: the wait for the
 * provider's code, the setup that takes a key, or the key that stands.
 */
export function SetupSurface({
  name,
  state,
  access,
  heading,
  renderGuide,
  onLeave,
  onConnected,
}: {
  name: string;
  state: ProviderAccessState;
  access: ProviderAccess;
  /** Set to the heading, which can hold the keyboard. */
  heading: RefObject<HTMLHeadingElement | null>;
  renderGuide: (markdown: string) => ReactNode;
  /** Called on Escape: go back to the conversation, or out of the region when there is none. */
  onLeave: () => void;
  onConnected: () => void;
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

  const headingClasses = "shrink-0 px-3 pt-4 pb-2 text-sm font-semibold text-foreground outline-none";
  return (
    <SurfaceFrame
      ref={frame}
      name={name}
      controls={
        state.kind === "ready" && (
          <HeaderButton data-assistant-key-back label="Back to the conversation" onClick={onLeave}>
            Back
          </HeaderButton>
        )
      }
    >
      {state.kind === "loading" && (
        <h2 ref={heading} tabIndex={-1} className={`${headingClasses} text-muted-foreground`}>
          Waking up...
        </h2>
      )}
      {state.kind === "unavailable" && (
        <>
          <h2 ref={heading} tabIndex={-1} className={headingClasses}>
            The assistant did not load
          </h2>
          <div className="px-3">
            <LoadAgain access={access} />
          </div>
        </>
      )}
      {(state.kind === "setup" || state.kind === "ready") && (
        <KeySetup access={access} state={state} heading={heading} renderGuide={renderGuide} onConnected={onConnected} />
      )}
    </SurfaceFrame>
  );
}
