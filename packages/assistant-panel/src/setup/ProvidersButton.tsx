import { type ComponentProps, type ReactNode, useRef, useState } from "react";
import type { Assistant } from "../assistant/assistant";
import { ProvidersDialog } from "./ProvidersDialog";

/** Props for {@link AssistantProvidersButton}: those of a button, which the app names and styles, and what the dialog needs. */
export interface AssistantProvidersButtonProps
  extends Omit<ComponentProps<"button">, "ref" | "type" | "onClick" | "aria-haspopup"> {
  assistant: Assistant;
  /** Draws a provider's guide: trusted markdown with links and nested lists. */
  renderGuide: (markdown: string) => ReactNode;
}

/**
 * A plain button that opens the providers dialog, whether or not a provider is
 * in use, and has the keyboard back when the dialog closes. It can stand in a
 * line of text.
 */
export function AssistantProvidersButton({ assistant, renderGuide, ...props }: AssistantProvidersButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button {...props} ref={button} type="button" aria-haspopup="dialog" onClick={() => setIsOpen(true)} />
      <ProvidersDialog
        providers={assistant.providers}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        forUse
        renderGuide={renderGuide}
        onReturnKeyboard={() => button.current?.focus()}
      />
    </>
  );
}
