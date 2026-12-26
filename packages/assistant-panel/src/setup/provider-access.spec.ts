import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider } from "@wendoo/assistant-providers";
import { goodKey, mapStorage, writtenProvider } from "../assistant/test-only-stand";
import { ProviderAccess } from "./provider-access";

const unaborted = new AbortController().signal;

/** Access to `provider`, loaded, over `storage`. */
async function openAccess(provider: ModelProvider, storage = mapStorage()) {
  const access = new ProviderAccess(() => Promise.resolve(provider), storage);
  access.open();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { access, storage };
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
      assert.deepEqual(storage.held.get("written"), { key: goodKey, remembered });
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
    assert.equal(storage.held.size, 0);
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

      assert.equal(storage.held.size, 0);
      assert.equal(access.getState().kind, "setup");
    });
  }

  test("that fails its check leaves the key it was to replace", async () => {
    const stored = { key: goodKey, remembered: false };
    const provider = writtenProvider(() => Promise.reject(new ProviderError(ProviderErrorCode.CredentialRejected)));
    const { access, storage } = await openAccess(provider, mapStorage(stored));

    await access.connect("written-key-2", true, unaborted);

    assert.deepEqual(storage.held.get("written"), stored);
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
    assert.equal(storage.held.size, 0);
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
