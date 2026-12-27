import { Button } from "@wendoo/ui/ui/button";
import { Fragment, type ReactNode, useId, useRef, useState, useSyncExternalStore } from "react";
import type { Assistant } from "../assistant/assistant";
import { AssistantGlyph } from "../panel/glyphs";
import { ProvidersDialog } from "../setup/ProvidersDialog";

/** What an app's home screen gives the assistant's part of it. */
export interface AssistantIntroductionProps {
  assistant: Assistant;
  /** Something a person could ask for in this app, in their own words. */
  exampleRequest: string;
  /** Draws a provider's guide: trusted markdown with links and nested lists. */
  renderGuide: (markdown: string) => ReactNode;
}

/**
 * What an app's home screen says of the assistant, with the providers the app
 * offers by name. While no provider is in use
 * it offers the providers dialog, which opens over the screen.
 */
export function AssistantIntroduction({ assistant, exampleRequest, renderGuide }: AssistantIntroductionProps) {
  const { providers } = assistant;
  const { all, inUse } = useSyncExternalStore(providers.subscribe, providers.getState, providers.getState);
  /** Whether the dialog is open; absent until it is first opened. */
  const [isSettingUp, setIsSettingUp] = useState<boolean>();
  const heading = useRef<HTMLHeadingElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col items-start gap-3 rounded-lg border border-border bg-panel px-4 py-3 text-sm sm:flex-row sm:items-center sm:gap-4"
    >
      <div className="flex min-w-0 flex-1 gap-3">
        <span className="mt-0.5 shrink-0 text-primary [&>svg]:h-5 [&>svg]:w-5">
          <AssistantGlyph />
        </span>
        <div className="min-w-0">
          <h2 ref={heading} id={headingId} tabIndex={-1} className="font-semibold outline-none">
            Or ask the assistant
          </h2>
          <p className="mt-0.5 text-muted-foreground">
            Open a brain and say what you want, such as "{exampleRequest}". The assistant can change the rules, explain
            what a brain does, or suggest what to add next. It runs on an AI provider you choose.
          </p>
          <p className="mt-1.5 text-muted-foreground">
            Providers:
            {all.map(({ listed }, index) => (
              <Fragment key={listed.id}>
                {" "}
                <span className="whitespace-nowrap">
                  {listed.displayName}
                  {index < all.length - 1 && ","}
                </span>
              </Fragment>
            ))}
          </p>
        </div>
      </div>
      {!inUse && (
        <Button
          ref={button}
          type="button"
          variant="outline"
          size="sm"
          data-assistant-set-up
          aria-haspopup="dialog"
          className="shrink-0"
          onClick={() => setIsSettingUp(true)}
        >
          Set up the assistant
        </Button>
      )}
      {isSettingUp !== undefined && (
        <ProvidersDialog
          providers={providers}
          isOpen={isSettingUp}
          onOpenChange={setIsSettingUp}
          forUse
          renderGuide={renderGuide}
          // The button is gone once a provider is in use.
          onReturnKeyboard={() => (button.current ?? heading.current)?.focus()}
        />
      )}
    </section>
  );
}
