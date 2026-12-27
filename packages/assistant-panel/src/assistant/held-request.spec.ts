/**
 * What becomes of a request sent while the provider in use needs the person to
 * sign in, and of the conversations when a person signs out. The person's own
 * click in the assistant is `providers.signIn`; `signInElsewhere` is the app's
 * profile chip.
 */

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import type { AssistantStand, MapDevice, WrittenProvider, WrittenSignIn } from "./test-only-stand";
import {
  assistantStand,
  keyAccess,
  mapDevice,
  placing,
  signalTile,
  signInElsewhere,
  writtenProvider,
  writtenSignIn,
} from "./test-only-stand";

const done: ScriptedCall = { text: ["Done."] };
const silent: ScriptedCall = { hangs: true };
const ada = { userId: "ada", name: "Ada" };

let device: MapDevice;
let hub: WrittenSignIn;
let keyed: WrittenProvider;
let stand: AssistantStand;

/** The assistant with the sign-in in use, and a key that stands ready beside it. */
beforeEach(() => {
  device = mapDevice("hub");
  hub = writtenSignIn();
  keyed = writtenProvider();
  stand = assistantStand([hub, keyed], device.tab({ written: keyAccess() }));
});

const state = () => stand.conversation().getState();
const kinds = () => stand.turns().map(({ ending }) => ending?.kind);
const providers = () => stand.assistant.providers;
/** Lets what a settled sign-in sets off take place. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function assertHeld(...texts: readonly string[]): void {
  assert.equal(state().isHeld, true);
  assert.deepEqual(
    state().waiting.map(({ text }) => text),
    texts
  );
  assert.deepEqual([hub.made.length, keyed.made.length], [0, 0], "nothing was sent to any model");
}

function assertBackInBox(text: string): void {
  assert.deepEqual([state().isHeld, state().waiting, state().draft], [false, [], text]);
  assert.deepEqual([hub.made.length, keyed.made.length], [0, 0], "nothing was sent to any model");
}

describe("a request sent while signed out", () => {
  test("is held, and sent by a sign-in begun in the assistant, with one sent meanwhile", async () => {
    hub.scripts.push([done]);
    stand.say("wait for the signal");
    assertHeld("wait for the signal");
    assert.deepEqual(stand.turns(), []);
    void providers().signIn("hub");
    stand.say("then ring");
    assertHeld("wait for the signal", "then ring");

    hub.identity.answerWith(ada);
    await stand.until(() => stand.turns().length > 0);
    await stand.rests();

    assert.deepEqual(kinds(), ["finished"]);
    assert.deepEqual(stand.turns()[0]!.request, { kind: "text", text: "wait for the signal\nthen ring" });
    assert.equal(state().isHeld, false);
  });

  test("is left in the box by a sign-in begun elsewhere, above what is typed there", async () => {
    stand.say("wait for the signal");
    stand.conversation().setDraft("then ring");
    await signInElsewhere(hub);
    await settle();
    assertBackInBox("wait for the signal\nthen ring");
  });

  test("goes back in the box when a sign-in begun elsewhere takes the place of the assistant's own", async () => {
    stand.say("wait for the signal");
    void providers().signIn("hub");
    const elsewhere = hub.identity.request(["inference-api"], new AbortController().signal);
    await settle();
    assertBackInBox("wait for the signal");
    hub.identity.answerWith(ada);
    await elsewhere;
    await settle();
    assert.ok(!providers().needsSignIn());
    assertBackInBox("wait for the signal");
  });

  test("goes back in the box when the person refuses, or ends the wait", async () => {
    for (const end of [() => hub.identity.answerWith("cancelled"), () => providers().cancelSignIn()]) {
      hub.identity.answerWith("no-answer");
      stand.conversation().setDraft("");
      stand.say("wait for the signal");
      const over = providers().signIn("hub");
      end();
      await over;
      assertBackInBox("wait for the signal");
    }
  });

  test("is held on when the window is left, and sent by the sign-in begun again", async () => {
    hub.scripts.push([done]);
    stand.say("wait for the signal");
    void providers().signIn("hub");
    hub.identity.leaveWindow();
    assertHeld("wait for the signal");
    void providers().signIn("hub");
    await settle();
    assertHeld("wait for the signal");
    hub.identity.answerWith(ada);
    await stand.until(() => stand.turns().length > 0);
    await stand.rests();
    assert.deepEqual(kinds(), ["finished"]);
  });

  test("is held on when the sign-in fails", async () => {
    stand.say("wait for the signal");
    hub.identity.answerWith("failed");
    await providers().signIn("hub");
    assertHeld("wait for the signal");
  });

  test("is held on when the sign-in did not give the permission", async () => {
    stand.say("wait for the signal");
    // The person signs in and leaves the permission out.
    const { request } = hub.identity;
    hub.identity.request = (_scopes, signal) => request([], signal);
    hub.identity.answerWith(ada);
    await providers().signIn("hub");
    assert.equal(providers().standing("hub").trouble, "needs-permission");
    assertHeld("wait for the signal");
  });

  test("goes back in the box when another provider is chosen, or the editor closes", async () => {
    for (const leave of [() => stand.assistant.stopAll(), () => providers().use("written")]) {
      stand.conversation().setDraft("");
      stand.say("wait for the signal");
      assertHeld("wait for the signal");
      leave();
      assertBackInBox("wait for the signal");
    }
  });
});

test("nothing is held while a key is in use, signed out or expired", async () => {
  providers().use("written");
  keyed.scripts.push([done, done]);
  await stand.ask("wait for the signal");
  await signInElsewhere(hub);
  hub.identity.expire();
  await stand.ask("then ring");
  assert.deepEqual(kinds(), ["finished", "finished"]);
  assert.equal(hub.made.length, 0);
});

describe("a sign-in that expires", () => {
  test("does not stop the turn that meets it, whose request goes back in the box, and holds the next", async () => {
    await signInElsewhere(hub);
    hub.createTransport = () => ({
      // As the real transport does: it asks for a token, finds none, and says so.
      streamTurn: async function* () {
        hub.identity.expire();
        yield { type: "thinking" };
        throw new ProviderError(ProviderErrorCode.CredentialRejected);
      },
    });
    await stand.ask("wait for the signal");

    assert.deepEqual(stand.turns()[0]!.ending, { kind: "failed", error: ProviderErrorCode.CredentialRejected });
    assert.equal(state().draft, "wait for the signal");
    stand.conversation().send();
    assert.equal(state().isHeld, true);
    assert.equal(stand.turns().length, 1, "the conversation stands as it was");
  });
});

describe("signing out", () => {
  test("stops the turn on the sign-in, keeping what landed, and starts none that waited", async () => {
    await signInElsewhere(hub);
    hub.scripts.push([{ toolCalls: [placing(stand.ruleId, signalTile)] }, silent]);
    stand.say("wait for the signal");
    await stand.until(() => hub.made[0]?.transport.requests.length === 2);
    stand.say("then ring");

    await hub.identity.signOut();
    await stand.rests();

    assert.deepEqual(kinds(), ["stopped"]);
    assert.deepEqual(stand.whenTiles(), [signalTile]);
    assert.equal(providers().standing("written").access !== undefined, true, "the key stays");
  });

  test("leaves a turn on a key alone", async () => {
    await signInElsewhere(hub);
    providers().use("written");
    keyed.scripts.push([{ toolCalls: [placing(stand.ruleId, signalTile)] }, done]);
    stand.say("wait for the signal");
    await hub.identity.signOut();
    await stand.rests();
    assert.deepEqual(kinds(), ["finished"]);
  });
});

describe("conversations that are forgotten", () => {
  test("stop, and the next one begins with nothing of them", async () => {
    providers().use("written");
    keyed.scripts.push([done, silent], [done]);
    await stand.ask("a secret plan");
    stand.say("more of it");
    await stand.until(() => keyed.made[0]!.transport.requests.length === 2);
    stand.conversation().setDraft("half a thought");

    stand.assistant.forgetConversations();

    assert.deepEqual(state(), { turns: [], waiting: [], isHeld: false, draft: "" });
    await stand.ask("ring");
    assert.equal(JSON.stringify(keyed.made[1]!.transport.requests).includes("a secret plan"), false);
  });

  test("leave standing what is held for the sign-in that brought in another person", async () => {
    await signInElsewhere(hub);
    hub.scripts.push([done], [done]);
    await stand.ask("a secret plan");
    hub.identity.expire();
    stand.say("wait for the signal");
    // The app hears of the other person from the sign-in itself, before the assistant knows it is over.
    hub.identity.subscribe(() => {
      if (hub.identity.profile()?.userId === "grace" && state().turns.length > 0) stand.assistant.forgetConversations();
    });
    hub.identity.answerWith({ userId: "grace", name: "Grace" });
    await providers().signIn("hub");
    await stand.until(() => stand.turns().length > 0);
    await stand.rests();

    assert.deepEqual(
      stand.turns().map(({ request }) => request),
      [{ kind: "text", text: "wait for the signal" }]
    );
    assert.equal(JSON.stringify(hub.made[1]!.transport.requests).includes("a secret plan"), false);
  });
});

test("the first turn on the sign-in says once on a device that it spends the person's credit", async () => {
  const tells = (on: AssistantStand) => on.turns().map(({ tellsOfSpending }) => tellsOfSpending === true);
  hub.scripts.push([done, done]);
  keyed.scripts.push([done]);
  await signInElsewhere(hub);
  providers().use("written");
  await stand.ask("wait for the signal");
  providers().use("hub");
  await stand.ask("then ring");
  await stand.ask("then flash");
  assert.deepEqual(tells(stand), [false, true, false]);

  const later = writtenSignIn();
  await signInElsewhere(later);
  later.scripts.push([done]);
  const reloaded = assistantStand([later], device.tab());
  await reloaded.ask("wait for the signal");
  assert.deepEqual(tells(reloaded), [false]);
});
