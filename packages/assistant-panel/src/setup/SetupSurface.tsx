import { type ReactNode, useEffect, useRef } from "react";
import { HeaderButton, SurfaceFrame } from "../SurfaceFrame";
import { KeySetup } from "./KeySetup";
import type { ProviderAccess, ProviderAccessState } from "./provider-access";

/**
 * What stands in the panel while the conversation does not: the wait for the
 * provider's code, the setup that takes a key, or the key that stands.
 */
export function SetupSurface({
  name,
  state,
  access,
  renderGuide,
  opensByPerson,
  onLeave,
  onConnected,
  onRemove,
}: {
  name: string;
  state: ProviderAccessState;
  access: ProviderAccess;
  renderGuide: (markdown: string) => ReactNode;
  opensByPerson: number | undefined;
  /** Called on Escape: go back to the conversation, or out of the region when there is none. */
  onLeave: () => void;
  onConnected: () => void;
  onRemove: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  const { kind } = state;

  useEffect(() => {
    void kind;
    if (opensByPerson !== undefined) heading.current?.focus({ preventScroll: true });
  }, [opensByPerson, kind]);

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
        kind === "ready" && (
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
          <div className="flex flex-col items-start gap-3 px-3 text-sm text-foreground">
            <p>Check your connection, then try again. If that does not help, save your brain and reload the page.</p>
            <button
              type="button"
              data-assistant-load-again
              onClick={() => access.open()}
              className="rounded-md border border-border px-2 py-1 text-xs text-card-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            >
              Try again
            </button>
          </div>
        </>
      )}
      {(state.kind === "setup" || state.kind === "ready") && (
        <>
          <h2 ref={heading} tabIndex={-1} className={headingClasses}>
            {state.kind === "ready" ? `Your ${state.provider.displayName} key` : "Connect the assistant"}
          </h2>
          <KeySetup
            key={kind}
            provider={state.provider}
            access={access}
            standing={state.kind === "ready" ? state : undefined}
            renderGuide={renderGuide}
            onConnected={onConnected}
            onRemove={onRemove}
          />
        </>
      )}
    </SurfaceFrame>
  );
}
