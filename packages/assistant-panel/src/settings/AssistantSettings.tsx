import { Button } from "@wendoo/ui/ui/button";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Assistant } from "../assistant/assistant";
import { useAccessChange } from "../setup/access-change";
import { KeySetup, RemovalNote, RemoveKeyButton } from "../setup/KeySetup";
import { LoadAgain } from "../setup/LoadAgain";
import { connectedText, standingKeyText } from "../setup/words";

/** What an app's settings give the assistant's section of them. */
export interface AssistantSettingsProps {
  assistant: Assistant;
  /** Draws the provider's guide: trusted markdown with links and nested lists. */
  renderGuide: (markdown: string) => ReactNode;
  /**
   * Whether the setup stands in place of the section. The app holds it, hides
   * its other settings while it is `true`, and sets it to `false` on Escape.
   */
  isSettingUp: boolean;
  /** Called to open the setup, and to go back to the settings from it. */
  onSettingUpChange: (isSettingUp: boolean) => void;
}

/**
 * The assistant's section of an app's settings: which provider it runs on, how
 * long the person's key is kept, and the setup where a key is given or replaced.
 * What is done here takes effect at once. Mounting it loads the provider. Stand
 * it in a flex column of bounded height, which the setup fills and scrolls in.
 */
export function AssistantSettings({ assistant, renderGuide, isSettingUp, onSettingUpChange }: AssistantSettingsProps) {
  const { access } = assistant;
  const state = useSyncExternalStore(access.subscribe, access.getState, access.getState);
  const root = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasSettingUp = useRef(isSettingUp);
  const [announced, setAnnounced] = useState("");
  const headingId = useId();

  useEffect(() => access.open(), [access]);

  useAccessChange(state.kind, root, ({ said, heldKeyboard }) => {
    setAnnounced(said);
    if (isSettingUp) onSettingUpChange(false);
    else if (heldKeyboard) heading.current?.focus();
  });

  useLayoutEffect(() => {
    if (wasSettingUp.current === isSettingUp) return;
    wasSettingUp.current = isSettingUp;
    if (isSettingUp) setAnnounced("");
    heading.current?.focus();
  }, [isSettingUp]);

  const isAtSetup = isSettingUp && (state.kind === "setup" || state.kind === "ready");
  return (
    <section
      ref={root}
      data-assistant-settings={state.kind}
      aria-labelledby={isAtSetup ? undefined : headingId}
      className={isAtSetup ? "-mx-3 flex min-h-0 grow flex-col" : "flex flex-col items-start gap-2 text-sm"}
    >
      <output className="sr-only">{announced}</output>
      {isAtSetup ? (
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-assistant-settings-back
            className="mx-3 shrink-0 self-start"
            onClick={() => onSettingUpChange(false)}
          >
            Back to settings
          </Button>
          <KeySetup
            access={access}
            state={state}
            heading={heading}
            renderGuide={renderGuide}
            onConnected={() => {
              setAnnounced(connectedText);
              onSettingUpChange(false);
            }}
          />
        </>
      ) : (
        <>
          <h3 ref={heading} id={headingId} tabIndex={-1} className="font-semibold outline-none">
            Assistant
          </h3>
          {state.kind === "loading" && <p className="text-muted-foreground">Loading...</p>}
          {state.kind === "unavailable" && (
            <>
              <p>The assistant did not load.</p>
              <LoadAgain access={access} />
            </>
          )}
          {state.kind === "setup" && (
            <>
              <p>The assistant has no key. It runs on {state.provider.displayName}, with a key of your own.</p>
              <Button type="button" size="sm" data-assistant-key-add onClick={() => onSettingUpChange(true)}>
                Add a key
              </Button>
            </>
          )}
          {state.kind === "ready" && (
            <>
              <p>{standingKeyText(state.provider, state.remembered)}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-assistant-key-replace
                  onClick={() => onSettingUpChange(true)}
                >
                  Replace key
                </Button>
                <RemoveKeyButton access={access} />
              </div>
              <RemovalNote provider={state.provider} />
            </>
          )}
          {(state.kind === "setup" || state.kind === "ready") && (
            <p className="text-xs text-muted-foreground">
              Adding, replacing or removing a key takes effect at once, without Save.
            </p>
          )}
        </>
      )}
    </section>
  );
}
