import { openSignInChannel } from "./channel.js";
import type { SignInMessage } from "./messages.js";

/** The part of a browser's `Storage` a sign-in is kept in. Every member may throw. */
export type SignInStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** A window opened for a sign-in. */
export interface SignInPopup {
  /** Send the window to `address`. */
  go(address: string): void;
  /** Close the window, where the page still can. */
  close(): void;
}

/** What a sign-in needs of the browser. `browserEnvironment()` gives a page's own. */
export interface SignInEnvironment {
  /** Open an empty window at once, so that the click still counts. `undefined` where the browser blocks it. */
  openPopup(): SignInPopup | undefined;
  /** The store every tab of the device shares. May throw where the browser refuses the page its storage. */
  deviceStore(): SignInStore;
  /** The store that lasts until this tab closes. May throw as `deviceStore` does. */
  tabStore(): SignInStore;
  /** Calls `listener` after another tab has changed the entry `key` of the device's store. */
  onDeviceStoreChange(key: string, listener: () => void): void;
  /** Send `message` to every other page of the app's origin. */
  post(message: SignInMessage): void;
  /** Calls `listener` with each message another page posts. */
  onMessage(listener: (message: SignInMessage) => void): void;
  /** Calls `listener` each time the page gets the focus back from another window. Returns the function that ends it. */
  onFocusReturn(listener: () => void): () => void;
  /** Runs `run` once `ms` milliseconds have passed. Returns the function that calls it off. */
  after(ms: number, run: () => void): () => void;
  /** Run `run` while no other tab runs one under `name`. */
  withLock<T>(name: string, run: () => Promise<T>): Promise<T>;
  readonly fetch: typeof fetch;
  /** Milliseconds since the Unix epoch. */
  now(): number;
  /** Fresh random bytes that nobody can guess. */
  randomBytes(length: number): Uint8Array<ArrayBuffer>;
}

/** The environment of the page this runs in, which has to be served from https or from localhost. */
export function browserEnvironment(): SignInEnvironment {
  const channel = openSignInChannel();
  return {
    openPopup: () => {
      const popup = window.open("about:blank", "_blank", "popup,width=560,height=720");
      return popup ? { go: (address) => popup.location.replace(address), close: () => popup.close() } : undefined;
    },
    deviceStore: () => window.localStorage,
    tabStore: () => window.sessionStorage,
    onDeviceStoreChange: (key, listener) => {
      // A null key says that the whole store was cleared.
      window.addEventListener("storage", (event) => {
        if (event.key === key || event.key === null) listener();
      });
    },
    post: (message) => channel.postMessage(message),
    onMessage: (listener) => {
      channel.addEventListener("message", (event: MessageEvent<SignInMessage>) => listener(event.data));
    },
    onFocusReturn: (listener) => {
      // The focus of an element inside the page does not bubble to the window.
      window.addEventListener("focus", listener);
      return () => window.removeEventListener("focus", listener);
    },
    after: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    withLock: async (name, run) => await navigator.locks.request(name, run),
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
  };
}
