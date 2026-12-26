import { Button } from "@wendoo/ui/ui/button";
import { type ReactNode, useId, useRef, useState, useSyncExternalStore } from "react";
import type { Assistant } from "../assistant/assistant";
import { ProvidersDialog } from "../setup/ProvidersDialog";
import { costText, troubleText } from "../setup/words";

/** What an app's settings give the assistant's row of them. */
export interface AssistantSettingsProps {
  assistant: Assistant;
  /** Draws a provider's guide: trusted markdown with links and nested lists. */
  renderGuide: (markdown: string) => ReactNode;
}

/**
 * The assistant's row of an app's settings: the provider in use, and the way to
 * the providers dialog, which opens over the settings. What is done there takes
 * effect at once.
 */
export function AssistantSettings({ assistant, renderGuide }: AssistantSettingsProps) {
  const { providers } = assistant;
  const { inUse } = useSyncExternalStore(providers.subscribe, providers.getState, providers.getState);
  const [isManaging, setIsManaging] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  return (
    <section
      data-assistant-settings={inUse?.listed.id ?? ""}
      aria-labelledby={headingId}
      className="flex items-center justify-between gap-3 text-sm"
    >
      <div className="min-w-0">
        <h3 id={headingId} className="font-medium">
          Assistant
        </h3>
        <p className="text-muted-foreground">
          {inUse ? `In use: ${inUse.listed.displayName}. ${costText(inUse.listed)}.` : "No provider is in use."}
        </p>
        {inUse?.access && inUse.trouble && (
          <p className="text-destructive">{troubleText(inUse.trouble, inUse.access.connection)}</p>
        )}
      </div>
      <Button
        ref={button}
        type="button"
        variant="outline"
        size="sm"
        data-assistant-manage-providers
        aria-haspopup="dialog"
        className="shrink-0"
        onClick={() => setIsManaging(true)}
      >
        Manage providers
      </Button>
      <ProvidersDialog
        providers={providers}
        isOpen={isManaging}
        onOpenChange={setIsManaging}
        forUse={false}
        renderGuide={renderGuide}
        onReturnKeyboard={() => button.current?.focus()}
      />
    </section>
  );
}
