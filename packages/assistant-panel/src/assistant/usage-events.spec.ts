/**
 * The usage events of the assistant: which of the things a person does send one,
 * and that following another tab, a reload or a change of person sends none.
 */

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import { ServerError } from "@wendoo/assistant-providers";
import type { AssistantStand, MapDevice, WrittenProvider, WrittenSignIn } from "./test-only-stand";
import {
  assistantStand,
  keyAccess,
  mapDevice,
  serverAccess,
  shelvedLibrary,
  signInElsewhere,
  writtenProvider,
  writtenServer,
  writtenSignIn,
} from "./test-only-stand";

const done: ScriptedCall = { text: ["Done."] };
const silent: ScriptedCall = { hangs: true };
const signal = new AbortController().signal;
const key = { kind: "key", key: "written-key-2" } as const;
const server = serverAccess().connection;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

interface Tab {
  readonly hub: WrittenSignIn;
  readonly keyed: WrittenProvider;
  readonly box: WrittenProvider;
  readonly stand: AssistantStand;
  readonly providers: AssistantStand["assistant"]["providers"];
}

/** A tab of `device` with a sign-in, a provider reached with a key and a server, whose checks `check` answers. */
function tabOf(
  device: MapDevice,
  stored: Parameters<MapDevice["tab"]>[0] = {},
  check?: WrittenProvider["check"],
  models?: Parameters<typeof writtenServer>[0]
): Tab {
  const hub = writtenSignIn();
  const keyed = writtenProvider(check);
  const box = writtenServer(models, check);
  const stand = assistantStand([hub, keyed, box], device.tab(stored, hub.identity));
  return { hub, keyed, box, stand, providers: stand.assistant.providers };
}

/** The events `name` of `tab`, by their properties. */
const sent = ({ stand }: Tab, name: string) =>
  stand.events.filter(({ event }) => event === name).map(({ props }) => props);
const selected = (tab: Tab) => sent(tab, "assistant.provider.select").map((props) => props?.provider);
const failed = (tab: Tab) => sent(tab, "assistant.provider.fail");

/** Sign in from the assistant as `userId`, to use the provider or not. */
async function signInHere({ hub, providers }: Tab, use: boolean, userId = "ada"): Promise<void> {
  hub.identity.answerWith({ userId, name: userId });
  await providers.signIn("hub", use);
}

describe("a provider coming into use is reported", () => {
  const both = { written: keyAccess(), box: serverAccess() };
  const connecting = { remembered: true, signal };

  /** What the person does in a tab on the written provider, unless it starts on none, and what is reported. */
  const acts: readonly (readonly [string, "written" | undefined, (tab: Tab) => unknown, readonly string[]])[] = [
    ["when it is chosen", "written", ({ providers }) => providers.use("box"), ["box"]],
    ["not when it is in use", "written", ({ providers }) => providers.use("written"), []],
    [
      "when it is set up to be used",
      "written",
      ({ providers }) => providers.connect("box", server, { ...connecting, use: true }),
      ["box"],
    ],
    [
      "not when it is set up beside the one in use",
      "written",
      ({ providers }) => providers.connect("box", server, { ...connecting, use: false }),
      [],
    ],
    [
      "not when its key is replaced",
      "written",
      ({ providers }) => providers.connect("written", key, { ...connecting, use: true }),
      [],
    ],
    [
      "when it is the first set up",
      undefined,
      ({ providers }) => providers.connect("written", key, { ...connecting, use: false }),
      ["written"],
    ],
    ["when it is signed in to, to use it", "written", (tab) => signInHere(tab, true), ["hub"]],
    ["not when it is signed in to beside the one in use", "written", (tab) => signInHere(tab, false), []],
    ["when a sign-in from the assistant finds none in use", undefined, (tab) => signInHere(tab, false), ["hub"]],
    ["when a sign-in from elsewhere finds none in use", undefined, ({ hub }) => signInElsewhere(hub), ["hub"]],
    [
      "not when the person signs out, and in again",
      undefined,
      async (tab) => {
        await signInHere(tab, true);
        await tab.hub.identity.signOut();
        await signInHere(tab, true);
      },
      ["hub"],
    ],
  ];
  for (const [when, startsOn, act, expected] of acts) {
    test(when, async () => {
      const tab = tabOf(mapDevice(startsOn), startsOn ? both : {});
      assert.deepEqual(tab.stand.events, []);
      await act(tab);
      assert.deepEqual(selected(tab), expected);
    });
  }

  test("not for a page load that begins on one, chosen before or not", () => {
    for (const choice of ["box", undefined]) {
      const tab = tabOf(mapDevice(choice), both);
      assert.ok(tab.providers.getState().inUse);
      assert.deepEqual(tab.stand.events, []);
    }
  });

  test("only in the tab where it was chosen", async () => {
    const device = mapDevice("written");
    const [here, there] = [tabOf(device, both), tabOf(device)];
    here.providers.use("box");
    assert.equal(there.providers.getState().inUse?.listed.id, "box");
    assert.deepEqual([selected(here), selected(there)], [["box"], []]);
  });

  test("not in a tab that finds the person signed in, and the choice made, by another", async () => {
    const device = mapDevice();
    const here = tabOf(device);
    const hub = writtenSignIn();
    // The sign-in reaches this tab before the news of the choice does.
    const stand = assistantStand([hub], { ...device.tab({}, hub.identity), subscribe: () => () => {} });
    for (const { identity } of [here.hub, hub]) {
      identity.answerWith({ userId: "ada", name: "Ada" });
      await identity.signIn(signal);
    }
    await signInElsewhere(here.hub);
    await signInElsewhere(hub);
    assert.equal(stand.assistant.providers.getState().inUse?.listed.id, "hub");
    assert.deepEqual([selected(here), stand.events], [["hub"], []]);
  });

  test("not when a change of person brings back a choice", async () => {
    const tab = tabOf(mapDevice("written"), both);
    await signInElsewhere(tab.hub);
    tab.providers.use("box");
    await tab.hub.identity.signOut();
    await signInElsewhere(tab.hub);
    assert.equal(tab.providers.getState().inUse?.listed.id, "box");
    assert.deepEqual(selected(tab), ["box"]);
  });
});

