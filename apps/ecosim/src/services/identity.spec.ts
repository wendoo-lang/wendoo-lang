import assert from "node:assert/strict";
import { test } from "node:test";
import { createCurrentIdentity } from "@wendoo/identity";
import type { SignInEnvironment } from "@wendoo/identity/hugging-face";
import { createFakeIdentity } from "@wendoo/identity/testing";
import { createAppIdentity, watchForLeaving } from "./identity";

const emptyStore = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

/** A browser that sends each sign-in window to `arrive`. */
function browserSending(arrive: (address: string) => void): SignInEnvironment {
  return {
    openPopup: () => ({ go: arrive, close: () => {} }),
    deviceStore: () => emptyStore,
    tabStore: () => emptyStore,
    onDeviceStoreChange: () => {},
    post: () => {},
    onMessage: () => {},
    onFocusReturn: () => () => {},
    after: () => () => {},
    withLock: (_name, run) => run(),
    fetch: () => Promise.reject(new Error("no server was given")),
    now: () => 0,
    randomBytes: (length) => new Uint8Array(length),
  };
}

test("a build without a client id offers no sign-in, and asks nothing of the browser", () => {
  const identity = createAppIdentity(undefined, "http://localhost:8080", () => {
    throw new Error("the browser was asked");
  });
  assert.equal(identity, undefined);
});

test("a sign-in names the app and comes back to the app's own page on the origin it is served from", async () => {
  const address = await new Promise<string>((resolve) => {
    const identity = createAppIdentity("made-up-client", "http://localhost:8091", () => browserSending(resolve));
    identity?.signInControl.begin("huggingface");
  });
  const query = new URL(address).searchParams;
  assert.equal(query.get("client_id"), "made-up-client");
  assert.equal(query.get("redirect_uri"), "http://localhost:8091/sign-in.html");
});

test("a person leaves by signing out or by another signing in, and not by expiring or signing in again", async () => {
  const session = createFakeIdentity();
  const left: string[] = [];
  watchForLeaving(createCurrentIdentity([session]), ({ userId }) => left.push(userId));
  const signIn = async (userId: string): Promise<string[]> => {
    session.answerWith({ userId, name: userId });
    await session.signIn(new AbortController().signal);
    return left;
  };

  assert.deepEqual(await signIn("ada"), []);
  session.expire();
  assert.deepEqual(await signIn("ada"), []);
  session.expire();
  assert.deepEqual(await signIn("grace"), ["ada"]);
  await session.signOut();
  assert.deepEqual(left, ["ada", "grace"]);
  assert.deepEqual(await signIn("ada"), ["ada", "grace"]);
});
