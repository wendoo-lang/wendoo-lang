import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { name as simName } from "../../package.json";
import { DEFAULT_APP_SETTINGS, loadAppSettings, normalizeAppSettings, persistAppSettings } from "./app-settings";

const STORAGE_KEY = `${simName}:app-settings`;

/** Installs a `localStorage` backed by a live map and returns a restore function. */
function installLocalStorage(): () => void {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const entries = new Map<string, string>();
  const storage: Storage = {
    get length(): number {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => {
      entries.delete(key);
    },
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  return () => {
    if (original) {
      Object.defineProperty(globalThis, "localStorage", original);
      return;
    }
    Reflect.deleteProperty(globalThis, "localStorage");
  };
}

describe("app settings", () => {
  let restoreLocalStorage: () => void;

  beforeEach(() => {
    restoreLocalStorage = installLocalStorage();
  });

  afterEach(() => {
    restoreLocalStorage();
  });

  it("loads the defaults when nothing is stored", () => {
    assert.deepEqual(loadAppSettings(), DEFAULT_APP_SETTINGS);
  });

  it("gives a stored blob missing a field that field's default", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ showBridgePanel: false }));
    assert.deepEqual(loadAppSettings(), {
      vscodeBridgeUrl: DEFAULT_APP_SETTINGS.vscodeBridgeUrl,
      showBridgePanel: false,
    });
  });

  it("loads a stored blob holding a field that is no setting, without that field", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        vscodeBridgeUrl: "bridge.example.net",
        assistantServiceUrl: "assistant.example.net",
        showBridgePanel: false,
      })
    );
    assert.deepEqual(loadAppSettings(), { vscodeBridgeUrl: "bridge.example.net", showBridgePanel: false });
  });

  it("migrates stored legacy default addresses to the current default", () => {
    for (const legacyBridge of ["vscode-bridge.wendoo-lang.org", "vscode-bridge.mindcraft-lang.org"]) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ vscodeBridgeUrl: legacyBridge }));
      assert.equal(loadAppSettings().vscodeBridgeUrl, DEFAULT_APP_SETTINGS.vscodeBridgeUrl, legacyBridge);
    }
  });

  it("round-trips persisted settings", () => {
    const settings = { vscodeBridgeUrl: "localhost:8787", showBridgePanel: false };
    persistAppSettings(settings);
    assert.deepEqual(loadAppSettings(), settings);
  });

  it("falls back to the default for an empty or whitespace address, and keeps any other as given", () => {
    for (const blank of ["", "   "]) {
      const normalized = normalizeAppSettings({ ...DEFAULT_APP_SETTINGS, vscodeBridgeUrl: blank });
      assert.equal(normalized.vscodeBridgeUrl, DEFAULT_APP_SETTINGS.vscodeBridgeUrl, blank);
    }
    const kept = normalizeAppSettings({ ...DEFAULT_APP_SETTINGS, vscodeBridgeUrl: "localhost:8787" });
    assert.equal(kept.vscodeBridgeUrl, "localhost:8787");
  });
});
