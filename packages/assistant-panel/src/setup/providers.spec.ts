import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { KeyConnection, ModelProvider } from "@wendoo/assistant-providers";
import { ServerError } from "@wendoo/assistant-providers";
import {
  goodKey,
  keyAccess,
  listing,
  mapDevice,
  mapStorage,
  serverAccess,
  writtenProvider,
  writtenServer,
} from "../assistant/test-only-stand";
import type { ProviderStorage, StoredAccess } from "./provider-storage";
import { isReady, keptAccess, Providers } from "./providers";

const signal = new AbortController().signal;
const remembering = { remembered: true, use: false, signal };

function keyed(key = goodKey): KeyConnection {
  return { kind: "key", key };
}

/** The app's providers over `storage`: the written one, reached with a key, then the person's server. */
function providersOver(storage: ProviderStorage, written: ModelProvider = writtenProvider(), box = writtenServer()) {
  return new Providers([written, box].map(listing), storage);
}

const inUse = (providers: Providers): string | undefined => providers.getState().inUse?.listed.id;

/** The key that stands for the written provider; `undefined` for none. */
function keyOf(providers: Providers): string | undefined {
  const connection = providers.standing("written").access?.connection;
  return connection?.kind === "key" ? connection.key : undefined;
}

describe("giving access", () => {
  test("checks it, then keeps it as the person asked", async () => {
    for (const remembered of [true, false]) {
      const written = writtenProvider();
      const storage = mapStorage();
      const providers = providersOver(storage, written);

      assert.equal(await providers.connect("written", keyed(), { ...remembering, remembered }), "connected");

      assert.deepEqual(written.checked, [keyed()]);
      assert.deepEqual(storage.held(), keyAccess(goodKey, remembered));
      assert.deepEqual(providers.standing("written").access, keyAccess(goodKey, remembered));
    }
  });

  test("that is no key asks the provider nothing", async () => {
    const written = writtenProvider();
    const storage = mapStorage();

    const outcome = await providersOver(storage, written).connect(
      "written",
      keyed("https://written.test/keys"),
      remembering
    );

    assert.equal(outcome, "not-a-key");
    assert.deepEqual(written.checked, []);
    assert.equal(storage.held(), undefined);
  });

  const againstAKey: readonly (readonly [Error, string])[] = [
    [new ProviderError(ProviderErrorCode.CredentialRejected), "credential-rejected"],
    [new ProviderError(ProviderErrorCode.Unreachable), "unreachable"],
    [new Error("the network went away"), "unreachable"],
  ];
  /** What a provider answers of the account or of the moment, which a key can outlast. */
  const notAgainstAKey = [
    ProviderErrorCode.OutOfCredit,
    ProviderErrorCode.ModelUnavailable,
    ProviderErrorCode.RateLimited,
    ProviderErrorCode.Overloaded,
    ProviderErrorCode.Refused,
    ProviderErrorCode.ContextFull,
  ];

  for (const [refusal, problem] of againstAKey) {
    test(`with a key whose check fails as ${problem} (${refusal.name}) leaves what stood`, async () => {
      for (const before of [undefined, keyAccess(goodKey, false)]) {
        const storage = mapStorage(before);
        const providers = providersOver(
          storage,
          writtenProvider(() => Promise.reject(refusal))
        );

        assert.equal(await providers.connect("written", keyed("written-key-2"), remembering), problem);

        assert.deepEqual(storage.held(), before);
        assert.deepEqual(providers.standing("written").access, before);
      }
    });
  }

  for (const code of notAgainstAKey) {
    test(`with a key whose check fails as ${code} keeps the key, ready and in use`, async () => {
      const storage = mapStorage();
      const providers = providersOver(
        storage,
        writtenProvider(() => Promise.reject(new ProviderError(code)))
      );

      assert.equal(await providers.connect("written", keyed(), remembering), "connected");

      assert.deepEqual(storage.held(), keyAccess(goodKey, true));
      assert.equal(inUse(providers), "written");
      assert.ok(isReady(providers.standing("written")));
    });
  }

  // A server's check asks whether the model runs, so whatever stops it stands against the connection.
  test("to a server whose check fails in any way leaves what stood", async () => {
    const { connection } = serverAccess();
    const refusals: readonly (readonly [Error, string])[] = [
      ...againstAKey,
      ...notAgainstAKey.map((code) => [new ProviderError(code), code] as const),
      [new ServerError("model-missing"), "model-missing"],
    ];
    for (const [refusal, problem] of refusals) {
      const box = writtenServer(undefined, () => Promise.reject(refusal));
      const providers = providersOver(mapDevice().tab({}), writtenProvider(), box);

      assert.equal(await providers.connect("box", connection, remembering), problem);
      assert.equal(providers.standing("box").access, undefined);
      assert.equal(inUse(providers), undefined);
    }
  });

  test("and leaving before the check is over keeps nothing", async () => {
    let pass = (): void => {};
    const checking = new Promise<void>((resolve) => {
      pass = resolve;
    });
    const storage = mapStorage();
    const providers = providersOver(
      storage,
      writtenProvider(() => checking)
    );
    const leaving = new AbortController();

    const given = providers.connect("written", keyed(), { ...remembering, signal: leaving.signal });
    leaving.abort();
    pass();

    assert.equal(await given, "abandoned");
    assert.equal(storage.held(), undefined);
  });

  test("that the browser will not keep serves this tab, and is not said to be remembered", async () => {
    const refusing: ProviderStorage = {
      person: () => undefined,
      load: () => undefined,
      isShared: () => false,
      savesShared: () => false,
      hasStopped: () => false,
      save: () => {},
      clear: () => {},
      loadChoice: () => undefined,
      saveChoice: () => {},
      clearChoice: () => {},
      wasSpendingTold: () => false,
      noteSpendingTold: () => {},
      subscribe: () => () => {},
    };
    const providers = providersOver(refusing);

    assert.equal(await providers.connect("written", keyed(), remembering), "connected");

    assert.equal(keptAccess(providers.standing("written"))?.remembered, false);
    assert.equal(inUse(providers), "written");
    providers.remove("written");
    assert.equal(inUse(providers), undefined);
  });
});

