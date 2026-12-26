import type { ModelTransport } from "@wendoo/assistant-harness";

/** One way to reach a model. */
export interface ModelProvider {
  /** Stable id, for example `anthropic`. */
  readonly id: string;
  readonly displayName: string;
  readonly guide: ProviderGuide;
  readonly access: KeyAccess | SessionAccess;
  /** The models offered to the person, the recommended one first. */
  models(connection: ProviderConnection, signal: AbortSignal): Promise<readonly ModelChoice[]>;
  /**
   * Make one small real request, which costs the person next to nothing.
   * Rejects with a `ProviderError` when `connection` cannot serve the model.
   */
  check(connection: ProviderConnection, modelId: string, signal: AbortSignal): Promise<void>;
  /** A transport for one conversation. It holds the reasoning of the turns it wrote. */
  createTransport(connection: ProviderConnection, modelId: string): ModelTransport;
}

/** The person pastes a key. */
export interface KeyAccess {
  readonly kind: "key";
  /** Whether `key` could be one. Catches an obvious mis-paste before any request is made. */
  looksValid(key: string): boolean;
}

/** Access comes from a sign-in the app holds and shares. */
export interface SessionAccess {
  readonly kind: "session";
  /** Whether the sign-in can serve the assistant now, and what is missing if not. */
  state(): "ready" | "signed-out" | "needs-permission";
  /** Sign in, or ask for the missing permission. Call it directly from a click. */
  request(): Promise<void>;
  /** The "stay signed in" setting; absent where the person is not offered it. */
  readonly staySignedIn?: StaySignedIn;
  /** Calls `listener` whenever {@link SessionAccess.state} may have changed. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/** Whether a sign-in outlasts the tab it was made in. */
export interface StaySignedIn {
  isOn(): boolean;
  set(on: boolean): void;
}

/** What a transport authenticates with, of the same kind as the provider's access. The harness never receives one. */
export type ProviderConnection = { readonly kind: "key"; readonly key: string } | { readonly kind: "session" };

/** How a person gets access, written by the provider and drawn by the app. */
export interface ProviderGuide {
  /** Markdown, keyed by locale. `en` is always there. */
  readonly body: Readonly<Record<string, string>>;
  readonly links: readonly ProviderLink[];
}

/** A page of the provider's own site. */
export interface ProviderLink {
  readonly purpose: "get-access" | "billing" | "revoke";
  readonly url: string;
}

/** A model a person can pick. */
export interface ModelChoice {
  /** The provider's id for the model. */
  readonly id: string;
  readonly displayName: string;
}
