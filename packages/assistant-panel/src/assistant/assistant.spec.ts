/**
 * Whole turns of the assistant: what the person does goes in at a conversation,
 * and what they are left with is read from the state the panel draws, from the
 * brain, and from what the model was sent.
 */

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import type { ModelTransport } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import type { Providers } from "../setup/providers";
import type { AssistantStand, WrittenProvider } from "./test-only-stand";
import {
  assistantStand,
  goodKey,
  keyAccess,
  mapDevice,
  mapStorage,
  placing,
  serverAccess,
  shelvedLibrary,
  signalTile,
  writtenProvider,
  writtenServer,
} from "./test-only-stand";

const done: ScriptedCall = { text: ["Done."] };
const silent: ScriptedCall = { hangs: true };

function failure(code: ProviderErrorCode): ScriptedCall {
  return { fails: new ProviderError(code, { detail: "vendor words", retryAfterMs: 0 }) };
}

/** An assistant whose one transport plays what `script` writes for the stand. */
async function playing(script: (stand: AssistantStand) => readonly ScriptedCall[]) {
  const provider = writtenProvider();
  const stand = assistantStand(provider);
  provider.scripts.push(script(stand));
  const requests = () => provider.made[0]?.transport.requests ?? [];
  return { stand, provider, requests };
}

const endings = (stand: Pick<AssistantStand, "turns">) => stand.turns().map((turn) => turn.ending);
const kinds = (stand: Pick<AssistantStand, "turns">) => stand.turns().map((turn) => turn.ending?.kind);
const asked = (stand: Pick<AssistantStand, "turns">) =>
  stand.turns().map(({ request }) => (request.kind === "text" ? request.text : request.coordinate));
const boxOf = (stand: Pick<AssistantStand, "conversation">) => stand.conversation().getState().draft;

describe("a request", () => {
  test("lands its edit in the brain and ends on the final message, without the text beside its tool calls", async () => {
    const { stand } = await playing(({ ruleId }) => [
      { text: ["First I will look."], toolCalls: [{ id: "look", name: "read_catalog", input: {} }] },
      { text: ["Now the tile."], toolCalls: [placing(ruleId, signalTile)] },
      { text: ["It now waits for the signal."] },
    ]);

    await stand.ask("wait for the signal");

    const [turn] = stand.turns();
    assert.deepEqual(stand.whenTiles(), [signalTile]);
    assert.deepEqual(turn!.ending, { kind: "finished", message: "It now waits for the signal." });
    assert.deepEqual(turn!.changes?.rules, { added: 1, changed: 0, removed: 0 });
    assert.equal(JSON.stringify(turn).includes("First I will look."), false);
    assert.equal(boxOf(stand), "");
  });

  test("shows what the turn is at from its start until its end", async () => {
    const { stand } = await playing(({ ruleId }) => [
      { toolCalls: [placing(ruleId, signalTile)] },
      failure(ProviderErrorCode.Overloaded),
      { toolCalls: [{ id: "build", name: "compile", input: {} }] },
      done,
    ]);
    const shown: string[] = [];
    stand.assistant.subscribe(() => {
      const turn = stand.turns()[0];
      const at = turn && (turn.ending?.kind ?? turn.activity);
      if (at && shown[shown.length - 1] !== at) shown.push(at);
    });

    await stand.ask("wait for the signal");

    assert.deepEqual(shown, [
      "thinking",
      "editing",
      "thinking",
      "waiting-to-retry",
      "thinking",
      "checking",
      "thinking",
      "finished",
    ]);
  });

  test("that follows another is sent with what was said before, on the same transport", async () => {
    const { stand, provider, requests } = await playing(() => [{ text: ["A red one or a blue one?"] }, done]);

    await stand.ask("add a light");
    await stand.ask("the red one");

    assert.equal(provider.made.length, 1);
    const second = JSON.stringify(requests()[1]);
    for (const text of ["add a light", "A red one or a blue one?", "the red one"])
      assert.ok(second.includes(text), text);
  });

  test("that is blank starts nothing and reports nothing", async () => {
    const { stand } = await playing(() => []);

    stand.say("  \n");

    assert.deepEqual(stand.turns(), []);
    assert.deepEqual(stand.events, []);
  });
});

