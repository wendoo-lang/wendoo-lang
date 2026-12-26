import type { ModelProvider } from "@wendoo/assistant-providers";
import type { TelemetryProvider } from "@wendoo/core/telemetry";
import { createDefaultTelemetryProvider } from "@wendoo/core/telemetry";
import type { KeyStorage } from "../setup/provider-access";
import { ProviderAccess } from "../setup/provider-access";
import type { BrainConversationOptions } from "./brain-conversation";
import { BrainConversation } from "./brain-conversation";

/** What an app builds its assistant over. */
export interface AssistantOptions extends Pick<BrainConversationOptions, "manifest" | "workspace" | "activity"> {
  /**
   * Loads the provider the assistant runs on, called when the assistant is first
   * opened. Import the provider's entry in here, so the page does not load the
   * vendor's code before it is wanted.
   */
  readonly loadProvider: () => Promise<ModelProvider>;
  readonly keyStorage: KeyStorage;
  /** Where usage events are reported. Absent reports none. */
  readonly telemetry?: TelemetryProvider;
}

/**
 * The assistant of an app: the person's way into its provider, and one
 * conversation per brain, kept in memory for as long as the page lives. A key
 * that is gone stops every turn, whoever removed it. Build one for the app with
 * {@link createAssistant} and hand it to an `AssistantPanel`.
 */
export class Assistant {
  readonly access: ProviderAccess;
  private readonly conversations = new Map<string, BrainConversation>();
  private readonly conversationOptions: BrainConversationOptions;
  private readonly listeners = new Set<() => void>();

  constructor({ activity, keyStorage, loadProvider, manifest, telemetry, workspace }: AssistantOptions) {
    let ids = 0;
    this.access = new ProviderAccess(loadProvider, keyStorage);
    this.conversationOptions = {
      manifest,
      workspace,
      activity,
      access: this.access,
      telemetry: telemetry ?? createDefaultTelemetryProvider(),
      nextId: () => `${++ids}`,
      onChange: () => this.notify(),
    };
    this.access.subscribe(() => {
      if (this.access.getState().kind === "setup") this.stopAll();
    });
  }

  /** Call `listener` whenever a conversation changes or another takes its place. Returns the unsubscribe function. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The conversation about the brain `brainId`, a new one where there is none yet. */
  conversation(brainId: string): BrainConversation {
    const held = this.conversations.get(brainId);
    if (held) return held;
    const made = new BrainConversation(brainId, this.conversationOptions);
    this.conversations.set(brainId, made);
    return made;
  }

  /**
   * Begin a new conversation about the brain `brainId`, forgetting the one it
   * has: its running turn stops, what waits is dropped, and what is typed in the
   * box stays. Name the turn whose request is to be kept for the box as `turnId`.
   */
  startOver(brainId: string, turnId?: string): void {
    const start = this.conversation(brainId).close(turnId);
    this.conversations.set(brainId, new BrainConversation(brainId, this.conversationOptions, start));
    this.notify();
  }

  /** Stop every running turn, whatever brain it is about, and drop what waits. Call it as the editor closes. */
  stopAll(): void {
    for (const conversation of this.conversations.values()) conversation.stopAll();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

/** Build the assistant an app runs in its page. Nothing is loaded or sent until it is opened. */
export function createAssistant(options: AssistantOptions): Assistant {
  return new Assistant(options);
}
