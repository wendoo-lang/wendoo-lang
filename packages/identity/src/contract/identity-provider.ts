/** A person as one identity provider knows them. */
export interface Profile {
  /** The id of the provider that signed the person in. */
  readonly providerId: string;
  /** The provider's permanent id for the person. Names can change; this does not. */
  readonly userId: string;
  readonly name: string;
  readonly pictureUrl?: string;
}

/** How a sign-in ended. `cancelled` when the person refused, ended the wait, or began another sign-in. */
export type SignInResult = "signed-in" | "cancelled" | "failed";

/** One way to sign in to the app. */
export interface IdentityProvider {
  /** Stable id, for example "huggingface". */
  readonly id: string;
  readonly displayName: string;
  /** The address of the provider's own site, where a browser can still be signed in after `signOut`. */
  readonly website: string;
  /** Who is signed in here. Stays through an expired credential, until sign-out. The same object until it changes. */
  profile(): Profile | undefined;
  /** Sign in with a popup. Call it directly from a click. `signal` ends the wait for its answer. */
  signIn(signal: AbortSignal): Promise<SignInResult>;
  /**
   * Whether to show a sign-in as under way. False again when the person seems to
   * have left its window without an answer, though the sign-in still stands and
   * can be finished there.
   */
  isWaiting(): boolean;
  signOut(): Promise<void>;
  /** Called when anything this provider reports changes. Returns the function that ends the subscription. */
  subscribe(listener: () => void): () => void;
}

/** The person's choice between a sign-in that lasts until they sign out and one that ends with the tab. */
export interface StaySignedIn {
  isOn(): boolean;
  /** Change the setting. A sign-in that stands is kept the new way from now on. */
  set(on: boolean): void;
}
