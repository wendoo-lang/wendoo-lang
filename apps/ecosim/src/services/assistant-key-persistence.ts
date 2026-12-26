import type { KeyNews, KeyStorage } from "@wendoo/assistant-panel";
import { name as simName } from "../../package.json";

/** The storage entry one provider's key is kept under, in whichever store holds it. */
function entryFor(providerId: string): string {
  return `${simName}:assistant-key:${providerId}`;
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

/** Delete the device's copy of a provider's key, and this tab's own. */
function forget(providerId: string): void {
  const entry = entryFor(providerId);
  whereAllowed(() => localStorage.removeItem(entry));
  whereAllowed(() => sessionStorage.removeItem(entry));
}

/** Tell every other tab of `news`. */
function tell(news: KeyNews): void {
  whereAllowed(() => {
    localStorage.setItem(newsEntry, JSON.stringify(news));
    localStorage.removeItem(newsEntry);
  });
}

/**
 * Keeps each provider's key in the browser: in `localStorage` when it is to be
 * remembered on the device, else in `sessionStorage`, which lasts until the tab
 * closes. Saving a key leaves no other copy that this tab can reach, and a tab
 * reads its own before the device's. Where the browser refuses the page its
 * storage nothing is kept, and no tab hears of another.
 */
export const assistantKeyStorage: KeyStorage = {
  load: (providerId) => {
    const entry = entryFor(providerId);
    const forTab = whereAllowed(() => sessionStorage.getItem(entry));
    if (forTab) return { key: forTab, remembered: false };
    const forDevice = whereAllowed(() => localStorage.getItem(entry));
    return forDevice ? { key: forDevice, remembered: true } : undefined;
  },
  save: (providerId, { key, remembered }) => {
    forget(providerId);
    whereAllowed(() => (remembered ? localStorage : sessionStorage).setItem(entryFor(providerId), key));
    tell({ providerId, change: "saved" });
  },
  clear: (providerId) => {
    forget(providerId);
    tell({ providerId, change: "cleared" });
  },
  subscribe: (listener) => {
    const hear = ({ key, newValue }: StorageEvent): void => {
      if (key !== newsEntry || newValue === null) return;
      const news = JSON.parse(newValue) as KeyNews;
      if (news.change === "cleared") whereAllowed(() => sessionStorage.removeItem(entryFor(news.providerId)));
      listener(news);
    };
    window.addEventListener("storage", hear);
    return () => window.removeEventListener("storage", hear);
  },
};