describe("two brains", () => {
  test("each run a turn of their own at once, and keep their conversations apart", async () => {
    const provider = writtenProvider();
    const stand = assistantStand(provider);
    provider.scripts.push(
      [silent],
      [{ toolCalls: [placing(stand.other.ruleId, signalTile)] }, { text: ["The other is done."] }]
    );

    stand.say("keep going");
    await stand.other.ask("wait for the signal");

    assert.deepEqual(kinds(stand), [undefined], "the first still runs");
    assert.deepEqual(endings(stand.other), [{ kind: "finished", message: "The other is done." }]);
    assert.deepEqual(stand.whenTiles(), []);
    assert.deepEqual(stand.other.whenTiles(), [signalTile]);

    stand.assistant.stopAll();
    await stand.rests();
  });
});

// A copy of a document holds brains with the ids of the original's.
describe("brains of two scopes that share an id", () => {
  let scope: string;
  let stand: AssistantStand;

  beforeEach(async () => {
    scope = "original";
    const provider = writtenProvider();
    provider.scripts.push([done], [silent]);
    stand = assistantStand(provider, undefined, () => scope);
    await stand.ask("asked in the original");
    scope = "copy";
  });

  test("hold separate conversations, each found again on coming back", () => {
    assert.deepEqual(asked(stand), []);
    stand.conversation().setDraft("for the copy");

    scope = "original";
    assert.deepEqual([asked(stand), boxOf(stand)], [["asked in the original"], ""]);
    scope = "copy";
    assert.equal(boxOf(stand), "for the copy");
  });

  test("begin a new conversation apart, and are stopped and forgotten together", async () => {
    stand.assistant.startOver(stand.brainId);
    scope = "original";
    assert.deepEqual(asked(stand), ["asked in the original"]);

    scope = "copy";
    stand.say("keep going");
    scope = "original";
    stand.assistant.stopAll();
    scope = "copy";
    await stand.rests();
    assert.deepEqual(kinds(stand), ["stopped"]);

    stand.assistant.forgetConversations();
    for (scope of ["original", "copy"]) assert.deepEqual(asked(stand), []);
  });
});

describe("a request sent while a turn runs", () => {
  test("waits for it, and runs as one with those typed after it", async () => {
    const { stand, requests } = await playing(() => [silent, done]);
    stand.say("wait for the signal");
    await stand.until(() => requests().length === 1);

    stand.say("then ring");
    stand.say("twice");
    assert.deepEqual(
      stand
        .conversation()
        .getState()
        .waiting.map(({ text }) => text),
      ["then ring", "twice"]
    );
    stand.conversation().stop();
    await stand.rests();

    assert.deepEqual(asked(stand), ["wait for the signal", "then ring\ntwice"]);
    assert.deepEqual(kinds(stand), ["stopped", "finished"]);
  });

  test("is taken back above what is typed in the box", async () => {
    const { stand } = await playing(() => [silent]);
    stand.say("wait for the signal");
    stand.say("then ring");
    stand.conversation().setDraft("or not");

    stand.conversation().takeBack(stand.conversation().getState().waiting[0]!.id);

    assert.deepEqual(stand.conversation().getState().waiting, []);
    assert.equal(boxOf(stand), "then ring\nor not");
    stand.assistant.stopAll();
    await stand.rests();
  });

  test("is sent at once by itself, stopping the turn, with the rest left waiting for theirs", async () => {
    const { stand, requests } = await playing(() => [silent, done, done]);
    stand.say("wait for the signal");
    stand.say("then ring");
    stand.say("then flash");
    await stand.until(() => requests().length === 1);

    stand.conversation().sendNow(stand.conversation().getState().waiting[1]!.id);
    await stand.rests();

    assert.deepEqual(asked(stand), ["wait for the signal", "then flash", "then ring"]);
    assert.deepEqual(kinds(stand), ["stopped", "finished", "finished"]);
  });
});

