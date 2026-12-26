import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AssistantSurfaceProps } from "../AssistantSurface";
import { AssistantSurface } from "../AssistantSurface";
import { useAssistant } from "../assistant-context";
import { SurfaceFrame } from "../SurfaceFrame";
import type { InPageAssistant } from "./in-page-assistant";
import { KeySetup } from "./KeySetup";
import type { ProviderAccessState } from "./provider-access";
import { endingReason } from "./words";

/** What the host tells the surface of an assistant that runs in its page. */
export interface InPageAssistantSurfaceProps extends Omit<AssistantSurfaceProps, "endingReasons" | "headerControl"> {
  assistant: InPageAssistant;
  /** Draws the provider's guide: trusted markdown with links and nested lists. */
  renderGuide: (markdown: string) => ReactNode;
}

/** The look of the small controls the header carries. */
const headerControlClasses =
  "flex shrink-0 items-center justify-center rounded-md border border-border p-1.5 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11";

/** The mark the control leading to the key carries. */
function KeyGlyph() {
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
      <circle cx="5" cy="11" r="3" />
      <path d="M7.2 8.8 13.5 2.5M11 5l2 2" />
    </svg>
  );
}

/**
 * The conversation surface of an assistant that runs in the page, with the
 * setup standing in its place while there is no key. Mounting it loads the
 * provider. Mount it under the `AssistantProvider` that was given
 * `assistant.connect`.
 */
export function InPageAssistantSurface({ assistant, renderGuide, ...surface }: InPageAssistantSurfaceProps) {
  const { access } = assistant;
  const { record, stopAll } = useAssistant();
  const state = useSyncExternalStore(access.subscribe, access.getState, access.getState);
  const [isAtKey, setIsAtKey] = useState(false);
  /** How many times something the person did here changed what stands. Each moves the keyboard as an open of the panel does. */
  const [moves, setMoves] = useState(0);
  const [announced, setAnnounced] = useState("");

  useEffect(() => access.open(), [access]);

  const goTo = useCallback((key: boolean) => {
    setIsAtKey(key);
    setMoves((count) => count + 1);
  }, []);
  const changeKey = useCallback(() => {
    setAnnounced("");
    goTo(true);
  }, [goTo]);

  const isConversing = state.kind === "ready" && !isAtKey;
  const opensByPerson = moves === 0 ? surface.opensByPerson : (surface.opensByPerson ?? 0) + moves;
  const provider = state.kind === "ready" ? state.provider : undefined;
  const endings = record && assistant.endings(record.brainId);
  const endingReasons = useMemo(
    () => provider && endings?.map((ending) => endingReason(ending, provider, changeKey)),
    [provider, endings, changeKey]
  );

  return (
    <>
      <output className="sr-only">{announced}</output>
      {!isConversing && (
        <SetupSurface
          name={surface.name}
          state={state}
          assistant={assistant}
          renderGuide={renderGuide}
          opensByPerson={opensByPerson}
          onLeave={() => (state.kind === "ready" ? goTo(false) : surface.onLeaveIntent?.())}
          onConnected={() => {
            setAnnounced("The assistant is connected.");
            goTo(false);
          }}
          onRemove={() => {
            stopAll();
            access.disconnect();
            setAnnounced("The key is removed.");
            goTo(false);
          }}
        />
      )}
      {/* The conversation stays mounted behind the setup, so what is typed in it is kept. */}
      <div className={isConversing ? "contents" : "hidden"}>
        <AssistantSurface
          {...surface}
          opensByPerson={opensByPerson}
          endingReasons={endingReasons}
          headerControl={
            provider && (
              <button
                type="button"
                data-assistant-key-control
                onClick={changeKey}
                aria-label={`Your ${provider.displayName} key`}
                title={`Your ${provider.displayName} key`}
                className={headerControlClasses}
              >
                <KeyGlyph />
              </button>
            )
          }
        />
      </div>
    </>
  );
}

/** What stands in the region while the conversation does not. */
function SetupSurface({
  name,
  state,
  assistant,
  renderGuide,
  opensByPerson,
  onLeave,
  onConnected,
  onRemove,
}: {
  name: string;
  state: ProviderAccessState;
  assistant: InPageAssistant;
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
          <button type="button" data-assistant-key-back onClick={onLeave} className={`${headerControlClasses} px-2`}>
            Back
          </button>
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
              onClick={() => assistant.access.open()}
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
            access={assistant.access}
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
