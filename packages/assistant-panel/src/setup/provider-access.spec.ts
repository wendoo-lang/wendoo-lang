import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider } from "@wendoo/assistant-providers";
import { goodKey, mapDevice, mapStorage, writtenProvider } from "../assistant/test-only-stand";
import type { KeyStorage, StoredKey } from "./provider-access";
import { ProviderAccess } from "./provider-access";

const unaborted = new AbortController().signal;

/** Access to `provider`, loaded, over `storage`. */
async function opened(provider: ModelProvider, storage: KeyStorage): Promise<ProviderAccess> {
  const access = new ProviderAccess(() => Promise.resolve(provider), storage);
  access.open();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return access;
}

/** Access to `provider`, loaded, with the storage it keeps the key in. */
async function openAccess(provider: ModelProvider, storage = mapStorage()) {
  return { access: await opened(provider, storage), storage };
}

describe("giving a key", () => {
  test("checks it, then keeps it as the person asked", async () => {
    for (const remembered of [true, false]) {
      const checked: unknown[] = [];
      const provider = writtenProvider((connection) => {
        checked.push(connection);
        return Promise.resolve();
      });
      const { access, storage } = await openAccess(provider);
      assert.equal(access.getState().kind, "setup");

      assert.equal(await access.connect(`  ${goodKey}\n`, remembered, unaborted), "connected");

      assert.deepEqual(checked, [{ kind: "key", key: goodKey }]);
      assert.deepEqual(storage.held(), { key: goodKey, remembered });
      assert.equal(access.getState().kind, "ready");
    }
  });

  test("that is no key asks the provider nothing", async () => {
    let checks = 0;
    const provider = writtenProvider(() => {
      checks++;
      return Promise.resolve();
    });
    const { access, storage } = await openAccess(provider);

    assert.equal(await access.connect("https://written.test/keys", true, unaborted), "not-a-key");

    assert.equal(checks, 0);
    assert.equal(storage.held(), undefined);
  });

  const refusals: readonly (readonly [Error, ProviderErrorCode])[] = [
    [new ProviderError(ProviderErrorCode.CredentialRejected), ProviderErrorCode.CredentialRejected],
    [new ProviderError(ProviderErrorCode.OutOfCredit), ProviderErrorCode.OutOfCredit],
    [new Error("the network went away"), ProviderErrorCode.Unreachable],
  ];
  for (const [refusal, code] of refusals) {
    test(`that fails its check as ${code} (${refusal.name}) keeps nothing`, async () => {
      const { access, storage } = await openAccess(writtenProvider(() => Promise.reject(refusal)));

      assert.equal(await access.connect(goodKey, true, unaborted), code);

      assert.equal(storage.held(), undefined);
      assert.equal(access.getState().kind, "setup");
    });
  }

  test("that fails its check leaves the key it was to replace", async () => {
    const stored = { key: goodKey, remembered: false };
    const provider = writtenProvider(() => Promise.reject(new ProviderError(ProviderErrorCode.CredentialRejected)));
    const { access, storage } = await openAccess(provider, mapStorage(stored));

    await access.connect("written-key-2", true, unaborted);

    assert.deepEqual(storage.held(), stored);
    const state = access.getState();
    assert.deepEqual(state.kind === "ready" && state.connection, { kind: "key", key: goodKey });
  });

  test("and leaving before the check is over keeps nothing", async () => {
    let pass = (): void => {};
    const { access, storage } = await openAccess(
      writtenProvider(
        () =>
          new Promise((resolve) => {
            pass = resolve;
          })
      )
    );
    const leaving = new AbortController();

    const given = access.connect(goodKey, true, leaving.signal);
    leaving.abort();
    pass();

    assert.equal(await given, "abandoned");
    assert.equal(storage.held(), undefined);
  });
});

test("a key the browser will not keep serves this tab, and is not said to be remembered", async () => {
  const refusing: KeyStorage = { load: () => undefined, save: () => {}, clear: () => {}, subscribe: () => () => {} };
  const access = await opened(writtenProvider(), refusing);

  assert.equal(await access.connect(goodKey, true, unaborted), "connected");

  const state = access.getState();
  assert.equal(state.kind === "ready" && state.remembered, false);
  access.disconnect();
  assert.equal(access.getState().kind, "setup");
});