describe("a library the assistant offered", () => {
  const { coordinate } = shelvedLibrary;
  const offering: ScriptedCall = {
    toolCalls: [{ id: "offer", name: "offer_libraries", input: { coordinates: [coordinate, "example-org/none"] } }],
  };

  test("stands on the turn once, and starts a turn that carries on with it when it is added", async () => {
    const { stand, requests } = await playing(() => [offering, offering, done, { text: ["It is in place."] }]);
    await stand.ask("which way is north");
    assert.deepEqual(stand.turns()[0]!.offered, [coordinate]);

    stand.conversation().libraryAdded(coordinate);
    await stand.rests();

    assert.ok(JSON.stringify(requests()[3]).includes(`the library ${coordinate}`));
    assert.deepEqual(endings(stand)[1], { kind: "finished", message: "It is in place." });
    assert.deepEqual(
      stand.events.map(({ event }) => event),
      ["assistant.send"],
      "adding a library is no request the person sent"
    );
  });

  test("added while a turn runs waits for it, once, in a turn of its own", async () => {
    const { stand, requests } = await playing(() => [silent, done, done]);
    stand.say("wait for the signal");
    await stand.until(() => requests().length === 1);
    stand.conversation().libraryAdded(coordinate);
    stand.conversation().libraryAdded(coordinate);
    stand.say("then ring");

    stand.conversation().stop();
    await stand.rests();

    assert.deepEqual(asked(stand), ["wait for the signal", coordinate, "then ring"]);
  });

  test("whose turn fails is offered to be carried on with again, leaving the box alone", async () => {
    const { stand } = await playing(() => [failure(ProviderErrorCode.Unreachable), done]);
    stand.conversation().libraryAdded(coordinate);
    await stand.rests();
    assert.equal(stand.turns()[0]!.unmetRequest, "to-ask-again");
    assert.equal(boxOf(stand), "");

    stand.conversation().askAgain(stand.turns()[0]!.id);
    await stand.rests();

    assert.deepEqual(asked(stand), [coordinate, coordinate]);
  });
});

describe("whether a turn runs", () => {
  test("changes for its own brain at the start and at the end, and a subscriber is told of both", async () => {
    const { stand, requests } = await playing(({ ruleId }) => [{ toolCalls: [placing(ruleId, signalTile)] }, silent]);
    const told: boolean[] = [];
    stand.assistant.subscribe(() => {
      const isRunning = stand.assistant.isTurnRunning(stand.brainId);
      if (told[told.length - 1] !== isRunning) told.push(isRunning);
    });
    assert.equal(stand.assistant.isTurnRunning(stand.brainId), false);

    stand.say("wait for the signal");
    await stand.until(() => requests().length === 2);
    assert.equal(stand.assistant.isTurnRunning(stand.other.brainId), false);
    stand.assistant.stopTurn(stand.other.brainId);
    assert.equal(stand.assistant.isTurnRunning(stand.brainId), true);
    stand.assistant.stopTurn(stand.brainId);
    await stand.rests();

    assert.deepEqual(told, [false, true, false]);
    assert.deepEqual(endings(stand), [{ kind: "stopped" }]);
  });

  const otherEndings: { kind: string; script: readonly ScriptedCall[]; isTakenOver?: true }[] = [
    { kind: "finished", script: [done] },
    { kind: "gave-up", script: [{ text: [" "] }, { text: [" "] }] },
    { kind: "failed", script: [failure(ProviderErrorCode.CredentialRejected)] },
    {
      kind: "person-took-over",
      script: [{ toolCalls: [{ id: "look", name: "read_catalog", input: {} }] }, done],
      isTakenOver: true,
    },
  ];
  for (const { kind, script, isTakenOver } of otherEndings) {
    test(`is told once more as a turn ends as ${kind}`, async () => {
      const { stand } = await playing(() => script);
      const told: boolean[] = [];
      stand.assistant.subscribe(() => {
        const isRunning = stand.assistant.isTurnRunning(stand.brainId);
        if (isTakenOver && isRunning) stand.activity.noteMutation(stand.brainId);
        if (told[told.length - 1] !== isRunning) told.push(isRunning);
      });

      await stand.ask("wait for the signal");

      assert.deepEqual(told, [false, true, false]);
      assert.deepEqual(kinds(stand), [kind]);
    });
  }
});