describe("access that is not taken is reported", () => {
  const options = { remembered: true, use: true, signal };
  const refusal = new ProviderError(ProviderErrorCode.CredentialRejected);

  test("with what is wrong with it, once each time", async () => {
    const tab = tabOf(mapDevice(), {}, () => Promise.reject(refusal));
    await tab.providers.connect("written", key, options);
    await tab.providers.connect("box", server, options);
    const code = ProviderErrorCode.CredentialRejected;
    assert.deepEqual(tab.stand.events, [
      { event: "assistant.provider.fail", props: { provider: "written", code } },
      { event: "assistant.provider.fail", props: { provider: "box", code } },
    ]);
  });

  test("not for a key kept although its account cannot pay", async () => {
    const tab = tabOf(mapDevice(), {}, () => Promise.reject(new ProviderError(ProviderErrorCode.OutOfCredit)));
    assert.equal(await tab.providers.connect("written", key, options), "connected");
    assert.deepEqual(failed(tab), []);
  });

  test("not for a key turned away for its form", async () => {
    const tab = tabOf(mapDevice());
    await tab.providers.connect("written", { kind: "key", key: "no key" }, options);
    assert.deepEqual(failed(tab), []);
  });

  test("not when the person leaves before it is known", async () => {
    const leaving = new AbortController();
    const tab = tabOf(mapDevice(), {}, () => Promise.reject(refusal));
    const given = tab.providers.connect("written", key, { ...options, signal: leaving.signal });
    leaving.abort();
    assert.equal(await given, "abandoned");
    assert.deepEqual(failed(tab), []);
  });

  for (const [fault, isReported] of [
    ["not-a-model-server", true],
    ["not-an-address", false],
  ] as const) {
    test(`of a server whose models cannot be found for ${fault}: ${isReported}`, async () => {
      const tab = tabOf(mapDevice(), {}, undefined, () => Promise.reject(new ServerError(fault)));
      const { access } = tab.box;
      assert.ok(access.kind === "server");
      const found = await tab.providers.findModels("box", access, { address: "box", token: undefined }, signal);
      assert.equal(found, fault);
      assert.deepEqual(failed(tab), isReported ? [{ provider: "box", code: fault }] : []);
    });
  }

  test("for a sign-in that fails, and not for one that is cancelled or left", async () => {
    const tab = tabOf(mapDevice());
    for (const answer of ["failed", "cancelled"] as const) {
      tab.hub.identity.answerWith(answer);
      await tab.providers.signIn("hub", true);
    }
    tab.hub.identity.answerWith("no-answer");
    const left = tab.providers.signIn("hub", true);
    tab.hub.identity.leaveWindow();
    tab.providers.cancelSignIn();
    await left;
    assert.deepEqual(tab.stand.events, [
      { event: "assistant.provider.fail", props: { provider: "hub", code: "sign-in-failed" } },
    ]);
  });
});

describe("a request is reported once, with the provider it goes to", () => {
  const requests = (tab: Tab) => sent(tab, "assistant.send");
  const toHub = { provider: "hub" };
  const toWritten = { provider: "written" };
  let tab: Tab;

  beforeEach(() => {
    tab = tabOf(mapDevice("hub"), { written: keyAccess() });
  });

  test("when the sign-in it was held for brings it out", async () => {
    tab.hub.scripts.push([done]);
    tab.stand.say("wait for the signal");
    tab.stand.say("then ring");
    assert.deepEqual(requests(tab), []);
    await signInHere(tab, false);
    await tab.stand.until(() => tab.stand.turns().length > 0);
    await tab.stand.rests();
    assert.deepEqual(requests(tab), [toHub, toHub]);
  });

  test("when it went back in the box and is sent to another provider", async () => {
    tab.keyed.scripts.push([done]);
    tab.stand.say("wait for the signal");
    tab.providers.use("written");
    await settle();
    assert.deepEqual(requests(tab), []);
    tab.stand.conversation().send();
    await tab.stand.rests();
    assert.deepEqual(requests(tab), [toWritten]);
  });

  test("when it waited for a turn, and not when it was taken back", async () => {
    tab.providers.use("written");
    tab.keyed.scripts.push([silent, done]);
    tab.stand.say("wait for the signal");
    await tab.stand.until(() => tab.keyed.made[0]?.transport.requests.length === 1);
    tab.stand.say("then ring");
    tab.stand.say("then flash");
    tab.stand.conversation().takeBack(tab.stand.conversation().getState().waiting[0]!.id);
    tab.stand.conversation().stop();
    await tab.stand.rests();
    assert.deepEqual(requests(tab), [toWritten, toWritten]);
  });

  test("when a library's turn is asked for again, which adding it is not", async () => {
    tab.providers.use("written");
    tab.keyed.scripts.push([{ fails: new ProviderError(ProviderErrorCode.Refused) }, done]);
    tab.stand.conversation().libraryAdded(shelvedLibrary.coordinate);
    await tab.stand.until(() => tab.stand.turns().length > 0);
    await tab.stand.rests();
    assert.deepEqual(requests(tab), []);
    tab.stand.conversation().askAgain(tab.stand.turns()[0]!.id);
    await tab.stand.rests();
    assert.deepEqual(requests(tab), [toWritten]);
  });
});
