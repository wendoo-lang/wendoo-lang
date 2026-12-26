/**
 * Whole turns of an assistant that runs in the page: what the person asks goes
 * in at the machine, and what they are left with is read from the conversation
 * the panel draws, from the brain, and from what the model was sent.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ModelTransport } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import type { ConversationAssistantEntry } from "@wendoo/assistant-relay";
import { AssistantStatus, doingFor, pendingFor } from "../session/machine";
import type { InPageStand } from "./test-only-stand";
import { goodKey, inPageStand, mapStorage, placing, signalTile, writtenProvider } from "./test-only-stand";
import { endingReason } from "./words";

const done: ScriptedCall = { text: ["Done."] };

/** Resolve once everything already scheduled has run. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** What `turn` said, one entry per run of narration. */
function said(turn: ConversationAssistantEntry): string[] {
  return turn.steps.flatMap((step) => (step.kind === "narration" ? [step.text] : []));
}

/** The tools `turn` had the panel run. */
function called(turn: ConversationAssistantEntry): string[] {
  return turn.steps.flatMap((step) => (step.kind === "toolCall" ? [step.call.name] : []));
}

/** What the model call at `at` was sent, as one text. */
function sentTo(transport: { requests: readonly unknown[] }, at: number): string {
  return JSON.stringify(transport.requests[at]);
}

/** Resolve once `calls` model calls have been made over `transport` and the turn is still running. */
async function hanging(stand: InPageStand, transport: () => { requests: readonly unknown[] } | undefined, calls = 1) {
  while ((transport()?.requests.length ?? 0) < calls) await flush();
  assert.equal(stand.machine.getState().status, AssistantStatus.TurnActive);
}

describe("an ask", () => {
  test("lands its edit in the brain and says the final message once, without the text beside its tool calls", async () => {
    const provider = writtenProvider();
    const stand = await inPageStand(provider);
    provider.scripts.push([
      { text: ["First I will look."], toolCalls: [{ id: "look", name: "read_catalog", input: {} }] },
      { text: ["Now the tile."], toolCalls: [placing(stand.ruleId, signalTile)] },
      { text: ["It now waits for the signal."] },
    ]);

    await stand.ask("wait for the signal");

    const [turn] = stand.turns();
    assert.deepEqual(stand.whenTiles(), [signalTile]);
    assert.deepEqual(called(turn!), ["read_catalog", "propose_edit"], "the harness's own reads are not among them");
    assert.deepEqual(said(turn!), ["It now waits for the signal."]);
    assert.deepEqual(turn!.ending, { kind: "end", code: "complete" });
  });

  test("shows an activity from its start until its message", async () => {
    const provider = writtenProvider();
    const stand = await inPageStand(provider);
    provider.scripts.push([
      { toolCalls: [placing(stand.ruleId, signalTile)] },
      { fails: new ProviderError(ProviderErrorCode.Overloaded, { retryAfterMs: 0 }) },
      { toolCalls: [{ id: "build", name: "compile", input: {} }] },
      done,
    ]);
    const shown: string[] = [];
    stand.machine.subscribe(() => {
      const state = stand.machine.getState();
      const doing = doingFor(state.doing, stand.brainId);
      const at = doing === undefined ? "nothing" : doing.kind === "writing" ? doing.tool : doing.kind;
      if (state.status === AssistantStatus.TurnActive && shown[shown.length - 1] !== at) shown.push(at);
    });

    await stand.ask("wait for the signal");

    // The first and last entries are the machine's own steps around the turn, taken in one pass with it.
    assert.deepEqual(shown, [
      "nothing",
      "planning",
      "propose_edit",
      "serving",
      "planning",
      "waiting-to-retry",
      "planning",
      "compile",
      "serving",
      "planning",
      "nothing",
    ]);
  });

  test("that follows another is sent with what was said before, on the same transport", async () => {
    const provider = writtenProvider();
    const stand = await inPageStand(provider);
    provider.scripts.push([{ text: ["A red one or a blue one?"] }, done]);

    await stand.ask("add a light");
    await stand.ask("the red one");

    assert.equal(provider.made.length, 1);
    const second = sentTo(provider.made[0]!.transport, 1);
    for (const text of ["add a light", "A red one or a blue one?", "the red one"])
      assert.ok(second.includes(text), text);
  });

  test("made by adding an offered library carries on with it", async () => {
    const provider = writtenProvider();
    const stand = await inPageStand(provider);
    provider.scripts.push([done, { text: ["It is in place."] }]);
    await stand.ask("which way is north");

    stand.machine.libraryAdded(stand.brainId, "example-org/lib-position");
    await stand.until((state) => state.status === AssistantStatus.Ready && stand.turns().length === 2);

    assert.ok(sentTo(provider.made[0]!.transport, 1).includes("example-org/lib-position"));
    assert.deepEqual(said(stand.turns()[1]!), ["It is in place."]);
  });
});

