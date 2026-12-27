import assert from "node:assert/strict";
import { test } from "node:test";
import type { SignInEnvironment } from "@wendoo/identity/hugging-face";
import { createAppIdentity } from "./identity";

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