describe("a turn that is interrupted", () => {
  test("by Stop keeps what landed and lists it, calls the model no more, and leaves the box alone", async () => {
    const { stand, requests } = await playing(({ ruleId }) => [{ toolCalls: [placing(ruleId, signalTile)] }, silent]);

    stand.say("wait for the signal");
    await stand.until(() => requests().length === 2);
    stand.conversation().stop();
    await stand.rests();

    const [turn] = stand.turns();
    assert.deepEqual(stand.whenTiles(), [signalTile]);
    assert.deepEqual(turn!.ending, { kind: "stopped" });
    assert.equal(turn!.changes?.rules.added, 1);
    assert.equal(turn!.unmetRequest, undefined);
    assert.equal(boxOf(stand), "");
    assert.equal(requests().length, 2);
  });

  test("by the person's own edit does not run the call it was about to make", async () => {
    const { stand } = await playing(({ ruleId }) => [
      { toolCalls: [{ id: "look", name: "read_catalog", input: {} }] },
      { toolCalls: [placing(ruleId, signalTile)] },
    ]);
    stand.assistant.subscribe(() => {
      if (stand.turns()[0]?.activity === "reading") stand.activity.noteMutation(stand.brainId);
    });

    await stand.ask("wait for the signal");

    assert.deepEqual(stand.whenTiles(), []);
    assert.deepEqual(endings(stand), [{ kind: "person-took-over" }]);
    assert.equal(boxOf(stand), "");
  });

  test("by the editor closing aborts its model call and starts nothing that waited, for every brain", async () => {
    const signals: AbortSignal[] = [];
    const provider = writtenProvider();
    const transport: ModelTransport = {
      async *streamTurn(_request, signal) {
        signals.push(signal);
        await new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      },
    };
    const stand = assistantStand({ ...provider, createTransport: () => transport });
    for (const brain of [stand, stand.other]) {
      brain.say("wait for the signal");
      brain.say("and then ring");
    }
    await stand.until(() => signals.length === 2);

    stand.assistant.stopAll();
    await stand.rests();
    await stand.other.rests();

    assert.deepEqual(
      signals.map((signal) => signal.aborted),
      [true, true]
    );
    assert.deepEqual([kinds(stand), kinds(stand.other)], [["stopped"], ["stopped"]]);
  });
});