describe("a turn that is interrupted", () => {
  test("by Stop keeps what landed and calls the model no more", async () => {
    const provider = writtenProvider();
    const stand = await inPageStand(provider);
    provider.scripts.push([{ toolCalls: [placing(stand.ruleId, signalTile)] }, { hangs: true }]);

    stand.machine.send("wait for the signal");
    await hanging(stand, () => provider.made[0]?.transport, 2);
    stand.machine.stop();
    await stand.until((state) => state.status === AssistantStatus.Ready);

    assert.deepEqual(stand.whenTiles(), [signalTile]);
    assert.deepEqual(stand.turns()[0]!.ending, { kind: "end", code: "stopped" });
    assert.equal(provider.made[0]!.transport.requests.length, 2);
  });

  test("by the person's own edit does not run the call it was about to make, and says why it stopped", async () => {
    const provider = writtenProvider();
    const stand = await inPageStand(provider);
    provider.scripts.push([
      { toolCalls: [{ id: "look", name: "read_catalog", input: {} }] },
      { toolCalls: [placing(stand.ruleId, signalTile)] },
    ]);
    const unsubscribe = stand.machine.subscribe(() => {
      if (stand.turns()[0]?.steps.length !== 1) return;
      unsubscribe();
      stand.activity.noteMutation(stand.brainId);
    });

    await stand.ask("wait for the signal");

    assert.deepEqual(stand.whenTiles(), []);
    assert.deepEqual(stand.turns()[0]!.ending, { kind: "end", code: "stopped" });
    assert.deepEqual(stand.assistant.endings(stand.brainId), [{ kind: "person-took-over" }]);
  });

  test("by the editor closing starts nothing that was waiting behind it", async () => {
    const provider = writtenProvider();
    const stand = await inPageStand(provider);
    provider.scripts.push([{ hangs: true }, done]);
    stand.machine.send("wait for the signal");
    await hanging(stand, () => provider.made[0]?.transport);
    stand.machine.send("and then ring");

    stand.machine.stopAll();
    await stand.until((state) => state.status === AssistantStatus.Ready);
    await flush();

    assert.deepEqual(pendingFor(stand.machine.getState().pending, stand.brainId), []);
    assert.equal(provider.made[0]!.transport.requests.length, 1);
  });

  test("by the session closing has its model call aborted", async () => {
    let signal: AbortSignal | undefined;
    const provider = writtenProvider();
    const silent: ModelTransport = {
      async *streamTurn(_request, given) {
        signal = given;
        await new Promise((_resolve, reject) => given.addEventListener("abort", () => reject(given.reason)));
      },
    };
    const stand = await inPageStand({ ...provider, createTransport: () => silent });
    stand.machine.send("wait for the signal");
    while (!signal) await flush();

    stand.machine.close();

    assert.equal(signal.aborted, true);
  });
});

describe("a turn that fails", () => {
  const vendorWords = "vendor words nobody should read";

  /** What the person can do about each failure, by its code. */
  const remedies: readonly (readonly [ProviderErrorCode, { remedy?: string; asksAgain: boolean }])[] = [
    [ProviderErrorCode.CredentialRejected, { remedy: "action", asksAgain: true }],
    [ProviderErrorCode.OutOfCredit, { remedy: "https://written.test/billing", asksAgain: true }],
    [ProviderErrorCode.RateLimited, { asksAgain: true }],
    [ProviderErrorCode.Overloaded, { asksAgain: true }],
    [ProviderErrorCode.Unreachable, { asksAgain: true }],
    [ProviderErrorCode.ContextFull, { asksAgain: false }],
    [ProviderErrorCode.Refused, { asksAgain: false }],
  ];

  for (const [code, { remedy, asksAgain }] of remedies) {
    test(`as ${code} tells the person that, and what they can do`, async () => {
      const provider = writtenProvider();
      const stand = await inPageStand(provider);
      const failure: ScriptedCall = { fails: new ProviderError(code, { detail: vendorWords, retryAfterMs: 0 }) };
      provider.scripts.push([failure, failure]);

      await stand.ask("wait for the signal");

      assert.deepEqual(stand.turns()[0]!.ending, { kind: "end", code: "failed" });
      const [ending] = stand.assistant.endings(stand.brainId);
      const reason = endingReason(ending!, provider, () => {})!;
      assert.equal(reason.code, code);
      assert.equal(reason.remedy?.kind === "link" ? reason.remedy.url : reason.remedy?.kind, remedy);
      assert.equal(reason.offersAskAgain, asksAgain);
      assert.equal(JSON.stringify([stand.turns(), reason]).includes(vendorWords), false);
    });
  }

  test("because no editor stands the brain never reaches the model", async () => {
    const provider = writtenProvider();
    const stand = await inPageStand(provider);
    provider.scripts.push([done]);
    stand.closeEditor();

    await stand.ask("wait for the signal");

    assert.deepEqual(stand.assistant.endings(stand.brainId), [{ kind: "failed", error: "tool-failed" }]);
    assert.equal(provider.made[0]!.transport.requests.length, 0);
  });
});

describe("the key a turn runs on", () => {
  test("is the new one from the turn after it was replaced, with the conversation carried on", async () => {
    const provider = writtenProvider();
    const stand = await inPageStand(provider);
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
    assert.ok(sentTo(provider.made[1]!.transport, 0).includes("A red one or a blue one?"));
  });

  test("reaches neither the conversation, its endings, nor the model's requests", async () => {
    const provider = writtenProvider();
    const stand = await inPageStand(provider);
    provider.scripts.push([done]);

    await stand.ask("wait for the signal");

    const everything = JSON.stringify([
      stand.turns(),
      stand.assistant.endings(stand.brainId),
      provider.made[0]!.transport.requests,
    ]);
    assert.equal(everything.includes(goodKey), false);
  });

  test("once removed, is used by no further turn", async () => {
    const provider = writtenProvider();
    const storage = mapStorage({ key: goodKey, remembered: true });
    const stand = await inPageStand(provider, storage);
    provider.scripts.push([done, done]);
    await stand.ask("wait for the signal");

    stand.assistant.access.disconnect();
    await stand.ask("and then ring");

    assert.equal(storage.held.size, 0);
    assert.equal(provider.made[0]!.transport.requests.length, 1);
    assert.deepEqual(stand.assistant.endings(stand.brainId)[1], {
      kind: "failed",
      error: ProviderErrorCode.CredentialRejected,
    });
  });
});
