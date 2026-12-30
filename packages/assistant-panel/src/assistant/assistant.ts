import type { TelemetryProvider } from "@wendoo/core/telemetry";
import { createDefaultTelemetryProvider } from "@wendoo/core/telemetry";
import type { ProviderStorage } from "../setup/provider-storage";
import type { ListedProvider } from "../setup/providers";
import { Providers } from "../setup/providers";
import type { BrainConversationOptions } from "./brain-conversation";
import { BrainConversation } from "./brain-conversation";

/** What an app builds its assistant over. */
export interface AssistantOptions extends Pick<BrainConversationOptions, "manifest" | "workspace" | "activity"> {
  /** The providers the person can choose from, in the order they are listed. */
  readonly providers: readonly ListedProvider[];
  readonly storage: ProviderStorage;
  /**
   * Names what the open brain belongs to: a scope that brain ids are unique
   * within, such as the document that holds the brains. Read each time a
   * conversation is asked for. Absent where no two brains of the app share an id.
   */
  readonly scope?: () => string | undefined;
  /** Where usage events are reported. Absent reports none. */
  readonly telemetry?: TelemetryProvider;
}

/**
 * The assistant of an app: the person's way into its providers, and one
 * conversation per brain of each scope, kept in memory for as long as the page lives. Access
 * that is gone stops the turns that run on it, whoever removed it. Build one for
 * the app with {@link createAssistant} and hand it to an `AssistantPanel`.
 */
export class Assistant {
  readonly providers: Providers;
  /** Every conversation by {@link keyOf} its scope and brain. */
  private readonly conversations = new Map<string, BrainConversation>();
  private readonly scope: () => string | undefined;
  private readonly conversationOptions: BrainConversationOptions;
  private readonly listeners = new Set<() => void>();

  constructor({ activity, manifest, providers, scope, storage, telemetry, workspace }: AssistantOptions) {
    let ids = 0;
    const reporting = telemetry ?? createDefaultTelemetryProvider();
    this.providers = new Providers(providers, storage, reporting);
    this.scope = scope ?? (() => undefined);
    this.conversationOptions = {
      manifest,
      workspace,
      activity,
      providers: this.providers,
      telemetry: reporting,
      nextId: () => `${++ids}`,
      onChange: () => this.notify(),
    };
    this.providers.onAccessGone((providerId) => {
      const canGoOn = this.providers.getState().inUse?.access !== undefined;
      for (const conversation of this.conversations.values()) conversation.accessGone(providerId, canGoOn);
    });
    this.providers.onSignInEnd((result) => {
      if (result === "failed") return;
      for (const conversation of this.conversations.values()) {
        if (result === "signed-in") conversation.sendHeld();
        else conversation.takeBackHeld();
      }
    });
    // Whatever else ends the need to sign in was not asked for to send anything.
    this.providers.subscribe(() => {
      if (this.providers.needsSignIn() || this.providers.isSigningIn()) return;
      for (const conversation of this.conversations.values()) conversation.takeBackHeld();
    });
  }

  /** Call `listener` whenever a conversation changes or another takes its place. Returns the unsubscribe function. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The conversation about the brain `brainId` of the scope that is open, a new one where there is none yet. */
  conversation(brainId: string): BrainConversation {
    const key = this.keyOf(brainId);
    const held = this.conversations.get(key);
    if (held) return held;
    const made = new BrainConversation(brainId, this.conversationOptions);
    this.conversations.set(key, made);
    return made;
  }

  /**
   * Whether a turn about the brain `brainId` of the scope that is open runs.
   * {@link subscribe} tells of its start and its end. A stopped turn runs until
   * it has ended, and a tool call that was under way can finish even after that.
   */
  isTurnRunning(brainId: string): boolean {
    return this.conversations.get(this.keyOf(brainId))?.isTurnRunning() ?? false;
  }

  /** Stop the running turn about the brain `brainId` of the scope that is open, if there is one. What waits behind it runs next. */
  stopTurn(brainId: string): void {
    this.conversations.get(this.keyOf(brainId))?.stop();
  }

  /**
   * Begin a new conversation about the brain `brainId` of the scope that is open, forgetting the one it
   * has: its running turn stops, what waits is dropped, and what is typed in the
   * box stays. Name the turn whose request is to be kept for the box as `turnId`.
   */
  startOver(brainId: string, turnId?: string): void {
    const start = this.conversation(brainId).close(turnId);
    this.conversations.set(this.keyOf(brainId), new BrainConversation(brainId, this.conversationOptions, start));
    this.notify();
  }

  /**
   * Forget every conversation of every scope, stopping its turn, with what is typed in its box.
   * Call it when the person they belong to is signed in no more. A request held
   * for the sign-in that brought in another person stays, since that person sent it.
   */
  forgetConversations(): void {
    for (const [key, conversation] of this.conversations) {
      const start = conversation.leave();
      this.conversations.set(key, new BrainConversation(conversation.brainId, this.conversationOptions, start));
    }
    this.notify();
  }

  /**
   * Stop every running turn, whatever brain it is about, and drop what waits. A
   * request held for a sign-in goes back in its box. Call it as the editor closes.
   */
  stopAll(): void {
    for (const conversation of this.conversations.values()) conversation.stopAll();
  }

  private keyOf(brainId: string): string {
    return JSON.stringify([this.scope(), brainId]);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

/** Build the assistant an app runs in its page. Nothing is loaded or sent until it is opened. */
export function createAssistant(options: AssistantOptions): Assistant {
  return new Assistant(options);
}