describe("a key another tab", () => {
  const forDevice = { key: goodKey, remembered: true };
  const forTab = { key: "written-key-9", remembered: false };

  /** Two open tabs of one device, this one opening with `mine` kept and the other with `theirs`. */
  async function twoTabs(mine?: StoredKey, theirs?: StoredKey) {
    const device = mapDevice();
    const [storage, otherStorage] = [device.tab(mine), device.tab(theirs)];
    const access = await opened(writtenProvider(), storage);
    const other = await opened(writtenProvider(), otherStorage);
    /** What this tab came to since, a key by itself and the setup as `setup`. */
    const became: string[] = [];
    access.subscribe(() => became.push(standing(access)));
    return { access, storage, other, became };
  }

  function standing(access: ProviderAccess): string {
    const state = access.getState();
    return state.kind === "ready" && state.connection.kind === "key" ? state.connection.key : state.kind;
  }

  for (const [name, mine] of [
    ["that both use", undefined],
    ["while this tab keeps one for itself", forTab],
  ] as const) {
    test(`removes, ${name}, is forgotten here`, async () => {
      const { access, became, other, storage } = await twoTabs(mine, forDevice);
      assert.equal(standing(access), (mine ?? forDevice).key);

      other.disconnect();

      assert.deepEqual(became, ["setup"]);
      assert.equal(storage.held(), undefined);
      assert.equal(standing(other), "setup");
    });
  }

  test("kept for itself and removes takes this tab's own with it", async () => {
    const { became, other, storage } = await twoTabs(forTab, { ...forTab, key: "written-key-8" });

    other.disconnect();

    assert.deepEqual(became, ["setup"]);
    assert.equal(storage.held(), undefined);
  });

  test("remembers makes a tab in setup ready", async () => {
    const { became, other } = await twoTabs();

    await other.connect(goodKey, true, unaborted);

    assert.deepEqual(became, [goodKey]);
  });

  test("replaces by another it remembers is taken up here", async () => {
    const { became, other } = await twoTabs(forDevice);

    await other.connect("written-key-2", true, unaborted);

    assert.deepEqual(became, ["written-key-2"]);
  });

  test("remembers leaves the one this tab keeps for itself in use", async () => {
    const { access, became, other } = await twoTabs(forTab);

    await other.connect("written-key-2", true, unaborted);

    assert.deepEqual(became, []);
    assert.equal(standing(access), forTab.key);
  });

  test("replaces by one it keeps for itself is gone here", async () => {
    const { became, other, storage } = await twoTabs(forDevice);

    await other.connect("written-key-2", false, unaborted);

    assert.deepEqual(became, ["setup"]);
    assert.equal(storage.held(), undefined);
  });

  test("gives again as it stands here changes nothing", async () => {
    const { became, other } = await twoTabs(forDevice);

    await other.connect(goodKey, true, unaborted);

    assert.deepEqual(became, []);
  });

  test("gives and removes for another provider changes nothing", async () => {
    const device = mapDevice();
    const access = await opened(writtenProvider(), device.tab(forDevice));
    const other = await opened({ ...writtenProvider(), id: "other" }, device.tab());
    const before = access.getState();

    await other.connect(goodKey, true, unaborted);
    other.disconnect();

    assert.equal(access.getState(), before);
  });

  test("removes before the provider is loaded here is not found once it is", async () => {
    const device = mapDevice();
    const access = new ProviderAccess(() => Promise.resolve(writtenProvider()), device.tab(forTab));
    const other = await opened(writtenProvider(), device.tab(forDevice));

    other.disconnect();
    assert.equal(standing(access), "loading");
    access.open();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(standing(access), "setup");
  });
});

describe("opening", () => {
  test("loads the provider once, and finds the key kept for it", async () => {
    let loads = 0;
    const access = new ProviderAccess(
      () => {
        loads++;
        return Promise.resolve(writtenProvider());
      },
      mapStorage({ key: goodKey, remembered: true })
    );
    assert.equal(loads, 0, "nothing is loaded before it is opened");

    access.open();
    access.open();
    await new Promise((resolve) => setTimeout(resolve, 0));
    access.open();

    assert.equal(loads, 1);
    assert.equal(access.getState().kind, "ready");
  });

  test("again after the provider did not load tries again", async () => {
    let loads = 0;
    const access = new ProviderAccess(
      () => (++loads === 1 ? Promise.reject(new Error("offline")) : Promise.resolve(writtenProvider())),
      mapStorage()
    );
    access.open();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(access.getState().kind, "unavailable");

    access.open();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(access.getState().kind, "setup");
  });
});