describe("the provider in use", () => {
  const both = { written: keyAccess(), box: serverAccess() };

  test("is the first one connected, and stays while others are set up beside it", async () => {
    const providers = providersOver(mapStorage());

    await providers.connect("box", serverAccess().connection, remembering);
    assert.equal(inUse(providers), "box");
    await providers.connect("written", keyed(), remembering);

    assert.equal(inUse(providers), "box");
    assert.ok(providers.getState().all.every(isReady));
  });

  test("is one that was set up to be used", async () => {
    const providers = providersOver(mapStorage(keyAccess()));
    await providers.connect("box", serverAccess().connection, { ...remembering, use: true });
    assert.equal(inUse(providers), "box");
  });

  test("is switched both ways without costing either its access, and is remembered", () => {
    const device = mapDevice();
    const storage = device.tab(both);
    const providers = providersOver(storage);

    for (const id of ["box", "written", "box"]) {
      providers.use(id);
      assert.equal(inUse(providers), id);
      assert.equal(inUse(providersOver(device.tab())), id, "a tab opened later begins on it");
    }
    assert.deepEqual([storage.load("written"), storage.load("box")], [both.written, both.box]);
  });

  test("is never one without access", () => {
    const providers = providersOver(mapStorage(keyAccess()));
    providers.use("box");
    assert.equal(inUse(providers), "written");
  });

  // Access kept before a choice was ever stored.
  test("is the one there is access to where none was ever chosen, and that counts as chosen", async () => {
    const device = mapDevice();
    const providers = providersOver(device.tab({ written: keyAccess() }));
    assert.equal(inUse(providers), "written");
    await providers.connect("box", serverAccess().connection, remembering);
    providers.remove("written");

    assert.equal(inUse(providersOver(device.tab())), undefined);
  });

  test("leaves none in use when its access is removed, until the person chooses", () => {
    const device = mapDevice();
    const providers = providersOver(device.tab(both));

    providers.remove("written");

    assert.equal(inUse(providers), undefined);
    assert.equal(inUse(providersOver(device.tab())), undefined, "nor after a reload");
    providers.use("box");
    assert.equal(inUse(providers), "box");
  });

  test("stays when another's access is removed", () => {
    const providers = providersOver(mapDevice().tab(both));
    providers.remove("box");
    assert.equal(inUse(providers), "written");
  });
});

