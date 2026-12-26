import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider, ProviderConnection } from "@wendoo/assistant-providers";

/** A provider and the person's way into it. One object stands for one connection: a new key is a new object. */
export interface ModelAccess {
  readonly provider: ModelProvider;
  readonly connection: ProviderConnection;
}

/** A key as an app keeps it. */
export interface StoredKey {
  readonly key: string;
  /** Whether it outlasts the tab. */
  readonly remembered: boolean;
}

/** Where an app keeps the person's keys, one per provider id. A provider is only ever handed its own. */
export interface KeyStorage {
  load(providerId: string): StoredKey | undefined;
  /** Keep `stored`, in place of any key kept for the provider before. */
  save(providerId: string, stored: StoredKey): void;
  clear(providerId: string): void;
}

/** Where the person stands with the provider the assistant runs on. */
export type ProviderAccessState =
  /** The provider's code is on its way. */
  | { readonly kind: "loading" }
  /** The provider's code could not be loaded. {@link ProviderAccess.open} tries again. */
  | { readonly kind: "unavailable" }
  /** The person has given no key. */
  | { readonly kind: "setup"; readonly provider: ModelProvider }
  | ({
      readonly kind: "ready";
      /** Whether the key outlasts the tab. */
      readonly remembered: boolean;
    } & ModelAccess);

/** Why a key was not taken: it does not have the form of one, or what the provider said of it. */
export type KeyProblem = "not-a-key" | ProviderErrorCode;

/** What came of giving a key: it was kept, the check was aborted, or why it was not taken. */
export type ConnectOutcome = "connected" | "abandoned" | KeyProblem;

/**
 * The person's way into the one provider the assistant runs on: its code,
 * loaded when first asked for, and the key they gave it. It never puts a key in
 * an error or a log.
 */
export class ProviderAccess {
  private state: ProviderAccessState = { kind: "loading" };
  private isLoading = false;
  private readonly listeners = new Set<() => void>();

  /**
   * @param loadProvider Loads a provider reached with a key.
   * @param storage Where the app keeps the key.
   */
  constructor(
    private readonly loadProvider: () => Promise<ModelProvider>,
    private readonly storage: KeyStorage
  ) {}

  readonly getState = (): ProviderAccessState => this.state;

  /** Call `listener` whenever {@link getState} answers with something new. Returns the unsubscribe function. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Load the provider, and the key kept for it. Does nothing once it is loaded or while it loads. */
  open(): void {
    if (this.isLoading || (this.state.kind !== "loading" && this.state.kind !== "unavailable")) return;
    this.isLoading = true;
    if (this.state.kind === "unavailable") this.become({ kind: "loading" });
    this.loadProvider()
      .then(
        (provider) => this.become(this.stateWithStoredKey(provider)),
        () => this.become({ kind: "unavailable" })
      )
      .finally(() => {
        this.isLoading = false;
      });
  }

  /**
   * Check `key` with the provider, and keep it when it can serve the assistant.
   * Any outcome but `connected` leaves everything as it was. Call it once the
   * provider is loaded.
   */
  async connect(key: string, remembered: boolean, signal: AbortSignal): Promise<ConnectOutcome> {
    if (this.state.kind !== "setup" && this.state.kind !== "ready") return "abandoned";
    const { provider } = this.state;
    const pasted = key.trim();
    if (provider.access.kind !== "key" || !provider.access.looksValid(pasted)) return "not-a-key";
    const connection = { kind: "key", key: pasted } as const;
    try {
      await provider.check(connection, signal);
    } catch (cause) {
      if (signal.aborted) return "abandoned";
      return cause instanceof ProviderError ? cause.code : ProviderErrorCode.Unreachable;
    }
    if (signal.aborted) return "abandoned";
    this.storage.save(provider.id, { key: pasted, remembered });
    this.become({ kind: "ready", provider, connection, remembered });
    return "connected";
  }

  /** Forget the key and delete this device's copy of it. A turn already running is the caller's to stop. */
  disconnect(): void {
    if (this.state.kind !== "ready") return;
    const { provider } = this.state;
    this.storage.clear(provider.id);
    this.become({ kind: "setup", provider });
  }

  private stateWithStoredKey(provider: ModelProvider): ProviderAccessState {
    const stored = this.storage.load(provider.id);
    if (!stored) return { kind: "setup", provider };
    return {
      kind: "ready",
      provider,
      connection: { kind: "key", key: stored.key },
      remembered: stored.remembered,
    };
  }

  private become(state: ProviderAccessState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
