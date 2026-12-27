/**
 * A provider reached with the app's sign-in: when it is ready, when it comes into
 * use, and what other tabs make of it. The sign-in is a fake one, and a tab has
 * one of its own, as a tab does whose person is not signed in for the device.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ProviderErrorCode } from "@wendoo/assistant-harness";
import type { MapDevice, WrittenSignIn } from "../assistant/test-only-stand";
import {
  goodKey,
  keyAccess,
  listing,
  mapDevice,
  signInElsewhere,
  writtenProvider,
  writtenSignIn,
} from "../assistant/test-only-stand";
import type { StoredAccess } from "./provider-storage";
import { isReady, Providers } from "./providers";

const remembering = { remembered: true, use: false, signal: new AbortController().signal };

/** A tab of `device` that lists `hub`, then the provider reached with a key. */
function tabOf(
  device: MapDevice,
  stored?: Readonly<Record<string, StoredAccess>>,
  hub: WrittenSignIn = writtenSignIn()
) {
  const storage = device.tab(stored);
  return { hub, storage, providers: new Providers([hub, writtenProvider()].map(listing), storage) };
}

const inUse = (providers: Providers): string | undefined => providers.getState().inUse?.listed.id;
const isSignedIn = (providers: Providers): boolean => isReady(providers.standing("hub"));

describe("a sign-in comes into use", () => {
  test("at the moment of signing in, from the assistant or elsewhere, when no provider is in use", async () => {
    for (const signIn of [
      ({ hub, providers }: ReturnType<typeof tabOf>) => {
        hub.identity.answerWith({ userId: "ada", name: "Ada" });
        return providers.signIn("hub");
      },
      ({ hub }: ReturnType<typeof tabOf>) => signInElsewhere(hub),
    ]) {
      const device = mapDevice();
      const tab = tabOf(device);
      assert.equal(inUse(tab.providers), undefined);
      await signIn(tab);
      assert.ok(isSignedIn(tab.providers));
      assert.equal(inUse(tab.providers), "hub");
      assert.equal(tab.storage.loadChoice(), "hub");
      assert.equal(tab.storage.load("hub"), undefined, "the storage is given the choice alone");
    }
  });

  test("not while a key is in use, which stays so", async () => {
    const { hub, providers } = tabOf(mapDevice(), { written: keyAccess() });
    await signInElsewhere(hub);
    assert.ok(isSignedIn(providers));
    assert.equal(inUse(providers), "written");
  });

  test("not by being there already when the page loads", async () => {
    const hub = writtenSignIn();
    await signInElsewhere(hub);
    const { providers } = tabOf(mapDevice(), undefined, hub);
    assert.ok(isSignedIn(providers));
    assert.equal(inUse(providers), undefined);
  });

  test("not without the permission the assistant needs, and once it is given", async () => {
    const { hub, providers } = tabOf(mapDevice());
    hub.identity.answerWith({ userId: "ada", name: "Ada" });
    await hub.identity.signIn(remembering.signal);
    assert.equal(providers.standing("hub").trouble, "needs-permission");
    assert.equal(inUse(providers), undefined);
    await providers.signIn("hub");
    assert.equal(inUse(providers), "hub");
  });
});

test("stopping its use leaves the person signed in and the provider ready, with nothing in its place after a reload", async () => {
  const device = mapDevice();
  const { hub, providers } = tabOf(device, { written: keyAccess() });
  await signInElsewhere(hub);
  providers.use("hub");

  providers.stopUsing("hub");

  assert.equal(inUse(providers), undefined);
  assert.equal(hub.identity.state(), "signed-in");
  assert.ok(isSignedIn(providers));
  assert.equal(inUse(tabOf(device, undefined, hub).providers), undefined, "nor does the key take its place");
  providers.use("hub");
  assert.equal(inUse(providers), "hub");
});

describe("a sign-in in use", () => {
  test("stays in use signed out, after a reload as well, until a key is connected", async () => {
    const device = mapDevice();
    const first = tabOf(device);
    await signInElsewhere(first.hub);
    await first.hub.identity.signOut();
    assert.equal(inUse(first.providers), "hub");

    const { providers } = tabOf(device);
    assert.equal(inUse(providers), "hub");
    assert.ok(providers.needsSignIn());
    await providers.connect("written", { kind: "key", key: goodKey }, remembering);
    assert.equal(inUse(providers), "written");
  });

  test("needs attention when it expires, and no more once the person signed in again", async () => {
    const { hub, providers } = tabOf(mapDevice());
    await signInElsewhere(hub);
    const { access } = providers.standing("hub");
    hub.identity.expire();
    // The turn that met the expiry reports a refused credential, which says less.
    providers.noteUse("hub", access!, ProviderErrorCode.CredentialRejected);
    assert.equal(providers.standing("hub").trouble, "expired");
    await signInElsewhere(hub);
    assert.ok(isSignedIn(providers));
    assert.equal(providers.standing("hub").access, access, "it is the same sign-in still");
  });

  // Hugging Face can refuse a token the session takes for good, one that was revoked there.
  test("needs attention when it is refused, until a new sign-in, and not for one that is cancelled", async () => {
    const { hub, providers } = tabOf(mapDevice());
    await signInElsewhere(hub);
    providers.noteUse("hub", providers.standing("hub").access!, ProviderErrorCode.CredentialRejected);
    hub.identity.answerWith("cancelled");
    await providers.signIn("hub");
    assert.equal(providers.standing("hub").trouble, "credential-rejected");
    hub.identity.answerWith({ userId: "ada", name: "Ada" });
    await providers.signIn("hub");
    assert.ok(isSignedIn(providers));
  });
});

describe("what another tab does with a sign-in", () => {
  test("is followed where this tab is signed in too, to choose it and to stop using it", async () => {
    const device = mapDevice();
    const here = tabOf(device, { written: keyAccess() });
    const there = tabOf(device);
    await signInElsewhere(here.hub);
    await signInElsewhere(there.hub);

    there.providers.use("hub");
    assert.equal(inUse(here.providers), "hub");
    there.providers.stopUsing("hub");
    assert.equal(inUse(here.providers), undefined);
  });

  test("is not followed where this tab is signed out, which keeps the key it uses", async () => {
    const device = mapDevice();
    const here = tabOf(device, { written: keyAccess() });
    const there = tabOf(device);
    await signInElsewhere(there.hub);

    there.providers.use("hub");
    assert.equal(inUse(here.providers), "written");
    there.providers.stopUsing("hub");
    assert.equal(inUse(here.providers), "written");
  });
});

describe("a sign-in begun in the assistant", () => {
  test("is shown as waiting, then as left with its window, and still brings the person in", async () => {
    const { hub, providers } = tabOf(mapDevice());
    const signedIn = providers.signIn("hub");
    assert.equal(providers.standing("hub").signIn, "waiting");
    hub.identity.leaveWindow();
    assert.equal(providers.standing("hub").signIn, "left");
    hub.identity.answerWith({ userId: "ada", name: "Ada" });
    assert.equal(await signedIn, "signed-in");
    assert.equal(providers.standing("hub").signIn, undefined);
  });

  test("that fails is shown so until it is begun again or dismissed", async () => {
    const { hub, providers } = tabOf(mapDevice());
    hub.identity.answerWith("failed");
    await providers.signIn("hub");
    assert.equal(providers.standing("hub").signIn, "failed");
    providers.dismissFailedSignIn("hub");
    assert.equal(providers.standing("hub").signIn, undefined);
  });
});