describe("access that worked before", () => {
  /** Providers whose server fails its checks with what `failure` holds, or passes them. */
  function failing() {
    const holding: { failure: Error | undefined } = { failure: undefined };
    const check = () => (holding.failure ? Promise.reject(holding.failure) : Promise.resolve());
    const storage = mapDevice().tab({ written: keyAccess(), box: serverAccess() });
    return { holding, providers: providersOver(storage, writtenProvider(check), writtenServer(undefined, check)) };
  }

  test("needs attention once a test of it fails, and no more once one passes", async () => {
    const { holding, providers } = failing();
    providers.use("box");

    for (const [failure, trouble] of [
      [new ProviderError(ProviderErrorCode.Unreachable), "unreachable"],
      [undefined, undefined],
      [new ServerError("model-missing"), "unreachable"],
      [new ProviderError(ProviderErrorCode.CredentialRejected), "credential-rejected"],
      [undefined, undefined],
    ] as const) {
      holding.failure = failure;
      await providers.test("box", signal);
      assert.equal(providers.standing("box").trouble, trouble);
      assert.equal(inUse(providers), "box", "it stays in use either way");
    }
  });

  test("is not in question when a key failed for another reason than the key", async () => {
    const { providers } = failing();
    const access = providers.standing("written").access!;
    for (const code of [
      ProviderErrorCode.Unreachable,
      ProviderErrorCode.Overloaded,
      ProviderErrorCode.OutOfCredit,
      ProviderErrorCode.ModelUnavailable,
    ]) {
      providers.noteUse("written", access, code);
      assert.equal(providers.standing("written").trouble, undefined, code);
    }
    providers.noteUse("written", access, ProviderErrorCode.CredentialRejected);
    assert.equal(providers.standing("written").trouble, "credential-rejected");
  });

  test("is not blamed for what became of access it replaced", async () => {
    const { providers } = failing();
    const before = providers.standing("written").access!;
    await providers.connect("written", keyed("written-key-2"), remembering);

    providers.noteUse("written", before, ProviderErrorCode.CredentialRejected);

    assert.equal(providers.standing("written").trouble, undefined);
  });
});

