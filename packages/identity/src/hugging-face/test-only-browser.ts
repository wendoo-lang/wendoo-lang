import type { SignInEnvironment, SignInStore } from "./environment.js";
import type { SignInMessage } from "./messages.js";

/** A window a tab opened, standing where it was sent. */
export interface OpenedWindow {
  /** Where the window was sent; `undefined` while it stands empty. */
  address: URL | undefined;
  isClosed: boolean;
  /** Resolves to the address once the window is sent to one. */
  readonly arrival: Promise<URL>;
}

/** One open tab of a {@link TestDevice}. */
export interface TestTab {
  readonly environment: SignInEnvironment;
  /** What the tab's own store holds. */
  readonly entries: Map<string, string>;
  readonly windows: OpenedWindow[];
  /** What listens for the focus to come back to the tab. */
  readonly focusListeners: Set<() => void>;
  /** Whether the browser blocks the windows the tab opens. */
  blocksPopups: boolean;
}

/** A browser on one device: the store its tabs share, and what passes between them. */
export interface TestDevice {
  readonly entries: Map<string, string>;
  /** Every message posted, by a tab or by a returning window. */
  readonly posted: SignInMessage[];
  now: number;
  /** Lets `ms` milliseconds pass, and runs what was to run in them. */
  pass(ms: number): void;
  /** What each store does with a call, for a browser that refuses the page its storage. */
  refusesStorage: boolean;
  /** Opens a tab, with what its own store holds when it is one that is loaded again. */
  openTab(entries?: Map<string, string>): TestTab;
  /** Posts `message` as the page a sign-in window comes back to does. */
  post(message: SignInMessage): void;
  /** Runs `during` with all that tabs tell each other held back, and returns the function that delivers it. */
  holdingBack(during: () => Promise<void>): Promise<() => void>;
}

/** Creates a device with no tab open. Tabs hear of each other at once, unless that is held back. */
export function testDevice(): TestDevice {
  interface Listening {
    readonly tab: TestTab;
    readonly hear: () => void;
  }
  const storeListeners: (Listening & { key: string })[] = [];
  const messageListeners: { tab: TestTab; listener: (message: SignInMessage) => void }[] = [];
  const locks = new Map<string, Promise<unknown>>();
  const timers = new Set<{ readonly at: number; readonly run: () => void }>();
  let heldBack: (() => void)[] | undefined;
  let randomSeed = 0;

  const deliver = (delivery: () => void): void => {
    if (heldBack) heldBack.push(delivery);
    else delivery();
  };

  const post = (message: SignInMessage, from?: TestTab): void => {
    device.posted.push(message);
    for (const { tab, listener } of [...messageListeners]) {
      if (tab !== from) deliver(() => listener(structuredClone(message)));
    }
  };

  const storeOver = (entries: Map<string, string>, wrote: (key: string) => void): SignInStore => {
    if (device.refusesStorage) throw new Error("storage is refused");
    return {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => {
        entries.set(key, value);
        wrote(key);
      },
      removeItem: (key) => {
        if (entries.delete(key)) wrote(key);
      },
    };
  };

  const openTab = (entries = new Map<string, string>()): TestTab => {
    const tab: TestTab = {
      entries,
      windows: [],
      focusListeners: new Set(),
      blocksPopups: false,
      environment: {
        openPopup: () => {
          if (tab.blocksPopups) return undefined;
          let arrive: (address: URL) => void = () => {};
          const arrival = new Promise<URL>((resolve) => {
            arrive = resolve;
          });
          const opened: OpenedWindow = { address: undefined, isClosed: false, arrival };
          tab.windows.push(opened);
          return {
            go: (address) => {
              opened.address = new URL(address);
              arrive(opened.address);
            },
            close: () => {
              opened.isClosed = true;
            },
          };
        },
        deviceStore: () =>
          storeOver(device.entries, (key) => {
            for (const each of storeListeners) if (each.tab !== tab && each.key === key) deliver(each.hear);
          }),
        tabStore: () => storeOver(entries, () => {}),
        onDeviceStoreChange: (key, hear) => {
          storeListeners.push({ tab, key, hear });
        },
        post: (message) => post(message, tab),
        onMessage: (listener) => {
          messageListeners.push({ tab, listener });
        },
        onFocusReturn: (listener) => {
          tab.focusListeners.add(listener);
          return () => tab.focusListeners.delete(listener);
        },
        after: (ms, run) => {
          const timer = { at: device.now + ms, run };
          timers.add(timer);
          return () => timers.delete(timer);
        },
        withLock: (name, run) => {
          const turn = (locks.get(name) ?? Promise.resolve()).then(run, run);
          locks.set(name, turn);
          return turn;
        },
        fetch: () => Promise.reject(new Error("no server was given")),
        now: () => device.now,
        randomBytes: (length) => {
          randomSeed += 1;
          return new Uint8Array(length).fill(randomSeed);
        },
      },
    };
    return tab;
  };

  const device: TestDevice = {
    entries: new Map(),
    posted: [],
    now: 1_800_000_000_000,
    pass: (ms) => {
      device.now += ms;
      for (const timer of [...timers]) {
        if (timer.at <= device.now && timers.delete(timer)) timer.run();
      }
    },
    refusesStorage: false,
    openTab,
    post,
    holdingBack: async (during) => {
      const waiting: (() => void)[] = [];
      heldBack = waiting;
      await during();
      heldBack = undefined;
      return () => {
        for (const delivery of waiting) delivery();
      };
    },
  };
  return device;
}
