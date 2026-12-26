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
export interface ProviderNews {
  readonly providerId: string;
  /** `saved` for access given or replaced there, `cleared` for access removed, `chosen` for the provider put in use. */
  readonly change: "saved" | "cleared" | "chosen";
}

/**
 * Where an app keeps the person's access to each provider, and which provider
 * they use. A provider is only ever handed its own access. The choice holds no
 * credential; keep it apart from the access.
 */
export interface ProviderStorage {
  load(providerId: string): StoredAccess | undefined;
  /** Keep `access`, in place of any kept for the provider before. */
  save(providerId: string, access: StoredAccess): void;
  /** Forget the access kept for the provider, in this tab and in every other. */
  clear(providerId: string): void;
  /** The id of the provider the person uses; `undefined` while none was ever chosen on this device. */
  loadChoice(): string | undefined;
  saveChoice(providerId: string): void;
  /**
   * Call `listener` after another tab saved or cleared access, or chose a
   * provider, once {@link load} and {@link loadChoice} answer with what stands
   * since. This tab's own changes are not reported. Returns the unsubscribe function.
   */
  subscribe(listener: (news: ProviderNews) => void): () => void;
}