describe("what another tab does", () => {
  const forTab = keyAccess("written-key-9", false);

  /** Two open tabs of one device, this one opening with `mine` kept for the written provider and the other with `theirs`. */
  function twoTabs(mine?: StoredAccess, theirs?: StoredAccess) {
    const device = mapDevice();
    const [storage, otherStorage] = [mine, theirs].map((written) => device.tab(written ? { written } : {}));
    const providers = providersOver(storage!);
    const other = providersOver(otherStorage!);
    /** The keys this tab came to stand on since. */
    const became: (string | undefined)[] = [];
    providers.subscribe(() => became.push(keyOf(providers)));
    return { providers, storage: storage!, other, became };
  }

  for (const [name, mine] of [
    ["the key both use", undefined],
    ["its key while this tab keeps one for itself", forTab],
  ] as const) {
    test(`to remove ${name} forgets it here`, () => {
      const { became, other, providers, storage } = twoTabs(mine, keyAccess());

      other.remove("written");

      assert.equal(became[became.length - 1], undefined);
      assert.equal(storage.held(), undefined);
      assert.equal(inUse(providers), undefined);
      assert.equal(keyOf(other), undefined);
    });
  }

  test("to remove a key it kept for itself takes this tab's own with it", () => {
    const { other, providers, storage } = twoTabs(forTab, keyAccess("written-key-8", false));

    other.remove("written");

    assert.equal(keyOf(providers), undefined);
    assert.equal(storage.held(), undefined);
  });

  test("to give a remembered key makes a tab without one ready and puts it in use", async () => {
    const { other, providers } = twoTabs();

    await other.connect("written", keyed(), remembering);

    assert.equal(keyOf(providers), goodKey);
    assert.equal(inUse(providers), "written");
  });

  test("to replace the remembered key is taken up here", async () => {
    const { other, providers } = twoTabs(keyAccess());

    await other.connect("written", keyed("written-key-2"), remembering);

    assert.equal(keyOf(providers), "written-key-2");
  });

  test("to remember a key leaves the one this tab keeps for itself in use", async () => {
    const { became, other, providers } = twoTabs(forTab);

    await other.connect("written", keyed("written-key-2"), remembering);

    assert.deepEqual(new Set(became), new Set([forTab.connection.kind === "key" && forTab.connection.key]));
    assert.equal(inUse(providers), "written");
  });

  test("to replace the remembered key by one it keeps for itself leaves none here", async () => {
    const { other, providers, storage } = twoTabs(keyAccess());

    await other.connect("written", keyed("written-key-2"), { ...remembering, remembered: false });

    assert.equal(keyOf(providers), undefined);
    assert.equal(storage.held(), undefined);
  });

  test("to give again what stands here keeps the access that stands", async () => {
    const { other, providers } = twoTabs(keyAccess());
    const before = providers.standing("written").access;

    await other.connect("written", keyed(), remembering);

    assert.equal(providers.standing("written").access, before);
  });

  test("to one provider leaves another's access as it stands", async () => {
    const { other, providers } = twoTabs(keyAccess());
    const before = providers.standing("written");

    await other.connect("box", serverAccess().connection, remembering);
    other.remove("box");

    assert.equal(providers.standing("written"), before);
    assert.equal(inUse(providers), "written");
  });

  test("to choose a provider is followed where this tab has access to it, and else is not", async () => {
    const { other, providers } = twoTabs(keyAccess());

    await other.connect("box", serverAccess().connection, { ...remembering, use: true });
    assert.equal(inUse(providers), "box");
    other.use("written");
    assert.equal(inUse(providers), "written");

    await other.connect("box", serverAccess().connection, { remembered: false, use: true, signal });
    assert.equal(inUse(other), "box");
    assert.equal(inUse(providers), "written");
  });
});

test("nothing is loaded or checked by building the providers and reading how they stand", () => {
  const written = writtenProvider();
  let asked = 0;
  const box = writtenServer(() => {
    asked++;
    return Promise.resolve([]);
  });
  let loads = 0;
  const listed = [written, box].map((provider) => ({
    ...listing(provider),
    load: () => {
      loads++;
      return Promise.resolve(provider);
    },
  }));

  const { all } = new Providers(listed, mapDevice().tab({ written: keyAccess(), box: serverAccess() })).getState();

  assert.equal(all.length, 2);
  assert.deepEqual([loads, asked, written.checked.length, box.checked.length], [0, 0, 0, 0]);
});

test("a provider's code is loaded once, and again only after it did not load", async () => {
  let loads = 0;
  const load = () => (++loads === 1 ? Promise.reject(new Error("offline")) : Promise.resolve(writtenProvider()));
  const providers = new Providers([{ ...listing(writtenProvider()), load }], mapStorage());

  await Promise.all([providers.load("written"), providers.load("written")]);
  assert.equal(loads, 1);
  assert.equal(providers.standing("written").didNotLoad, true);

  await providers.load("written");
  await providers.load("written");
  assert.equal(loads, 2);
  assert.equal(providers.standing("written").didNotLoad, false);
  assert.ok(providers.standing("written").provider);
});