describe("a turn that fails", () => {
  test("puts its request back in the box when the box is empty, and does not offer to ask again", async () => {
    const { stand, requests } = await playing(({ ruleId }) => [
      { toolCalls: [placing(ruleId, signalTile)] },
      failure(ProviderErrorCode.OutOfCredit),
    ]);

    await stand.ask("wait for the signal");
    const [turn] = stand.turns();
    stand.conversation().askAgain(turn!.id);
    await stand.rests();

    assert.deepEqual(turn!.ending, { kind: "failed", error: ProviderErrorCode.OutOfCredit });
    assert.equal(turn!.unmetRequest, "in-box");
    assert.equal(boxOf(stand), "wait for the signal");
    assert.deepEqual(stand.whenTiles(), [signalTile], "what landed stays");
    assert.equal(requests().length, 2, "asking again does nothing while the request is in the box");
  });

  test("leaves what the person typed meanwhile, and offers to ask again until that is done", async () => {
    const { stand } = await playing(() => [failure(ProviderErrorCode.Unreachable), done]);

    stand.say("wait for the signal");
    stand.conversation().setDraft("something else");
    await stand.rests();
    const [turn] = stand.turns();
    assert.equal(turn!.unmetRequest, "to-ask-again");
    assert.equal(boxOf(stand), "something else");

    stand.conversation().askAgain(turn!.id);
    await stand.rests();

    assert.equal(stand.turns()[0]!.unmetRequest, undefined);
    assert.deepEqual(asked(stand), ["wait for the signal", "wait for the signal"]);
    assert.equal(boxOf(stand), "something else");
  });

  test("by giving up counts as one", async () => {
    const { stand } = await playing(() => [{ text: [" "] }, { text: [" "] }]);

    await stand.ask("wait for the signal");

    assert.deepEqual(endings(stand), [{ kind: "gave-up" }]);
    assert.equal(boxOf(stand), "wait for the signal");
  });

  test("because no editor holds the brain never reaches the model", async () => {
    const { stand, requests } = await playing(() => [done]);
    stand.closeEditor();

    await stand.ask("wait for the signal");

    assert.deepEqual(endings(stand), [{ kind: "failed", error: "tool-failed" }]);
    assert.equal(requests().length, 0);
  });

  test("reports the provider and the code, and nothing anyone wrote", async () => {
    const { stand } = await playing(() => [failure(ProviderErrorCode.Refused), done]);

    await stand.ask("wait for the signal");
    stand.conversation().setDraft("ring");
    stand.conversation().send();
    await stand.rests();

    assert.deepEqual(stand.events, [
      { event: "assistant.send", props: { provider: "written" } },
      { event: "assistant.turn.fail", props: { provider: "written", code: ProviderErrorCode.Refused } },
      { event: "assistant.send", props: { provider: "written" } },
    ]);
  });
});

