import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import type { FakeIdentity } from "../testing/fake-identity.js";
import { createFakeIdentity } from "../testing/fake-identity.js";
import type { CurrentIdentity } from "./current-identity.js";
import { createCurrentIdentity } from "./current-identity.js";

const forever = new AbortController().signal;

let first: FakeIdentity;
let second: FakeIdentity;
let identity: CurrentIdentity;
/** Whom the identity was at each change it told of. */
let seen: (string | undefined)[];

const who = (): string | undefined => identity.profile()?.userId;

beforeEach(() => {
  first = createFakeIdentity({ id: "first" });
  second = createFakeIdentity({ id: "second" });
  first.answerWith({ userId: "ada", name: "Ada" });
  second.answerWith({ userId: "ben", name: "Ben" });
  identity = createCurrentIdentity([first, second]);
  seen = [];
  identity.subscribe(() => seen.push(who()));
});

describe("the current identity", () => {
  test("is the provider the person signs in with", async () => {
    assert.equal(who(), undefined);
    assert.equal(await identity.signInWith(second, forever), "signed-in");
    assert.deepEqual(identity.profile(), { providerId: "second", userId: "ben", name: "Ben" });
    assert.deepEqual(seen, ["ben"]);
  });

  test("is whoever is signed in already when the app starts", async () => {
    await second.signIn(forever);
    assert.equal(createCurrentIdentity([first, second]).profile()?.userId, "ben");
  });

  test("becomes a provider signed in elsewhere only while there is none", async () => {
    await first.signIn(forever);
    await second.signIn(forever);
    assert.equal(who(), "ada");
    assert.deepEqual(seen, ["ada"]);
  });

  test("moves to the provider it is asked to sign in with", async () => {
    await identity.signInWith(first, forever);
    await identity.signInWith(second, forever);
    assert.equal(who(), "ben");
    await first.signOut();
    assert.equal(who(), "ben");
  });

  test("is nobody once its provider signs out, though another is signed in", async () => {
    await first.signIn(forever);
    await second.signIn(forever);
    await first.signOut();
    assert.equal(who(), undefined);
    second.expire();
    assert.equal(who(), undefined, "a change that is no sign-in does not make it the identity");
  });

  test("stays as it is through a refused sign-in and an expiry", async () => {
    await identity.signInWith(first, forever);
    first.expire();
    second.answerWith("cancelled");
    assert.equal(await identity.signInWith(second, forever), "cancelled");
    assert.equal(who(), "ada");
    assert.deepEqual(seen, ["ada"]);
  });

  test("changes in one step when its provider signs in someone else", async () => {
    await identity.signInWith(first, forever);
    first.answerWith({ userId: "eve", name: "Eve" });
    await first.signIn(forever);
    assert.deepEqual(seen, ["ada", "eve"]);
  });

  test("signs out of every provider, one used beside it included", async () => {
    await first.signIn(forever);
    await second.signIn(forever);
    await identity.signOut();
    assert.deepEqual([first.state(), second.state(), who()], ["signed-out", "signed-out", undefined]);
  });
});
