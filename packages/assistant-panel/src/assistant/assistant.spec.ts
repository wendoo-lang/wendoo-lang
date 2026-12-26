/**
 * Whole turns of the assistant: what the person does goes in at a conversation,
 * and what they are left with is read from the state the panel draws, from the
 * brain, and from what the model was sent.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ModelTransport } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import type { ModelProvider } from "@wendoo/assistant-providers";
import type { ProviderAccess } from "../setup/provider-access";
import type { AssistantStand } from "./test-only-stand";
import {
  assistantStand,
  goodKey,
  mapDevice,
  mapStorage,
  placing,
  shelvedLibrary,
  signalTile,
  writtenProvider,
} from "./test-only-stand";

const done: ScriptedCall = { text: ["Done."] };
const silent: ScriptedCall = { hangs: true };

function failure(code: ProviderErrorCode): ScriptedCall {
  return { fails: new ProviderError(code, { detail: "vendor words", retryAfterMs: 0 }) };
}

/** An assistant whose one transport plays what `script` writes for the stand. */
async function playing(script: (stand: AssistantStand) => readonly ScriptedCall[]) {
  const provider = writtenProvider();
  const stand = await assistantStand(provider);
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
    const stand = await assistantStand(provider);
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
    const { stand } = await playing(() => [silent, done, done]);
    stand.say("wait for the signal");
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
    const stand = await assistantStand({ ...provider, createTransport: () => transport });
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
      { event: "assistant.send", props: { via: "typed" } },
      { event: "assistant.turn.fail", props: { provider: "written", code: ProviderErrorCode.Refused } },
      { event: "assistant.send", props: { via: "typed" } },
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
    assert.deepEqual(stand.conversation().getState(), { turns: [], waiting: [], draft: "half a thought" });
    assert.deepEqual(stand.whenTiles(), [signalTile]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(requests().length, 2);
  });

  test("sends nothing of the one before it", async () => {
    const provider = writtenProvider();
    const stand = await assistantStand(provider);
    provider.scripts.push([{ text: ["A red one or a blue one?"] }], [done]);
    await stand.ask("add a light");

    stand.assistant.startOver(stand.brainId);
    await stand.ask("ring");

    const sent = JSON.stringify(provider.made[1]!.transport.requests[0]!.messages);
    for (const text of ["add a light", "A red one or a blue one?"]) assert.equal(sent.includes(text), false, text);
  });

  test("runs no turn until the one it stopped has left the brain alone", async () => {
    const provider = writtenProvider();
    const stand = await assistantStand(provider);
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

describe("the key a turn runs on", () => {
  test("is the new one from the turn after it was replaced, with the conversation carried on", async () => {
    const provider = writtenProvider();
    const stand = await assistantStand(provider);
    provider.scripts.push([{ text: ["A red one or a blue one?"] }], [done]);
    await stand.ask("add a light");

    await stand.assistant.access.connect("written-key-2", true, new AbortController().signal);
    await stand.ask("the red one");

    assert.deepEqual(
      provider.made.map((made) => made.connection),
      [
        { kind: "key", key: goodKey },
        { kind: "key", key: "written-key-2" },
      ]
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
    const storage = mapStorage({ key: goodKey, remembered: true });
    const stand = await assistantStand(provider, storage);
    provider.scripts.push([done, done]);
    await stand.ask("wait for the signal");

    stand.assistant.access.disconnect();
    await stand.ask("and then ring");

    assert.equal(storage.held(), undefined);
    assert.equal(provider.made.length, 1);
    assert.equal(provider.made[0]!.transport.requests.length, 1);
    assert.deepEqual(endings(stand)[1], { kind: "failed", error: ProviderErrorCode.CredentialRejected });
  });

  /** Two tabs of one device on one remembered key, and what the first tab's transports play, in the order they are made. */
  async function twoTabs(...scripts: ((stand: AssistantStand) => readonly ScriptedCall[])[]) {
    const device = mapDevice();
    const provider = writtenProvider();
    const stand = await assistantStand(provider, device.tab({ key: goodKey, remembered: true }));
    provider.scripts.push(...scripts.map((script) => script(stand)));
    const { access } = (await assistantStand(writtenProvider(), device.tab())).assistant;
    return { stand, provider, access };
  }

  const removals: readonly (readonly [string, (stand: AssistantStand, other: ProviderAccess) => unknown])[] = [
    ["here", (stand) => stand.assistant.access.disconnect()],
    ["in another tab", (_stand, other) => other.disconnect()],
    [
      "by one another tab keeps for itself",
      (_stand, other) => other.connect("written-key-2", false, new AbortController().signal),
    ],
  ];
  for (const [name, remove] of removals) {
    test(`once gone ${name}, stops the turn on it and drops what waits, and the conversation goes on with the next key`, async () => {
      const { stand, provider, access } = await twoTabs(
        ({ ruleId }) => [{ toolCalls: [placing(ruleId, signalTile)] }, silent],
        () => [done]
      );
      stand.say("wait for the signal");
      await stand.until(() => provider.made[0]?.transport.requests.length === 2);
      stand.say("then ring");

      await remove(stand, access);
      await stand.rests();

      assert.equal(stand.assistant.access.getState().kind, "setup");
      assert.deepEqual(kinds(stand), ["stopped"]);
      assert.deepEqual(stand.whenTiles(), [signalTile], "what landed stays");

      await stand.assistant.access.connect("written-key-3", true, new AbortController().signal);
      await stand.ask("then flash");

      assert.deepEqual(asked(stand), ["wait for the signal", "then flash"]);
      assert.deepEqual(kinds(stand), ["stopped", "finished"]);
      assert.ok(JSON.stringify(provider.made[1]!.transport.requests[0]).includes("wait for the signal"));
    });
  }

  test("replaced in another tab leaves a running turn to finish on the one it began with", async () => {
    let answer = (): void => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const device = mapDevice();
    const written = writtenProvider();
    const used: unknown[] = [];
    const provider: ModelProvider = {
      ...written,
      createTransport: (connection) => {
        written.scripts.push([done, done]);
        const transport = written.createTransport(connection);
        return {
          async *streamTurn(request, signal) {
            used.push(connection);
            await answered;
            yield* transport.streamTurn(request, signal);
          },
        };
      },
    };
    const stand = await assistantStand(provider, device.tab({ key: goodKey, remembered: true }));
    const other = await assistantStand(writtenProvider(), device.tab());
    stand.say("wait for the signal");
    await stand.until(() => used.length === 1);

    await other.assistant.access.connect("written-key-2", true, new AbortController().signal);
    answer();
    await stand.rests();
    await stand.ask("then ring");

    assert.deepEqual(kinds(stand), ["finished", "finished"]);
    assert.deepEqual(used, [
      { kind: "key", key: goodKey },
      { kind: "key", key: "written-key-2" },
    ]);
  });
});