describe("a new conversation", () => {
  test("stops the turn, drops what waits and forgets what was said, leaving the brain and the box", async () => {
    const { stand, requests } = await playing(({ ruleId }) => [{ toolCalls: [placing(ruleId, signalTile)] }, silent]);
    stand.say("wait for the signal");
    await stand.until(() => requests().length === 2);
    stand.say("then ring");
    stand.conversation().setDraft("half a thought");
    const before = stand.conversation();

    stand.assistant.startOver(stand.brainId);

    assert.notEqual(stand.conversation(), before);
    assert.deepEqual(stand.conversation().getState(), {
      turns: [],
      waiting: [],
      isHeld: false,
      draft: "half a thought",
    });
    assert.deepEqual(stand.whenTiles(), [signalTile]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(requests().length, 2);
  });

  test("sends nothing of the one before it", async () => {
    const provider = writtenProvider();
    const stand = assistantStand(provider);
    provider.scripts.push([{ text: ["A red one or a blue one?"] }], [done]);
    await stand.ask("add a light");

    stand.assistant.startOver(stand.brainId);
    await stand.ask("ring");

    const sent = JSON.stringify(provider.made[1]!.transport.requests[0]!.messages);
    for (const text of ["add a light", "A red one or a blue one?"]) assert.equal(sent.includes(text), false, text);
  });

  test("runs no turn until the one it stopped has left the brain alone", async () => {
    const provider = writtenProvider();
    const stand = assistantStand(provider);
    // An accepted batch is replayed a step at a time, and a stop does not cut it short.
    const batch = {
      op: "batch",
      commands: [placing(stand.ruleId, signalTile).input, { op: "addRule", pageIndex: 0 }],
    };
    provider.scripts.push([{ toolCalls: [{ id: "batch", name: "propose_edit", input: batch }] }], [done]);
    stand.say("wait for the signal");
    await stand.until(() => stand.whenTiles().length === 1);

    stand.assistant.startOver(stand.brainId);
    await stand.ask("ring");

    const found = stand.turns()[0]!.brain!;
    assert.equal(found.pages[0]!.rules.length, 2, "the brain it read holds the whole batch");
  });

  test("hears nothing of a library added from the one before it", async () => {
    const { stand } = await playing(() => [done]);
    await stand.ask("which way is north");
    const before = stand.conversation();

    stand.assistant.startOver(stand.brainId);
    before.libraryAdded(shelvedLibrary.coordinate);
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.deepEqual(stand.turns(), []);
  });

  describe("begun from the line of a turn that grew too long, holds its request in the box", () => {
    const cases: readonly (readonly [string, (stand: AssistantStand) => void, string])[] = [
      ["as it was put back there", () => {}, "wait for the signal"],
      ["as the person changed it there", (stand) => stand.conversation().setDraft("wait"), "wait"],
      ["again after the person emptied it", (stand) => stand.conversation().setDraft(""), "wait for the signal"],
    ];
    for (const [name, change, box] of cases) {
      test(name, async () => {
        const { stand } = await playing(() => [failure(ProviderErrorCode.ContextFull)]);
        await stand.ask("wait for the signal");
        change(stand);

        stand.assistant.startOver(stand.brainId, stand.turns()[0]!.id);

        assert.equal(boxOf(stand), box);
        assert.deepEqual(stand.turns(), []);
      });
    }

    test("above what the person had typed meanwhile", async () => {
      const { stand } = await playing(() => [failure(ProviderErrorCode.ContextFull)]);
      stand.say("wait for the signal");
      stand.conversation().setDraft("and ring");
      await stand.rests();

      stand.assistant.startOver(stand.brainId, stand.turns()[0]!.id);

      assert.equal(boxOf(stand), "wait for the signal\nand ring");
    });
  });
});

describe("the access a turn runs on", () => {
  const signal = new AbortController().signal;
  const remembering = { remembered: true, use: false, signal };
  const keyed = (key: string) => ({ kind: "key", key }) as const;

  test("is the new key from the turn after it was replaced, with the conversation carried on", async () => {
    const provider = writtenProvider();
    const stand = assistantStand(provider);
    provider.scripts.push([{ text: ["A red one or a blue one?"] }], [done]);
    await stand.ask("add a light");

    await stand.assistant.providers.connect("written", keyed("written-key-2"), remembering);
    await stand.ask("the red one");

    assert.deepEqual(
      provider.made.map((made) => made.connection),
      [keyed(goodKey), keyed("written-key-2")]
    );
    assert.ok(JSON.stringify(provider.made[1]!.transport.requests[0]).includes("A red one or a blue one?"));
  });

  test("reaches neither the conversation, its transcript, the usage events nor the model's requests", async () => {
    const { stand, requests } = await playing(() => [done]);

    await stand.ask("wait for the signal");

    const everything = JSON.stringify([
      stand.conversation().getState(),
      stand.conversation().transcript(),
      stand.events,
      requests(),
    ]);
    assert.equal(everything.includes(goodKey), false);
  });

  test("once removed, is used by no further turn", async () => {
    const provider = writtenProvider();
    const storage = mapStorage(keyAccess());
    const stand = assistantStand(provider, storage);
    provider.scripts.push([done, done]);
    await stand.ask("wait for the signal");

    stand.assistant.providers.remove("written");
    await stand.ask("and then ring");

    assert.equal(storage.held(), undefined);
    assert.equal(provider.made.length, 1);
    assert.equal(provider.made[0]!.transport.requests.length, 1);
    assert.deepEqual(endings(stand)[1], { kind: "failed", error: ProviderErrorCode.CredentialRejected });
  });

  const removals: readonly (readonly [string, (stand: AssistantStand, other: Providers) => unknown])[] = [
    ["here", (stand) => stand.assistant.providers.remove("written")],
    ["in another tab", (_stand, other) => other.remove("written")],
    [
      "by one another tab keeps for itself",
      (_stand, other) => other.connect("written", keyed("written-key-2"), { ...remembering, remembered: false }),
    ],
  ];
  for (const [name, remove] of removals) {
    test(`once gone ${name}, stops the turn on it and drops what waits, and the conversation goes on with the next key`, async () => {
      const device = mapDevice();
      const provider = writtenProvider();
      const stand = assistantStand(provider, device.tab({ written: keyAccess() }));
      provider.scripts.push([{ toolCalls: [placing(stand.ruleId, signalTile)] }, silent], [done]);
      const other = assistantStand(writtenProvider(), device.tab()).assistant.providers;
      stand.say("wait for the signal");
      await stand.until(() => provider.made[0]?.transport.requests.length === 2);
      stand.say("then ring");

      await remove(stand, other);
      await stand.rests();

      assert.equal(stand.assistant.providers.getState().inUse, undefined);
      assert.deepEqual(kinds(stand), ["stopped"]);
      assert.deepEqual(stand.whenTiles(), [signalTile], "what landed stays");

      await stand.assistant.providers.connect("written", keyed("written-key-3"), remembering);
      await stand.ask("then flash");

      assert.deepEqual(asked(stand), ["wait for the signal", "then flash"]);
      assert.deepEqual(kinds(stand), ["stopped", "finished"]);
      assert.ok(JSON.stringify(provider.made[1]!.transport.requests[0]).includes("wait for the signal"));
    });
  }

  test("is given up on after the silence its provider allows", async () => {
    const provider = writtenProvider(undefined, { silenceMs: 5 });
    const stand = assistantStand(provider);
    provider.scripts.push([silent]);

    await stand.ask("wait for the signal");

    assert.deepEqual(endings(stand), [{ kind: "failed", error: ProviderErrorCode.Unreachable }]);
  });

  test("needs attention once a turn finds it refused, and no more once a turn finishes", async () => {
    const { stand } = await playing(() => [failure(ProviderErrorCode.CredentialRejected), done]);
    const trouble = () => stand.assistant.providers.standing("written").trouble;

    await stand.ask("wait for the signal");
    assert.equal(trouble(), "credential-rejected");
    await stand.ask("wait for the signal");
    assert.equal(trouble(), undefined);
  });

  test("whose provider's code does not load fails the turn, and serves the next once it does", async () => {
    const provider = writtenProvider();
    provider.scripts.push([done]);
    const stand = assistantStand(provider);
    const { listed } = stand.assistant.providers.standing("written");
    const { load } = listed;
    Object.assign(listed, { load: () => Promise.reject(new Error("offline")) });

    await stand.ask("wait for the signal");
    Object.assign(listed, { load });
    await stand.ask("wait for the signal");

    assert.deepEqual(endings(stand), [
      { kind: "failed", error: ProviderErrorCode.Unreachable },
      { kind: "finished", message: "Done." },
    ]);
  });
});

describe("two providers that stand ready", () => {
  /** An assistant on the written provider with the person's server ready beside it, in one tab of `device`. */
  function twoReady(device = mapDevice()) {
    const written = writtenProvider();
    const box = writtenServer();
    const stand = assistantStand([written, box], device.tab({ written: keyAccess(), box: serverAccess() }));
    return { stand, written, box, providers: stand.assistant.providers };
  }

  /** A script whose first call is held until `answer` is called. */
  function held(provider: WrittenProvider) {
    let answer = (): void => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const { createTransport } = provider;
    let asked = false;
    provider.createTransport = (connection) => {
      const transport = createTransport(connection);
      return {
        async *streamTurn(request, signal) {
          asked = true;
          await answered;
          yield* transport.streamTurn(request, signal);
        },
      };
    };
    return { answer: () => answer(), wasAsked: () => asked };
  }

  const sentTo = (provider: WrittenProvider): string =>
    JSON.stringify(provider.made.flatMap(({ transport }) => transport.requests.map(({ messages }) => messages)));

  test("are switched between turns, both ways, with the conversation going along", async () => {
    const { box, providers, stand, written } = twoReady();
    written.scripts.push([{ text: ["A red one or a blue one?"] }], [done]);
    box.scripts.push([{ text: ["How bright?"] }]);

    await stand.ask("add a light");
    providers.use("box");
    await stand.ask("the red one");
    providers.use("written");
    await stand.ask("very");

    assert.deepEqual(kinds(stand), ["finished", "finished", "finished"]);
    assert.deepEqual(
      stand.turns().map(({ listed }) => listed?.id),
      ["written", "box", "written"]
    );
    for (const said of ["add a light", "A red one or a blue one?", "the red one"])
      assert.ok(sentTo(box).includes(said));
    const last = JSON.stringify(written.made[1]!.transport.requests[0]!.messages);
    for (const said of ["A red one or a blue one?", "the red one", "How bright?", "very"])
      assert.ok(last.includes(said));
  });

  test("each get their own access and never the other's", async () => {
    const { box, providers, stand, written } = twoReady();
    written.scripts.push([done]);
    box.scripts.push([done]);
    await stand.ask("add a light");
    providers.use("box");
    await stand.ask("a red one");

    assert.deepEqual(
      [written, box].map(({ made }) => made.map(({ connection }) => connection)),
      [[keyAccess().connection], [serverAccess().connection]]
    );
  });

  test("are switched during a turn, which finishes where it began, and what waits runs on the new one", async () => {
    const { box, providers, stand, written } = twoReady();
    written.scripts.push([{ text: ["The first is done."] }]);
    box.scripts.push([done]);
    const { answer, wasAsked } = held(written);
    stand.say("wait for the signal");
    await stand.until(wasAsked);
    stand.say("then ring");

    providers.use("box");
    answer();
    await stand.rests();

    assert.deepEqual(kinds(stand), ["finished", "finished"]);
    assert.deepEqual(
      stand.turns().map(({ listed }) => listed?.id),
      ["written", "box"]
    );
    assert.ok(sentTo(box).includes("The first is done."));
  });

  test("leave a turn alone when the access of the other one is removed", async () => {
    const { answer, providers, stand } = (() => {
      const ready = twoReady();
      ready.written.scripts.push([done]);
      return { ...ready, ...held(ready.written) };
    })();
    stand.say("wait for the signal");

    providers.remove("box");
    answer();
    await stand.rests();

    assert.deepEqual(kinds(stand), ["finished"]);
  });

  test("stop a turn when the access it runs on is removed after a switch, and what waits goes on", async () => {
    const { box, providers, stand, written } = twoReady();
    written.scripts.push([silent]);
    box.scripts.push([done]);
    stand.say("wait for the signal");
    await stand.until(() => written.made[0]?.transport.requests.length === 1);
    stand.say("then ring");
    providers.use("box");

    providers.remove("written");
    await stand.rests();

    assert.deepEqual(kinds(stand), ["stopped", "finished"]);
  });

  test("do not stand in for each other when the one in use fails or loses its access", async () => {
    const { box, providers, stand, written } = twoReady();
    written.scripts.push([failure(ProviderErrorCode.CredentialRejected)]);
    await stand.ask("wait for the signal");
    assert.equal(providers.getState().inUse?.listed.id, "written");

    providers.remove("written");
    await stand.ask("then ring");

    assert.equal(providers.getState().inUse, undefined);
    assert.deepEqual(box.made, []);
  });

  test("are switched in the other tabs too, whose running turn finishes where it began", async () => {
    const device = mapDevice();
    const { box, stand, written } = twoReady(device);
    const other = twoReady(device);
    written.scripts.push([done]);
    box.scripts.push([done]);
    const { answer, wasAsked } = held(written);
    stand.say("wait for the signal");
    await stand.until(wasAsked);

    other.providers.use("box");
    answer();
    await stand.rests();
    await stand.ask("then ring");

    assert.deepEqual(
      stand.turns().map(({ ending, listed }) => [listed?.id, ending?.kind]),
      [
        ["written", "finished"],
        ["box", "finished"],
      ]
    );
  });
});
