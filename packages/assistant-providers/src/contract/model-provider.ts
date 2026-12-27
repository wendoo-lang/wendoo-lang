import type { ModelTransport, ProviderErrorOptions } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { SignInResult, StaySignedIn } from "@wendoo/identity";

/** One way to reach a model. */
export interface ModelProvider {
  /** Stable id, for example `anthropic`. */
  readonly id: string;
  readonly displayName: string;
  readonly guide: ProviderGuide;
  readonly access: KeyAccess | SessionAccess | ServerAccess;
  /** Longest silence of a model call, in milliseconds, before it is given up. Absent where the harness's own limit serves. */
  readonly silenceMs?: number;
  /**
   * Make one small real request, which costs the person next to nothing.
   * Rejects with a `ProviderError` when `connection` cannot serve the assistant
   * now, whose code tells a refused credential from an account that cannot pay or
   * may not use the model.
   */
  check(connection: ProviderConnection, signal: AbortSignal): Promise<void>;
  /** A transport for one conversation. It holds the reasoning of the turns it wrote. */
  createTransport(connection: ProviderConnection): ModelTransport;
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
  state(): "ready" | "signed-out" | "expired" | "needs-permission";
  /** Sign in, or ask for the missing permission. Call it directly from a click. `signal` ends the wait for an answer. */
  request(signal: AbortSignal): Promise<SignInResult>;
  /**
   * Whether to show a sign-in as under way. False again when the person seems to
   * have left its window, though it can still be finished there.
   */
  isWaiting(): boolean;
  /** The "stay signed in" setting; absent where the person is not offered it. */
  readonly staySignedIn?: StaySignedIn;
  /** Calls `listener` whenever anything here may have changed. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/** The person runs the model, on this computer or on another of their network. */
export interface ServerAccess {
  readonly kind: "server";
  /** Addresses to offer, each named for the program that serves there unless it is set otherwise. */
  readonly suggestedAddresses: readonly SuggestedAddress[];
  /**
   * The language models of the server at `address`, which is taken as the person
   * wrote it. Loads none of them. Rejects with a `ProviderError`, and with a
   * {@link ServerError} where more is known.
   */
  models(address: string, token: string | undefined, signal: AbortSignal): Promise<readonly ServedModel[]>;
}

/** An address a server is commonly found at. */
export interface SuggestedAddress {
  readonly name: string;
  readonly address: string;
}

/** One model of the person's server. */
export interface ServedModel {
  readonly id: string;
  /** Whether it can call tools; absent where the server does not say. */
  readonly callsTools?: boolean;
  /** Tokens of context it is loaded with; absent where it is not loaded or the server does not say. */
  readonly contextLength?: number;
  /** Most tokens of context it can be loaded with; absent where the server does not say. */
  readonly maxContextLength?: number;
}

/**
 * What is wrong between the page and the person's server: the address is not
 * one, the browser was told not to let the page reach it, something else
 * answers there, the server does not have the model, or it could not run it.
 */
export type ServerFault =
  | "not-an-address"
  | "permission-denied"
  | "not-a-model-server"
  | "model-missing"
  | "model-failed";

/** An `unreachable` failure of a server whose cause is known. */
export class ServerError extends ProviderError {
  constructor(
    readonly fault: ServerFault,
    options: ProviderErrorOptions = {}
  ) {
    super(ProviderErrorCode.Unreachable, { detail: fault, ...options });
    this.name = "ServerError";
  }
}

/** What a transport reaches its model with, of the same kind as the provider's access. The harness never receives one. */
export type ProviderConnection = KeyConnection | SessionConnection | ServerConnection;

/** A key the person pasted. */
export interface KeyConnection {
  readonly kind: "key";
  readonly key: string;
}

/** The sign-in the provider was made with, which holds the credential itself. */
export interface SessionConnection {
  readonly kind: "session";
}

/** A model on the person's own server. */
export interface ServerConnection {
  readonly kind: "server";
  /** The server's address as the person wrote it. */
  readonly address: string;
  /** The {@link ServedModel.id} of the model. */
  readonly model: string;
  /** The server's own token, for one that requires it. */
  readonly token?: string;
}

/** How a person gets access, written by the provider and drawn by the app. */
export interface ProviderGuide {
  /** Markdown, keyed by locale. `en` is always there. */
  readonly body: Readonly<Record<string, string>>;
  /**
   * What to check when the provider cannot be reached, where that is the
   * person's to fix. Markdown, keyed by locale. `en` is there when any is.
   */
  readonly unreachable?: Readonly<Record<string, string>>;
  readonly links: readonly ProviderLink[];
}

/** A page of the provider's own site. */
export interface ProviderLink {
  readonly purpose: "get-access" | "billing" | "revoke";
  readonly url: string;
}
