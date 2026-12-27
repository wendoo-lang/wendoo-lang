/** What a sign-in window came back with. */
export interface SignInAnswer {
  readonly kind: "answer";
  /** Names the attempt the answer belongs to. */
  readonly state: string;
  /** The one-time code to trade for tokens; absent when there is none to trade. */
  readonly code?: string;
  /** The OAuth error code, `access_denied` when the person refused. */
  readonly error?: string;
}

/** A person signed out of a provider, which holds in every tab of theirs. */
export interface SignedOut {
  readonly kind: "signed-out";
  readonly providerId: string;
  readonly userId: string;
}

/** What the pages of one origin tell each other. Never holds a token. */
export type SignInMessage = SignInAnswer | SignedOut;
