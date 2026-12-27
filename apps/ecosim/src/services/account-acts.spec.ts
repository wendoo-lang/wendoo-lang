/**
 * What a person does about their account in this tab, by the ways the app gives
 * them: the profile chip, which signs in through the app's identity, and the
 * assistant, which asks the sign-in for its permission. What happens to the
 * session without either, as when another tab signs out, is done to it directly.
 */

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import type { ListedSession } from "@wendoo/assistant-panel";
import type { CurrentIdentity } from "@wendoo/identity";
import { createCurrentIdentity } from "@wendoo/identity";
import type { FakeIdentity } from "@wendoo/identity/testing";
import { createFakeIdentity } from "@wendoo/identity/testing";
import { trackAccountActs } from "../analytics";
import { watchAccountActs } from "./account-acts";
import { assistantProviders } from "./assistant-providers";
import type { SignInControl } from "./sign-in-control";
import { createSignInControl } from "./sign-in-control";

const signal = new AbortController().signal;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let fake: FakeIdentity;
let current: CurrentIdentity;
let chip: SignInControl;
let assistant: ListedSession;
let events: unknown[][];

beforeEach(() => {
  fake = createFakeIdentity({ id: "huggingface" });
  const { onAccountAct, session } = watchAccountActs(fake);
  current = createCurrentIdentity([session]);
  chip = createSignInControl(current, [session]);
  assistant = assistantProviders(false, { current, huggingFace: session })[0]!.session!;
  events = [];
  trackAccountActs({ track: (...sent) => events.push(sent) }, { onAccountAct });
});

const signIns: readonly (readonly [string, () => Promise<unknown>])[] = [
  [
    "the chip",
    async () => {
      chip.begin("huggingface");
      await settle();
    },
  ],
  ["the assistant", () => assistant.access.request(signal)],
];

/** Sign in as `userId` by `signIn`, answering with the events it sent. */
async function sentBy(signIn: () => Promise<unknown>, userId: string): Promise<unknown[][]> {
  events.length = 0;
  fake.answerWith({ userId, name: userId });
  await signIn();
  return [...events];
}

const signedIn = [["account.sign-in", undefined]];

for (const [from, signIn] of signIns) {
  test(`a sign-in from ${from} is reported once, after an expiry and by a different person too`, async () => {
    assert.deepEqual(await sentBy(signIn, "ada"), signedIn);
    fake.expire();
    assert.deepEqual(await sentBy(signIn, "ada"), signedIn);
    fake.expire();
    assert.deepEqual(await sentBy(signIn, "grace"), signedIn, "and ada is not reported as signing out");
  });

  test(`a sign-in from ${from} that is cancelled or fails is not reported`, async () => {
    for (const answer of ["cancelled", "failed"] as const) {
      fake.answerWith(answer);
      await signIn();
    }
    assert.deepEqual(events, []);
  });
}

const signOuts: readonly (readonly [string, () => Promise<void>])[] = [
  ["the chip", () => current.signOut()],
  ["the providers dialog", () => assistant.signOut()],
];
for (const [from, signOut] of signOuts) {
  test(`a sign-out from ${from} is reported once, of an expired sign-in too`, async () => {
    for (const isExpired of [false, true]) {
      await sentBy(signIns[0]![1], "ada");
      if (isExpired) fake.expire();
      events.length = 0;
      await Promise.all([signOut(), signOut()]);
      assert.deepEqual(events, [["account.sign-out", undefined]]);
    }
  });
}

describe("nothing is reported", () => {
  test("when a permission is asked for by somebody signed in", async () => {
    await sentBy(() => current.signInWith(fake, signal), "ada");
    assert.deepEqual(await sentBy(signIns[1]![1], "ada"), []);
  });

  test("of an expiry, or a sign-in that ends in another tab", async () => {
    await sentBy(signIns[0]![1], "ada");
    events.length = 0;
    fake.expire();
    await fake.signOut();
    assert.equal(current.profile(), undefined);
    assert.deepEqual(events, []);
  });
});
