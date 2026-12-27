/** Why a provider did not serve a model call. */
export const ProviderErrorCode = {
  /** The key or sign-in was refused, or has expired. */
  CredentialRejected: "credential-rejected",
  /**
   * The account may not use the model: its plan, its region, or a verification
   * the provider asks for. Also a model the provider no longer has. Neither
   * another try nor another key of the account helps.
   */
  ModelUnavailable: "model-unavailable",
  /** The account has no credit left. */
  OutOfCredit: "out-of-credit",
  /** The account has made too many requests for now. */
  RateLimited: "rate-limited",
  /** The provider is too busy for now. */
  Overloaded: "overloaded",
  /** No answer came, or it stopped coming: the network, the provider's server, or a fault with no other code. */
  Unreachable: "unreachable",
  /** The request is longer than the model takes. */
  ContextFull: "context-full",
  /** The provider or the model declined the request for what it holds. */
  Refused: "refused",
} as const;

/** Why a provider did not serve a model call. */
export type ProviderErrorCode = (typeof ProviderErrorCode)[keyof typeof ProviderErrorCode];

/** What a {@link ProviderError} carries beside its code. */
export interface ProviderErrorOptions {
  /** The provider's own words, kept for the transcript. It must hold no credential. */
  readonly detail?: string;
  /** Milliseconds the provider asked to wait before another call; `Infinity` when it asked for none. */
  readonly retryAfterMs?: number;
}

/** The one error a transport throws for a call its provider did not serve. */
export class ProviderError extends Error {
  readonly retryAfterMs?: number;

  constructor(
    readonly code: ProviderErrorCode,
    options: ProviderErrorOptions = {}
  ) {
    super(options.detail ?? code);
    this.name = "ProviderError";
    this.retryAfterMs = options.retryAfterMs;
  }
}
