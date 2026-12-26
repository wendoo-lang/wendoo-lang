import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { KeyNews } from "@wendoo/assistant-panel";
import { assistantKeyStorage } from "./assistant-key-persistence";

const globalNames = ["localStorage", "sessionStorage", "window"] as const;

type StorageListener = (event: Pick<StorageEvent, "key" | "newValue">) => void;

/** One open tab: its own `sessionStorage`, its view of the device's `localStorage`, and what listens in it. */
interface Tab {
  readonly globals: Record<(typeof globalNames)[number], unknown>;
  readonly listeners: Set<StorageListener>;
}

/** A `Storage` over `entries`, calling `wrote` after each write that changed something. */
function mapStore(entries: Map<string, string>, wrote: StorageListener = () => {}): Storage {
  return {
    get length(): number {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => {
      if (entries.delete(key)) wrote({ key, newValue: null });
    },
    setItem: (key, newValue) => {
      if (entries.get(key) === newValue) return;
      entries.set(key, newValue);
      wrote({ key, newValue });
    },
  };
}

/** Stand `tab`'s globals as the page's own. */
function enter({ globals }: Tab): void {
  for (const name of globalNames) Object.defineProperty(globalThis, name, { configurable: true, value: globals[name] });
}

/** What the two tabs of the device said to each other through `storage` events. */
let passed: (string | null)[];
let here: Tab;
let there: Tab;

/**
 * Open two tabs of one device. As in a browser, a write to `localStorage` raises
 * a `storage` event in every tab but the one that wrote, which hears it with its
 * own globals standing.
 */
function openTabs(): void {
  const device = new Map<string, string>();
  const tabs: Tab[] = [];
  passed = [];
  const openTab = (): Tab => {
    const listeners = new Set<StorageListener>();
    const tab: Tab = {
      listeners,
      globals: {
        localStorage: mapStore(device, (event) => {
          passed.push(event.key?.includes("news") ? event.newValue : null);
          for (const other of tabs.filter((each) => each !== tab)) {
            enter(other);
            for (const listener of other.listeners) listener(event);
          }
          enter(tab);
        }),
        sessionStorage: mapStore(new Map()),
        window: {
          addEventListener: (_type: string, listener: StorageListener) => listeners.add(listener),
          removeEventListener: (_type: string, listener: StorageListener) => listeners.delete(listener),
        },
      },
    };
    tabs.push(tab);
    return tab;
  };
  here = openTab();
  there = openTab();
  enter(here);
}

const originals = new Map<string, PropertyDescriptor | undefined>();

beforeEach(() => {
  for (const name of globalNames) originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  openTabs();
});

afterEach(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  }
});

describe("where an assistant key is kept", () => {
  test("on the device when it is remembered, and in the tab alone when it is not", () => {
    assistantKeyStorage.save("written", { key: "key-1", remembered: true });
    assert.deepEqual([localStorage.length, sessionStorage.length], [1, 0]);
    assert.deepEqual(assistantKeyStorage.load("written"), { key: "key-1", remembered: true });

    assistantKeyStorage.save("written", { key: "key-2", remembered: false });
    assert.deepEqual([localStorage.length, sessionStorage.length], [0, 1], "no copy of the first key is left behind");
    assert.deepEqual(assistantKeyStorage.load("written"), { key: "key-2", remembered: false });
  });

  test("nowhere once it is cleared", () => {
    for (const remembered of [true, false]) {
      assistantKeyStorage.save("written", { key: "key-1", remembered });
      assistantKeyStorage.clear("written");
      assert.equal(assistantKeyStorage.load("written"), undefined);
      assert.deepEqual([localStorage.length, sessionStorage.length], [0, 0]);
    }
  });

  test("apart from another provider's", () => {
    assistantKeyStorage.save("written", { key: "key-1", remembered: true });
    assert.equal(assistantKeyStorage.load("other"), undefined);
  });

  test("nowhere, without failing, in a browser that refuses the page its storage", () => {
    for (const name of ["localStorage", "sessionStorage"]) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        get: () => {
          throw new Error("storage is refused");
        },
      });
    }
    const unsubscribe = assistantKeyStorage.subscribe(() => {});
    assistantKeyStorage.save("written", { key: "key-1", remembered: true });
    assistantKeyStorage.clear("written");
    assert.equal(assistantKeyStorage.load("written"), undefined);
    unsubscribe();
  });
});

describe("a tab", () => {
  /** What `tab` hears from now on, with the key it reads as it hears it. */
  function hearing(tab: Tab): { readonly news: KeyNews; readonly key: string | undefined }[] {
    const heard: { news: KeyNews; key: string | undefined }[] = [];
    enter(tab);
    assistantKeyStorage.subscribe((news) => heard.push({ news, key: assistantKeyStorage.load(news.providerId)?.key }));
    enter(here);
    return heard;
  }

  test("hears of a key saved in another and finds it already in place, and hears nothing of its own", () => {
    const [mine, theirs] = [hearing(here), hearing(there)];

    assistantKeyStorage.save("written", { key: "key-1", remembered: true });
    assistantKeyStorage.save("written", { key: "key-2", remembered: false });

    const news = { providerId: "written", change: "saved" };
    assert.deepEqual(theirs, [
      { news, key: "key-1" },
      { news, key: undefined },
    ]);
    assert.deepEqual(mine, []);
  });

  test("loses the key it keeps for itself when another clears that provider's, and no other", () => {
    enter(there);
    assistantKeyStorage.save("written", { key: "key-1", remembered: false });
    assistantKeyStorage.save("other", { key: "key-2", remembered: false });
    const heard = hearing(there);

    assistantKeyStorage.clear("written");

    assert.deepEqual(heard, [{ news: { providerId: "written", change: "cleared" }, key: undefined }]);
    enter(there);
    assert.equal(sessionStorage.length, 1);
    assert.equal(assistantKeyStorage.load("other")?.key, "key-2");
  });

  test("is told nothing of the key itself", () => {
    assistantKeyStorage.save("written", { key: "key-1", remembered: true });
    assistantKeyStorage.save("written", { key: "key-2", remembered: false });
    assistantKeyStorage.clear("written");

    const news = passed.filter((value) => value !== null);
    assert.equal(news.length, 3);
    assert.equal(JSON.stringify(news).includes("key-"), false);
  });

  test("hears nothing once it has unsubscribed", () => {
    const heard: KeyNews[] = [];
    enter(there);
    assistantKeyStorage.subscribe((news) => heard.push(news))();
    enter(here);

    assistantKeyStorage.clear("written");

    assert.deepEqual(heard, []);
  });
});
