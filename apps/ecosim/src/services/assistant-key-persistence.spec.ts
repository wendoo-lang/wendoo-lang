import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { assistantKeyStorage } from "./assistant-key-persistence";

const storeNames = ["localStorage", "sessionStorage"] as const;

/** A `Storage` over a live map. */
function mapStore(): Storage {
  const entries = new Map<string, string>();
  return {
    get length(): number {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => void entries.delete(key),
    setItem: (key, value) => void entries.set(key, value),
  };
}

describe("where an assistant key is kept", () => {
  const originals = new Map<string, PropertyDescriptor | undefined>();

  beforeEach(() => {
    for (const name of storeNames) {
      originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, value: mapStore() });
    }
  });

  afterEach(() => {
    for (const [name, original] of originals) {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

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
    for (const name of storeNames) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        get: () => {
          throw new Error("storage is refused");
        },
      });
    }
    assistantKeyStorage.save("written", { key: "key-1", remembered: true });
    assistantKeyStorage.clear("written");
    assert.equal(assistantKeyStorage.load("written"), undefined);
  });
});
