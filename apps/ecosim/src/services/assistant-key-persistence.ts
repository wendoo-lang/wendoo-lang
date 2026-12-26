import type { KeyStorage } from "@wendoo/assistant-panel";
import { name as simName } from "../../package.json";

/** The storage entry one provider's key is kept under, in whichever store holds it. */
function entryFor(providerId: string): string {
  return `${simName}:assistant-key:${providerId}`;
}

/** What `read` answers with, or `undefined` where the browser refuses the page its storage. */
function whereAllowed<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/**
 * Keeps each provider's key in the browser: in `localStorage` when it is to be
 * remembered on the device, else in `sessionStorage`, which lasts until the tab
 * closes. A key stands in one of the two, never both.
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
    assistantKeyStorage.clear(providerId);
    whereAllowed(() => (remembered ? localStorage : sessionStorage).setItem(entryFor(providerId), key));
  },
  clear: (providerId) => {
    const entry = entryFor(providerId);
    whereAllowed(() => localStorage.removeItem(entry));
    whereAllowed(() => sessionStorage.removeItem(entry));
  },
};
