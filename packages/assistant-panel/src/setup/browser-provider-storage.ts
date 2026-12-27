import type { ProviderChange, ProviderStorage, StoredAccess } from "./provider-storage";

/** An app's sign-in, as far as it decides whose access is read and written. */
export interface StorageSignIn {
  /**
   * Names the person signed in, the same for as long as it is the same person;
   * `undefined` while nobody is. It has to answer anew by the time a listener is called.
   */
  person(): string | undefined;
  /** Call `listener` after the person changed. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/** What {@link createBrowserProviderStorage} is built over. */
export interface BrowserProviderStorageOptions {
  /**
   * Opens the name of every entry. Give one that no other app of the same origin
   * uses, and keep it: access kept under another name is not found.
   */
  readonly appName: string;
  /** The app's sign-in; absent where the app offers none. */
  readonly signIn?: StorageSignIn | undefined;
}

type AccessKind = StoredAccess["connection"]["kind"];

const accessKinds: readonly AccessKind[] = ["key", "server"];

/** Whose an entry is: a person, as {@link StorageSignIn.person} names them, or `undefined` for one that is shared. */
type Owner = string | undefined;

/** What one tab tells the others: what it changed, and whose that is. */
interface TabNews extends ProviderChange {
  /** Absent for what is shared. */
  readonly owner?: string | undefined;
}

/** What `read` answers with, or `undefined` where the browser refuses the page its storage. */
function whereAllowed<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** `connection` as the text of its entry: a key as it is, a server as JSON. */
function textOf(connection: StoredAccess["connection"]): string {
  return connection.kind === "key" ? connection.key : JSON.stringify(connection);
}

/**
 * Keeps the access to each assistant provider in the browser: in `localStorage`
 * when it is to be remembered on the device, else in `sessionStorage`, which
 * lasts until the tab closes. The provider in use is kept on the device, in an
 * entry of its own. What is given while a person is signed in is
 * under entries that name them; the rest is shared, and serves whoever has none
 * of their own. Where the browser refuses the page its storage nothing is kept,
 * and no tab hears of another.
 */
export function createBrowserProviderStorage({ appName, signIn }: BrowserProviderStorageOptions): ProviderStorage {
  /** The name of the entry for `what` that is `owner`'s. A shared one carries no person. */
  function entryOf(owner: Owner, what: string): string {
    return owner === undefined ? `${appName}:${what}` : `${appName}:${what}:${owner}`;
  }

  /** The entry `owner`'s access of `kind` to a provider is kept under, in whichever store holds it. */
  function accessEntry(owner: Owner, kind: AccessKind, providerId: string): string {
    return entryOf(owner, `assistant-${kind}:${providerId}`);
  }

  /** The entry of `localStorage` holding the id of the provider `owner` uses, or nothing once they stopped using it. */
  function choiceEntry(owner: Owner): string {
    return entryOf(owner, "assistant-provider");
  }

  /** The entry of `localStorage` that is there once `owner` was told that a provider spends what is in their account. */
  function spendingToldEntry(owner: Owner, providerId: string): string {
    return entryOf(owner, `assistant-spending-told:${providerId}`);
  }

  /**
   * The entry of `localStorage` other tabs are told through. A tab hears of a
   * write to it after every write made before it, so what the news is about can be
   * read by then. It holds nothing between one piece of news and the next.
   */
  const newsEntry = `${appName}:assistant-key-news`;

  /** `owner`'s connection to the provider that `store` keeps. */
  function connectionIn(store: Storage, owner: Owner, providerId: string): StoredAccess["connection"] | undefined {
    const key = store.getItem(accessEntry(owner, "key", providerId));
    if (key) return { kind: "key", key };
    const server = store.getItem(accessEntry(owner, "server", providerId));
    return server ? JSON.parse(server) : undefined;
  }

  /** `owner`'s access to a provider: what this tab keeps for itself, else what the device remembers. */
  function accessOf(owner: Owner, providerId: string): StoredAccess | undefined {
    const forTab = whereAllowed(() => connectionIn(sessionStorage, owner, providerId));
    if (forTab) return { connection: forTab, remembered: false };
    const forDevice = whereAllowed(() => connectionIn(localStorage, owner, providerId));
    return forDevice && { connection: forDevice, remembered: true };
  }

  /** The choice kept as `owner`'s: `undefined` where they never made one, `null` once they stopped using it. */
  function choiceOf(owner: Owner): string | null | undefined {
    const choice = whereAllowed(() => localStorage.getItem(choiceEntry(owner))) ?? undefined;
    return choice === "" ? null : choice;
  }

  /** Delete `owner`'s access to a provider that this tab keeps for itself. */
  function forgetInTab(owner: Owner, providerId: string): void {
    for (const kind of accessKinds) whereAllowed(() => sessionStorage.removeItem(accessEntry(owner, kind, providerId)));
  }

  /** Delete the device's copy of `owner`'s access to a provider, and this tab's own. */
  function forget(owner: Owner, providerId: string): void {
    for (const kind of accessKinds) whereAllowed(() => localStorage.removeItem(accessEntry(owner, kind, providerId)));
    forgetInTab(owner, providerId);
  }

  /** Tell every other tab of `news`. */
  function tell(news: TabNews): void {
    whereAllowed(() => {
      localStorage.setItem(newsEntry, JSON.stringify(news));
      localStorage.removeItem(newsEntry);
    });
  }

  const person = (): Owner => signIn?.person();
  /** Whose the access is that stands for the person who is signed in. */
  const ownerOf = (providerId: string): Owner => (accessOf(person(), providerId) ? person() : undefined);
  const loadChoice = (): string | null | undefined => {
    const own = choiceOf(person());
    return own === undefined ? choiceOf(undefined) : own;
  };
  const keepChoice = (owner: Owner, providerId: string): void => {
    whereAllowed(() => localStorage.setItem(choiceEntry(owner), providerId));
    tell({ providerId, change: "chosen", owner });
  };
  /** Whether what a tab told of is anything to the person signed in here, who may have their own in its place. */
  const isForThisTab = ({ change, owner, providerId }: TabNews): boolean => {
    if (owner === person()) return true;
    if (owner !== undefined) return false;
    const isOfChoice = change === "chosen" || change === "stopped";
    return isOfChoice ? choiceOf(person()) === undefined : accessOf(person(), providerId) === undefined;
  };
  return {
    person,
    load: (providerId) => accessOf(ownerOf(providerId), providerId),
    isShared: (providerId) =>
      person() !== undefined && ownerOf(providerId) === undefined && accessOf(undefined, providerId) !== undefined,
    savesShared: () => signIn !== undefined && person() === undefined,
    save: (providerId, { connection, remembered }) => {
      const owner = person();
      forget(owner, providerId);
      const entry = accessEntry(owner, connection.kind, providerId);
      whereAllowed(() => (remembered ? localStorage : sessionStorage).setItem(entry, textOf(connection)));
      tell({ providerId, change: "saved", owner });
    },
    clear: (providerId) => {
      const owner = ownerOf(providerId);
      forget(owner, providerId);
      tell({ providerId, change: "cleared", owner });
    },
    loadChoice,
    hasStopped: () => person() !== undefined && choiceOf(person()) === null,
    saveChoice: (providerId, isSignIn) => {
      keepChoice(person(), providerId);
      if (isSignIn && choiceOf(undefined) === undefined) keepChoice(undefined, providerId);
    },
    clearChoice: (providerId) => {
      const owner = person();
      if (loadChoice() === providerId) whereAllowed(() => localStorage.setItem(choiceEntry(owner), ""));
      tell({ providerId, change: "stopped", owner });
    },
    wasSpendingTold: (providerId) =>
      whereAllowed(() => localStorage.getItem(spendingToldEntry(person(), providerId))) != null,
    noteSpendingTold: (providerId) => {
      whereAllowed(() => localStorage.setItem(spendingToldEntry(person(), providerId), "yes"));
    },
    subscribe: (listener) => {
      const hear = ({ key, newValue }: StorageEvent): void => {
        if (key !== newsEntry || newValue === null) return;
        const news = JSON.parse(newValue) as TabNews;
        const { change, owner, providerId } = news;
        if (change === "cleared") forgetInTab(owner, providerId);
        if (isForThisTab(news)) listener({ providerId, change });
      };
      window.addEventListener("storage", hear);
      const unsubscribe = signIn?.subscribe(() => listener({ change: "person" }));
      return () => {
        window.removeEventListener("storage", hear);
        unsubscribe?.();
      };
    },
  };
}
