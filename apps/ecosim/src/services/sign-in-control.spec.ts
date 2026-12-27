import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { createCurrentIdentity } from "@wendoo/identity";
import type { FakeIdentity } from "@wendoo/identity/testing";
import { createFakeIdentity } from "@wendoo/identity/testing";
import type { SignInControl } from "./sign-in-control";
import { createSignInControl } from "./sign-in-control";

let provider: FakeIdentity;
let control: SignInControl;
/** What the attempt became at each change, and what resolves at the next one. */
let states: (string | undefined)[];
let changed: () => void;

const nextChange = (): Promise<void> =>
  new Promise((resolve) => {
    changed = resolve;
  });

beforeEach(() => {
  provider = createFakeIdentity();
  control = createSignInControl(createCurrentIdentity([provider]), [provider]);
  states = [];
  changed = () => {};
  control.subscribe(() => {
    states.push(control.attempt()?.state);
    changed();
  });
});

describe("a sign-in begun from the chip", () => {
  test("waits until the person cancels, which is no failure", async () => {
    control.begin("fake");
    assert.deepEqual(control.attempt(), { choiceId: "fake", state: "waiting" });
    const ended = nextChange();
    control.cancel();
    await ended;
    assert.deepEqual(states, ["waiting", undefined]);
  });

  test("goes on waiting for the newer attempt when it is begun again", async () => {
    control.begin("fake");
    control.begin("fake");
    const ended = nextChange();
    provider.answerWith({ userId: "ada", name: "Ada" });
    await ended;
    assert.deepEqual(states, ["waiting", "waiting", undefined]);
    assert.equal(provider.state(), "signed-in");
  });

  test("is not shown once its window is left, and is under way still", async () => {
    control.begin("fake");
    provider.leaveWindow();
    assert.equal(control.attempt(), undefined);
    const signedIn = new Promise<void>((resolve) => {
      provider.subscribe(resolve);
    });
    provider.answerWith({ userId: "ada", name: "Ada" });
    await signedIn;
    assert.equal(provider.state(), "signed-in");
    assert.deepEqual(states, ["waiting", undefined]);
  });

  test("shows the failure of one that was no longer shown, and waits again when begun again", async () => {
    control.begin("fake");
    provider.leaveWindow();
    control.begin("fake");
    assert.equal(control.attempt()?.state, "waiting");
    provider.leaveWindow();
    const ended = nextChange();
    provider.answerWith("failed");
    await ended;
    assert.deepEqual(states, ["waiting", undefined, "waiting", undefined, "failed"]);
  });

  test("shows a failure until it is dismissed, and then only its own", async () => {
    provider.answerWith("failed");
    control.begin("fake");
    await nextChange();
    assert.deepEqual(control.attempt(), { choiceId: "fake", state: "failed" });
    control.dismissFailure();
    assert.equal(control.attempt(), undefined);

    provider.answerWith("no-answer");
    control.begin("fake");
    control.dismissFailure();
    assert.equal(control.attempt()?.state, "waiting", "the menu that closes as the next one begins ends nothing");
  });
});
