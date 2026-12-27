import type { ProviderNews, ProviderStorage, StoredAccess } from "@wendoo/assistant-panel";
import { name as simName } from "../../package.json";

type AccessKind = StoredAccess["connection"]["kind"];

const accessKinds: readonly AccessKind[] = ["key", "server"];

/** The storage entry one provider's access of `kind` is kept under, in whichever store holds it. */
function entryFor(kind: AccessKind, providerId: string): string {
  return `${simName}:assistant-${kind}:${providerId}`;
}

/** The entry of `localStorage` holding the id of the provider the person uses, or nothing once they stopped using it. */
const choiceEntry = `${simName}:assistant-provider`;

/** The entry of `localStorage` that is there once the person was told that a provider spends what is in their account. */
function spendingToldEntry(providerId: string): string {
  return `${simName}:assistant-spending-told:${providerId}`;
}

/**
 * The entry of `localStorage` other tabs are told through. A tab hears of a
 * write to it after every write made before it, so what the news is about can be
 * read by then. It holds nothing between one piece of news and the next.
 */
const newsEntry = `${simName}:assistant-key-news`;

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

/** The connection to the provider that `store` keeps. */
function connectionIn(store: Storage, providerId: string): StoredAccess["connection"] | undefined {
  const key = store.getItem(entryFor("key", providerId));
  if (key) return { kind: "key", key };
  const server = store.getItem(entryFor("server", providerId));
  return server ? JSON.parse(server) : undefined;
}

/** Delete the access to a provider that this tab keeps for itself. */
function forgetInTab(providerId: string): void {
  for (const kind of accessKinds) whereAllowed(() => sessionStorage.removeItem(entryFor(kind, providerId)));
}

/** Delete the device's copy of the access to a provider, and this tab's own. */
function forget(providerId: string): void {
  for (const kind of accessKinds) whereAllowed(() => localStorage.removeItem(entryFor(kind, providerId)));
  forgetInTab(providerId);
}

/** Tell every other tab of `news`. */
function tell(news: ProviderNews): void {
  whereAllowed(() => {
    localStorage.setItem(newsEntry, JSON.stringify(news));
    localStorage.removeItem(newsEntry);
  });
}

/**
 * Keeps the access to each assistant provider in the browser: in `localStorage`
 * when it is to be remembered on the device, else in `sessionStorage`, which
 * lasts until the tab closes. Saving access leaves no other copy that this tab
 * can reach, and a tab reads its own before the device's. The provider in use is
 * kept on the device, in an entry of its own. Where the browser refuses the page
 * its storage nothing is kept, and no tab hears of another.
 */
export const assistantProviderStorage: ProviderStorage = {
  load: (providerId) => {
    const forTab = whereAllowed(() => connectionIn(sessionStorage, providerId));
    if (forTab) return { connection: forTab, remembered: false };
    const forDevice = whereAllowed(() => connectionIn(localStorage, providerId));
    return forDevice && { connection: forDevice, remembered: true };
  },
  save: (providerId, { connection, remembered }) => {
    forget(providerId);
    const entry = entryFor(connection.kind, providerId);
    whereAllowed(() => (remembered ? localStorage : sessionStorage).setItem(entry, textOf(connection)));
    tell({ providerId, change: "saved" });
  },
  clear: (providerId) => {
    forget(providerId);
    tell({ providerId, change: "cleared" });
  },
  loadChoice: () => {
    const choice = whereAllowed(() => localStorage.getItem(choiceEntry)) ?? undefined;
    return choice === "" ? null : choice;
  },
  saveChoice: (providerId) => {
    whereAllowed(() => localStorage.setItem(choiceEntry, providerId));
    tell({ providerId, change: "chosen" });
  },
  clearChoice: (providerId) => {
    whereAllowed(() => {
      if (localStorage.getItem(choiceEntry) === providerId) localStorage.setItem(choiceEntry, "");
    });
    tell({ providerId, change: "stopped" });
  },
  wasSpendingTold: (providerId) => whereAllowed(() => localStorage.getItem(spendingToldEntry(providerId))) != null,
  noteSpendingTold: (providerId) => {
    whereAllowed(() => localStorage.setItem(spendingToldEntry(providerId), "yes"));
  },
  subscribe: (listener) => {
    const hear = ({ key, newValue }: StorageEvent): void => {
      if (key !== newsEntry || newValue === null) return;
      const news = JSON.parse(newValue) as ProviderNews;
      if (news.change === "cleared") forgetInTab(news.providerId);
      listener(news);
    };
    window.addEventListener("storage", hear);
    return () => window.removeEventListener("storage", hear);
  },
};
