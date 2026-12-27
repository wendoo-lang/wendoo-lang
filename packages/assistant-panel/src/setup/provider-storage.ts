import type { KeyConnection, ServerConnection } from "@wendoo/assistant-providers";

/** What a person gave that an app keeps for them: a key, or the model of a server of theirs. */
export type KeptConnection = KeyConnection | ServerConnection;

/** The access to one provider as an app keeps it. One object stands for one connection: a new key is a new object. */
export interface StoredAccess {
  readonly connection: KeptConnection;
  /** Whether it outlasts the tab. */
  readonly remembered: boolean;
}

/** What another tab of the app did about one provider. It never holds a credential. */
export interface ProviderChange {
  readonly providerId: string;
  /**
   * `saved` for access given or replaced there, `cleared` for access removed,
   * `chosen` for the provider put in use, `stopped` for one taken out of use
   * with its access left as it is.
   */
  readonly change: "saved" | "cleared" | "chosen" | "stopped";
}

/** What an app's storage tells of: another tab's change, or that {@link ProviderStorage.person} may answer anew. */
export type ProviderNews = ProviderChange | { readonly change: "person" };

/**
 * Where an app keeps the access to each provider, and which provider is used. A
 * provider is only ever handed its own access. The choice holds no credential;
 * keep it apart from the access.
 *
 * In an app with a sign-in, access and choice belong to the person signed in,
 * and what is given while nobody is belongs to everyone who uses the browser.
 * Every member answers for whoever is signed in as it is called: with what is
 * theirs, else with what is shared.
 */
export interface ProviderStorage {
  /**
   * Names the person signed in, the same for as long as it is the same person;
   * `undefined` while nobody is, and in an app without a sign-in. It has to
   * answer anew by the time a listener of the app's sign-in is called.
   */
  person(): string | undefined;
  load(providerId: string): StoredAccess | undefined;
  /** Whether what {@link load} answers with is shared, while somebody is signed in. `false` while nobody is. */
  isShared(providerId: string): boolean;
  /** Whether what is saved now will be shared: nobody is signed in, in an app where they could be. */
  savesShared(): boolean;
  /** Keep `access` for the person, in place of any of theirs, or as shared in place of any shared while nobody is signed in. */
  save(providerId: string, access: StoredAccess): void;
  /** Forget the access {@link load} answers with, in this tab and in every other. Shared access under a person's own stays. */
  clear(providerId: string): void;
  /**
   * The id of the provider in use: `undefined` while none was ever chosen, and
   * `null` once the person stopped using the one that was.
   */
  loadChoice(): string | null | undefined;
  /** Whether the person signed in stopped using the provider that was in use, and chose none since. `false` while nobody is signed in. */
  hasStopped(): boolean;
  /**
   * Keep the choice of the provider. One that `isSignIn`, reached with a sign-in,
   * becomes the shared choice as well where there never was one.
   */
  saveChoice(providerId: string, isSignIn: boolean): void;
  /** Keep that the person stopped using the provider, unless another has been chosen since. */
  clearChoice(providerId: string): void;
  /** Whether the person was told on this device that the provider spends what is in their account. */
  wasSpendingTold(providerId: string): boolean;
  noteSpendingTold(providerId: string): void;
  /**
   * Call `listener` after another tab changed what {@link load} or
   * {@link loadChoice} answers with here, and after a change of person, once they
   * answer with what stands since. What this tab saved, cleared or chose is not
   * reported. Returns the unsubscribe function.
   */
  subscribe(listener: (news: ProviderNews) => void): () => void;
}
