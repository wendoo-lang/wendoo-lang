import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { ProviderNews, StoredAccess } from "@wendoo/assistant-panel";
import { assistantProviderStorage } from "./assistant-provider-persistence";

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

function keyed(key: string, remembered: boolean): StoredAccess {
  return { connection: { kind: "key", key }, remembered };
}

function keyIn(access: StoredAccess | undefined): string | undefined {
  return access?.connection.kind === "key" ? access.connection.key : undefined;
}

const server = { kind: "server", address: "localhost:1234", model: "small", token: "key-t" } as const;

/** The entry a key has always been kept under. An entry under it has to go on being found. */
test("a key kept as plain text under the provider's own entry is found, and goes with the provider", () => {
  localStorage.setItem("@wendoo/ecosim:assistant-key:anthropic", "sk-ant-kept");
  assert.deepEqual(assistantProviderStorage.load("anthropic"), keyed("sk-ant-kept", true));
  assert.equal(assistantProviderStorage.loadChoice(), undefined);
  assistantProviderStorage.clear("anthropic");
  assert.equal(localStorage.length, 0);
});

test("a server is kept whole, on the device or in the tab", () => {
  for (const remembered of [true, false]) {
    assistantProviderStorage.save("local", { connection: server, remembered });
    assert.deepEqual([localStorage.length, sessionStorage.length], remembered ? [1, 0] : [0, 1]);
    assert.deepEqual(assistantProviderStorage.load("local"), { connection: server, remembered });
    assistantProviderStorage.clear("local");
    assert.deepEqual([localStorage.length, sessionStorage.length], [0, 0]);
  }
});

test("the choice of a provider is kept apart from the access, which going leaves it", () => {
  assistantProviderStorage.save("local", { connection: server, remembered: true });
  assistantProviderStorage.saveChoice("local");
  assistantProviderStorage.clear("local");
  assert.equal(assistantProviderStorage.loadChoice(), "local");
  assert.equal(localStorage.length, 1);
});

test("a provider the person stopped using is told from none ever chosen, and one chosen since stays", () => {
  assert.equal(assistantProviderStorage.loadChoice(), undefined);
  assistantProviderStorage.saveChoice("huggingface");
  assistantProviderStorage.clearChoice("huggingface");
  assert.equal(assistantProviderStorage.loadChoice(), null);
  assistantProviderStorage.saveChoice("local");
  assistantProviderStorage.clearChoice("huggingface");
  assert.equal(assistantProviderStorage.loadChoice(), "local");
});

test("that a provider's spending was told is kept for each apart, on the device", () => {
  assert.equal(assistantProviderStorage.wasSpendingTold("huggingface"), false);
  assistantProviderStorage.noteSpendingTold("huggingface");
  enter(there);
  assert.equal(assistantProviderStorage.wasSpendingTold("huggingface"), true);
  assert.equal(assistantProviderStorage.wasSpendingTold("local"), false);
});

describe("where an assistant key is kept", () => {
  test("on the device when it is remembered, and in the tab alone when it is not", () => {
    assistantProviderStorage.save("written", keyed("key-1", true));
    assert.deepEqual([localStorage.length, sessionStorage.length], [1, 0]);
    assert.deepEqual(assistantProviderStorage.load("written"), keyed("key-1", true));

    assistantProviderStorage.save("written", keyed("key-2", false));
    assert.deepEqual([localStorage.length, sessionStorage.length], [0, 1], "no copy of the first key is left behind");
    assert.deepEqual(assistantProviderStorage.load("written"), keyed("key-2", false));
  });

  test("nowhere once it is cleared", () => {
    for (const remembered of [true, false]) {
      assistantProviderStorage.save("written", keyed("key-1", remembered));
      assistantProviderStorage.clear("written");
      assert.equal(assistantProviderStorage.load("written"), undefined);
      assert.deepEqual([localStorage.length, sessionStorage.length], [0, 0]);
    }
  });

  test("apart from another provider's", () => {
    assistantProviderStorage.save("written", keyed("key-1", true));
    assert.equal(assistantProviderStorage.load("other"), undefined);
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
    const unsubscribe = assistantProviderStorage.subscribe(() => {});
    assistantProviderStorage.save("written", keyed("key-1", true));
    assistantProviderStorage.clear("written");
    assert.equal(assistantProviderStorage.load("written"), undefined);
    unsubscribe();
  });
});

describe("a tab", () => {
  /** What `tab` hears from now on, with the key it reads as it hears it. */
  function hearing(tab: Tab): { readonly news: ProviderNews; readonly key: string | undefined }[] {
    const heard: { news: ProviderNews; key: string | undefined }[] = [];
    enter(tab);
    assistantProviderStorage.subscribe((news) =>
      heard.push({ news, key: keyIn(assistantProviderStorage.load(news.providerId)) })
    );
    enter(here);
    return heard;
  }

  test("hears of a key saved in another and finds it already in place, and hears nothing of its own", () => {
    const [mine, theirs] = [hearing(here), hearing(there)];

    assistantProviderStorage.save("written", keyed("key-1", true));
    assistantProviderStorage.save("written", keyed("key-2", false));

    const news = { providerId: "written", change: "saved" };
    assert.deepEqual(theirs, [
      { news, key: "key-1" },
      { news, key: undefined },
    ]);
    assert.deepEqual(mine, []);
  });

  test("loses the key it keeps for itself when another clears that provider's, and no other", () => {
    enter(there);
    assistantProviderStorage.save("written", keyed("key-1", false));
    assistantProviderStorage.save("other", keyed("key-2", false));
    const heard = hearing(there);

    assistantProviderStorage.clear("written");

    assert.deepEqual(heard, [{ news: { providerId: "written", change: "cleared" }, key: undefined }]);
    enter(there);
    assert.equal(sessionStorage.length, 1);
    assert.equal(keyIn(assistantProviderStorage.load("other")), "key-2");
  });

  test("hears which provider another chose, and finds it chosen", () => {
    enter(there);
    const heard: (string | null | undefined)[][] = [];
    assistantProviderStorage.subscribe(({ change }) => heard.push([change, assistantProviderStorage.loadChoice()]));
    enter(here);
    assistantProviderStorage.saveChoice("local");
    assert.deepEqual(heard, [["chosen", "local"]]);
  });

  test("is told nothing of the key itself", () => {
    assistantProviderStorage.save("written", keyed("key-1", true));
    assistantProviderStorage.save("written", keyed("key-2", false));
    assistantProviderStorage.clear("written");
    assistantProviderStorage.save("local", { connection: server, remembered: true });

    const news = passed.filter((value) => value !== null);
    assert.equal(news.length, 4);
    assert.equal(JSON.stringify(news).includes("key-"), false);
  });

  test("hears nothing once it has unsubscribed", () => {
    const heard: ProviderNews[] = [];
    enter(there);
    assistantProviderStorage.subscribe((news) => heard.push(news))();
    enter(here);

    assistantProviderStorage.clear("written");

    assert.deepEqual(heard, []);
  });
});
