import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { createCurrentIdentity } from "@wendoo/identity";
import type { FakeIdentity } from "@wendoo/identity/testing";
import { createFakeIdentity } from "@wendoo/identity/testing";
import { createBrowserProviderStorage } from "./browser-provider-storage";
import type { ProviderNews, ProviderStorage, StoredAccess } from "./provider-storage";

/** The name the tests' app opens its entries with. */
const appName = "@wendoo/ecosim";

/** The storage of an app without a sign-in, in whichever tab is entered. */
const assistantProviderStorage = createBrowserProviderStorage({ appName });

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
  assistantProviderStorage.saveChoice("local", false);
  assistantProviderStorage.clear("local");
  assert.equal(assistantProviderStorage.loadChoice(), "local");
  assert.equal(localStorage.length, 1);
});

test("a provider the person stopped using is told from none ever chosen, and one chosen since stays", () => {
  assert.equal(assistantProviderStorage.loadChoice(), undefined);
  assistantProviderStorage.saveChoice("huggingface", true);
  assistantProviderStorage.clearChoice("huggingface");
  assert.equal(assistantProviderStorage.loadChoice(), null);
  assistantProviderStorage.saveChoice("local", false);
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
    assistantProviderStorage.subscribe((news) => {
      if (news.change === "person") return;
      heard.push({ news, key: keyIn(assistantProviderStorage.load(news.providerId)) });
    });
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
    assistantProviderStorage.saveChoice("local", false);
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

describe("whose an entry is", () => {
  const signedInAs = async (identity: FakeIdentity, userId: string): Promise<void> => {
    identity.answerWith({ userId, name: userId });
    await identity.signIn(new AbortController().signal);
  };

  /** The storage of one tab in an app with a sign-in, and that tab's sign-in. Enter the tab before using it. */
  function storageWithSignIn(): { readonly identity: FakeIdentity; readonly storage: ProviderStorage } {
    const identity = createFakeIdentity({ id: "huggingface" });
    const current = createCurrentIdentity([identity]);
    const signIn = {
      person: () => current.profile()?.userId,
      subscribe: (listener: () => void) => current.subscribe(listener),
    };
    return { identity, storage: createBrowserProviderStorage({ appName, signIn }) };
  }

  const cases = [
    ["remembered", keyed("key-shared", true), keyed("key-ada", true)],
    ["kept in the tab", keyed("key-shared", false), keyed("key-ada", false)],
    ["shared in the tab under one remembered", keyed("key-shared", false), keyed("key-ada", true)],
  ] as const;
  for (const [how, shared, own] of cases) {
    test(`a person's key serves them in place of the shared one, which stays, ${how}`, async () => {
      const { identity, storage } = storageWithSignIn();
      assert.equal(storage.savesShared(), true);
      storage.save("written", shared);
      assert.equal(storage.isShared("written"), false, "nobody is told while nobody is signed in");

      await signedInAs(identity, "ada");
      assert.deepEqual([storage.load("written"), storage.isShared("written")], [shared, true]);
      assert.equal(storage.savesShared(), false);
      storage.save("written", own);
      assert.deepEqual([storage.load("written"), storage.isShared("written")], [own, false]);

      await identity.signOut();
      assert.deepEqual(storage.load("written"), shared);
      await signedInAs(identity, "grace");
      assert.deepEqual(storage.load("written"), shared);
      await identity.signOut();
      await signedInAs(identity, "ada");
      assert.deepEqual(storage.load("written"), own);

      storage.clear("written");
      assert.deepEqual([storage.load("written"), storage.isShared("written")], [shared, true]);
      storage.clear("written");
      assert.equal(storage.load("written"), undefined);
      await identity.signOut();
      assert.equal(storage.load("written"), undefined);
    });
  }

  test("a choice is a person's own, the browser's until they make one", async () => {
    const { identity, storage } = storageWithSignIn();
    storage.saveChoice("local", false);
    await signedInAs(identity, "ada");
    assert.equal(storage.loadChoice(), "local");
    storage.clearChoice("local");
    assert.equal(storage.loadChoice(), null, "she stopped using what the browser is on");
    assert.equal(storage.hasStopped(), true);
    storage.saveChoice("huggingface", true);
    assert.equal(storage.loadChoice(), "huggingface");
    assert.equal(storage.hasStopped(), false);
    await identity.signOut();
    assert.equal(storage.loadChoice(), "local");
    storage.clearChoice("local");
    await signedInAs(identity, "grace");
    assert.equal(storage.loadChoice(), null);
    assert.equal(storage.hasStopped(), false, "the browser's stop is not hers");
  });

  for (const [providerId, isSignIn, left] of [
    ["huggingface", true, "huggingface"],
    ["written", false, undefined],
  ] as const) {
    test(`a first choice made while signed in leaves the browser on ${left}, of ${providerId}`, async () => {
      const { identity, storage } = storageWithSignIn();
      await signedInAs(identity, "ada");
      storage.saveChoice(providerId, isSignIn);
      await identity.signOut();
      assert.equal(storage.loadChoice(), left);
    });
  }

  test("each person is told of the spending", async () => {
    const { identity, storage } = storageWithSignIn();
    await signedInAs(identity, "ada");
    storage.noteSpendingTold("huggingface");
    assert.equal(storage.wasSpendingTold("huggingface"), true);
    identity.expire();
    await signedInAs(identity, "grace");
    assert.equal(storage.wasSpendingTold("huggingface"), false);
  });

  test("a change of person is told of", async () => {
    const { identity, storage } = storageWithSignIn();
    const people: (string | undefined)[] = [];
    const unsubscribe = storage.subscribe(({ change }) => {
      if (change === "person") people.push(storage.person());
    });
    await signedInAs(identity, "ada");
    await signedInAs(identity, "grace");
    await identity.signOut();
    unsubscribe();
    await signedInAs(identity, "ada");
    assert.equal(new Set(people).size, 3);
    assert.equal(people[2], undefined);
  });

  /** What the other tab hears of what ada and nobody do here, by who is signed in there. */
  const listeners: readonly (readonly [string | undefined, readonly string[]])[] = [
    ["ada", ["saved ada", "chosen ada", "cleared ada", "saved shared", "cleared shared"]],
    ["grace", ["saved shared", "chosen shared", "cleared shared"]],
    [undefined, ["saved shared", "chosen shared", "cleared shared"]],
  ];
  for (const [listening, expected] of listeners) {
    test(`a tab signed in as ${listening} hears of its own and of what is shared, under its own`, async () => {
      const mine = storageWithSignIn();
      const theirs = storageWithSignIn();
      if (listening !== undefined) await signedInAs(theirs.identity, listening);
      const heard: string[] = [];
      let by = "ada";
      enter(there);
      theirs.storage.subscribe(({ change }) => heard.push(`${change} ${by}`));
      enter(here);

      await signedInAs(mine.identity, "ada");
      mine.storage.save("written", keyed("key-ada", true));
      mine.storage.saveChoice("written", false);
      mine.storage.clear("written");
      await mine.identity.signOut();
      by = "shared";
      mine.storage.save("written", keyed("key-shared", true));
      mine.storage.saveChoice("written", false);
      mine.storage.clear("written");

      assert.deepEqual(heard, expected);
    });
  }

  test("access that is cleared goes from every tab that keeps it for itself, and nobody else's does", async () => {
    const mine = storageWithSignIn();
    const theirs = storageWithSignIn();
    enter(there);
    theirs.storage.subscribe(() => {});
    theirs.storage.save("written", keyed("key-shared", false));
    await signedInAs(theirs.identity, "ada");
    theirs.storage.save("written", keyed("key-ada", false));
    await theirs.identity.signOut();
    enter(here);
    await signedInAs(mine.identity, "ada");
    mine.storage.save("written", keyed("key-ada-2", true));

    mine.storage.clear("written");

    enter(there);
    assert.equal(keyIn(theirs.storage.load("written")), "key-shared");
    await signedInAs(theirs.identity, "ada");
    assert.equal(keyIn(theirs.storage.load("written")), "key-shared", "her copy is gone, signed out though she was");
    enter(here);
    mine.storage.save("written", keyed("key-ada-3", true));
    await mine.identity.signOut();
    mine.storage.save("written", keyed("key-shared-2", true));
    mine.storage.clear("written");
    enter(there);
    assert.equal(keyIn(theirs.storage.load("written")), "key-ada-3", "her own outlasts the shared one");
    assert.equal(sessionStorage.length, 0);
  });
});
