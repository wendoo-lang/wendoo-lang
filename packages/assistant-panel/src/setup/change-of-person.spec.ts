/**
 * Whose access and choice the providers stand on as people sign in and out. The
 * sign-in `hub` is the app's identity and a provider at once, so one event brings
 * a new person and makes the provider ready. Each test runs with the storage
 * hearing of it before the provider does, as in an app that builds a
 * `CurrentIdentity`, and after it.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ProviderErrorCode } from "@wendoo/assistant-harness";
import { createCurrentIdentity } from "@wendoo/identity";
import type { MapDevice, SignedIn, WrittenSignIn } from "../assistant/test-only-stand";
import {
  keyAccess,
  listing,
  mapDevice,
  serverAccess,
  signInElsewhere,
  writtenProvider,
  writtenServer,
  writtenSignIn,
} from "../assistant/test-only-stand";
import type { StoredAccess } from "./provider-storage";
import { isReady, Providers } from "./providers";

const signal = new AbortController().signal;
const remembering = { remembered: true, use: false, signal };
const shared = "written-key-shared";

type Follow = (hub: WrittenSignIn) => SignedIn;

const orders: readonly (readonly [string, Follow])[] = [
  ["the storage hears first", (hub) => createCurrentIdentity([hub.identity])],
  ["the provider hears first", (hub) => hub.identity],
];

const inUse = (providers: Providers): string | undefined => providers.getState().inUse?.listed.id;

/** The key that stands for the written provider; `undefined` for none. */
function keyOf(providers: Providers): string | undefined {
  const connection = providers.standing("written").access?.connection;
  return connection?.kind === "key" ? connection.key : undefined;
}

for (const [order, follow] of orders) {
  /** A tab of `device`, nobody signed in, listing the sign-in, a provider with a key and a server. `stored` is shared. */
  const tabOf = (device: MapDevice, stored?: Readonly<Record<string, StoredAccess>>) => {
    const hub = writtenSignIn();
    const storage = device.tab(stored, follow(hub));
    const providers = new Providers([hub, writtenProvider(), writtenServer()].map(listing), storage);
    const gone: string[] = [];
    providers.onAccessGone((id) => gone.push(id));
    return { hub, storage, providers, gone };
  };
  const giveKey = (providers: Providers, key: string) =>
    providers.connect("written", { kind: "key", key }, remembering);

  describe(`a change of person, where ${order}`, () => {
    test("brings a person's own key in place of the shared one, and takes it away again", async () => {
      const { hub, providers } = tabOf(mapDevice(), { written: keyAccess(shared) });
      assert.equal(providers.ownerOf(providers.standing("written")), "everyone");
      assert.equal(providers.ownerOfNew(), "everyone");

      await signInElsewhere(hub, "ada");
      assert.deepEqual([keyOf(providers), providers.standing("written").isShared], [shared, true]);
      assert.equal(providers.ownerOfNew(), "person");
      await giveKey(providers, "written-key-ada");
      assert.deepEqual([keyOf(providers), providers.standing("written").isShared], ["written-key-ada", false]);

      await hub.identity.signOut();
      assert.equal(keyOf(providers), shared);
      await signInElsewhere(hub, "grace");
      assert.equal(keyOf(providers), shared);
      hub.identity.expire();
      await signInElsewhere(hub, "ada");
      assert.equal(keyOf(providers), "written-key-ada", "someone else after an expiry gets their own");
      hub.identity.expire();
      assert.equal(keyOf(providers), "written-key-ada", "an expiry is not a sign-out");
    });

    test("takes away a key nobody shares, and says that it is gone", async () => {
      const { gone, hub, providers } = tabOf(mapDevice("box"), { box: serverAccess() });
      await signInElsewhere(hub);
      await giveKey(providers, "written-key-ada");
      await hub.identity.signOut();
      assert.equal(keyOf(providers), undefined);
      assert.deepEqual(gone, ["hub", "written"]);
    });

    test("keeps access that is the same, with its trouble, and starts other access without", async () => {
      const { hub, providers } = tabOf(mapDevice(), { written: keyAccess(shared), box: serverAccess() });
      await signInElsewhere(hub);
      await giveKey(providers, "written-key-ada");
      await hub.identity.signOut();
      const [written, box] = ["written", "box"].map((id) => providers.standing(id).access!);
      providers.noteUse("written", written!, ProviderErrorCode.CredentialRejected);
      providers.noteUse("box", box!, ProviderErrorCode.Unreachable);

      await signInElsewhere(hub);

      assert.equal(providers.standing("written").trouble, undefined);
      assert.equal(providers.standing("box").trouble, "unreachable");
      assert.equal(providers.standing("box").access, box);
    });

    /**
     * What is in use after ada signs in from the chip, by what the browser and she
     * chose before, and what is once she has signed out again. Her own `null` is
     * that she stopped using what she chose.
     */
    const choices: readonly {
      readonly browser: string | null | undefined;
      readonly own?: string | null;
      readonly signedIn: string | undefined;
      readonly signedOut: string | undefined;
    }[] = [
      { browser: "written", own: "box", signedIn: "box", signedOut: "written" },
      { browser: "written", own: "hub", signedIn: "hub", signedOut: "written" },
      { browser: "hub", own: "box", signedIn: "box", signedOut: "hub" },
      { browser: "written", own: null, signedIn: undefined, signedOut: "written" },
      { browser: "hub", own: null, signedIn: undefined, signedOut: "hub" },
      { browser: null, own: null, signedIn: undefined, signedOut: undefined },
      { browser: "written", signedIn: "written", signedOut: "written" },
      { browser: undefined, signedIn: "hub", signedOut: "hub" },
      { browser: null, signedIn: "hub", signedOut: undefined },
    ];
    for (const { browser, own, signedIn, signedOut } of choices) {
      test(`from the browser's choice ${browser} with her own ${own} is on ${signedIn}, then ${signedOut}`, async () => {
        const device = mapDevice(browser);
        // Access to neither where the browser never had a choice: a key there would count as chosen.
        const stored: Readonly<Record<string, StoredAccess>> =
          browser === undefined ? {} : { written: keyAccess(shared), box: serverAccess() };
        if (own !== undefined) {
          const before = tabOf(device, stored);
          await signInElsewhere(before.hub);
          before.providers.use(own ?? "hub");
          if (own === null) before.providers.stopUsing("hub");
        }
        const { hub, providers } = tabOf(device, stored);

        await signInElsewhere(hub);
        assert.equal(inUse(providers), signedIn);
        assert.ok(isReady(providers.standing("hub")));
        await hub.identity.signOut();
        assert.equal(inUse(providers), signedOut);
        assert.equal(inUse(tabOf(device).providers), signedOut, "nor is it otherwise after a reload");
      });
    }

    /** By whether the sign-in is begun to use the provider, and what is in use as it begins. */
    const fromTheAssistant: readonly (readonly [boolean, string, string])[] = [
      [true, "written", "hub"],
      [false, "hub", "hub"],
      [false, "written", "box"],
    ];
    for (const [use, browser, after] of fromTheAssistant) {
      test(`by a sign-in from the assistant, to use it: ${use}, on ${browser}, leaves her on ${after}`, async () => {
        const device = mapDevice(browser);
        const stored = { written: keyAccess(shared), box: serverAccess() };
        const before = tabOf(device, stored);
        await signInElsewhere(before.hub);
        before.providers.use("box");
        const { hub, providers, storage } = tabOf(device, stored);

        const signedIn = providers.signIn("hub", use);
        hub.identity.answerWith({ userId: "ada", name: "Ada" });
        await signedIn;

        assert.equal(inUse(providers), after);
        assert.equal(storage.loadChoice(), after, "it is her choice from now on");
        await hub.identity.signOut();
        assert.equal(storage.loadChoice(), browser, "and the browser's is as it was");
      });
    }

    test("after she stopped using the sign-in brings it into use only from the assistant, to use it", async () => {
      const { hub, providers } = tabOf(mapDevice());
      await signInElsewhere(hub);
      providers.stopUsing("hub");
      hub.identity.expire();
      await signInElsewhere(hub);
      assert.equal(inUse(providers), undefined);
      await hub.identity.signOut();
      providers.stopUsing("hub");
      const signedIn = providers.signIn("hub", true);
      hub.identity.answerWith({ userId: "ada", name: "Ada" });
      await signedIn;
      assert.equal(inUse(providers), "hub");
    });

    test("by a sign-in from the assistant leaves a provider chosen while it waited", async () => {
      const { hub, providers } = tabOf(mapDevice("hub"), { written: keyAccess(shared) });
      const signedIn = providers.signIn("hub");
      providers.use("written");
      hub.identity.answerWith({ userId: "ada", name: "Ada" });
      await signedIn;
      assert.equal(inUse(providers), "written");
    });

    test("while a key is checked keeps it for nobody", async () => {
      const { hub, providers } = tabOf(mapDevice());
      await signInElsewhere(hub);
      const given = giveKey(providers, "written-key-ada");
      await hub.identity.signOut();
      assert.equal(await given, "abandoned");
      assert.equal(keyOf(providers), undefined);
    });
  });

  describe(`removing a key while signed in, where ${order}`, () => {
    test("of one's own leaves the shared one ready and nothing in use, in the person's every tab", async () => {
      const device = mapDevice();
      const [here, there] = [tabOf(device, { written: keyAccess(shared) }), tabOf(device)];
      await signInElsewhere(here.hub);
      await signInElsewhere(there.hub);
      await giveKey(here.providers, "written-key-ada");
      assert.equal(keyOf(there.providers), "written-key-ada");

      here.providers.remove("written");

      for (const { gone, providers } of [here, there]) {
        assert.deepEqual([keyOf(providers), providers.standing("written").isShared], [shared, true]);
        assert.equal(inUse(providers), undefined);
        assert.deepEqual(gone, ["written"], "a turn on it stops");
      }
    });

    test("that is shared removes it for everyone but one with a key of their own", async () => {
      const device = mapDevice();
      const tabs = [tabOf(device, { written: keyAccess(shared) }), tabOf(device), tabOf(device)] as const;
      const [ada, grace, nobody] = tabs;
      await signInElsewhere(ada.hub, "ada");
      await signInElsewhere(grace.hub, "grace");
      await giveKey(grace.providers, "written-key-grace");

      ada.providers.remove("written");

      assert.deepEqual(
        tabs.map(({ providers }) => keyOf(providers)),
        [undefined, "written-key-grace", undefined]
      );
      assert.deepEqual([inUse(grace.providers), inUse(nobody.providers)], ["written", undefined]);
    });
  });
}
