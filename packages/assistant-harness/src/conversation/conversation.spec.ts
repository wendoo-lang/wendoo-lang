/**
 * Runs whole turns of a conversation: written model calls against the bridge's
 * fake target, whose brain, catalog and editor history are real.
 *
 * The fake target senses a signal (`sensor.fake.signal`) and acts with
 * `actuator.fake.emit`. A fresh brain holds one page with one empty rule,
 * at path `0/0`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AuthoringWorkspace, LibraryShelfEntry } from "@wendoo/assistant-bridge";
import { compileBrain, createAuthoringWorkspace, readProject } from "@wendoo/assistant-bridge";
import { createTargetAdapter, FakeActionKeys, FakeTileIds, ruleIdAt } from "@wendoo/assistant-bridge/testing";
import type { ScriptedCall } from "../testing/index.js";
import { ManualTimer, ScriptedTransport } from "../testing/index.js";
import type { ToolClient } from "../tools/tool-client.js";
import { createWorkspaceToolClient } from "../tools/workspace-tool-client.js";
import type { ConversationMessage, ModelTransport, ModelTurnRequest, ToolCall } from "../transport/model-transport.js";
import { ProviderError, ProviderErrorCode } from "../transport/provider-error.js";
import type { ConversationOptions } from "./conversation.js";
import { Conversation } from "./conversation.js";
import type { LandedCommand, TurnEnding, TurnEvent } from "./turn-events.js";

const signalTile = `tile.sensor->${FakeActionKeys.Signal}`;
const emitTile = `tile.actuator->${FakeActionKeys.Emit}`;
const loudlyTile = `tile.modifier->${FakeTileIds.Loudly}`;

/** A conversation over one fake-target brain, with everything a test looks at. */
interface Stand {
  readonly workspace: AuthoringWorkspace;
  readonly conversation: Conversation;
  readonly timer: ManualTimer;
  /** Id of the empty rule the brain opens with. */
  readonly ruleId: string;
  /** Run one turn over `transport`, collecting its events. */
  ask(
    text: string,
    transport: ModelTransport,
    options?: { signal?: AbortSignal; onEvent?: (event: TurnEvent) => void }
  ): Promise<{ readonly ending: TurnEnding; readonly events: readonly TurnEvent[] }>;
}

function stand(
  options: Partial<ConversationOptions> & {
    wrapTools?: (tools: ToolClient) => ToolClient;
    libraryShelf?: () => readonly LibraryShelfEntry[];
  } = {}
): Stand {
  const adapter = createTargetAdapter();
  const workspace: AuthoringWorkspace = {
    ...createAuthoringWorkspace(adapter, "signaller"),
    ...(options.libraryShelf ? { libraryShelf: options.libraryShelf } : {}),
  };
  const timer = new ManualTimer();
  const tools = createWorkspaceToolClient(() => workspace);
  const conversation = new Conversation({
    manifest: adapter.manifest(),
    tools: options.wrapTools?.(tools) ?? tools,
    timer: timer.timer,
    ...(options.personChanges ? { personChanges: options.personChanges } : {}),
    ...(options.limits ? { limits: options.limits } : {}),
  });
  return {
    workspace,
    conversation,
    timer,
    ruleId: ruleIdAt(workspace.brainDef, "0/0"),
    ask: async (text, transport, run = {}) => {
      const events: TurnEvent[] = [];
      const ending = await conversation.send(
        { kind: "text", text },
        {
          transport,
          ...(run.signal ? { signal: run.signal } : {}),
          onEvent: (event) => {
            events.push(event);
            run.onEvent?.(event);
          },
        }
      );
      return { ending, events };
    },
  };
}

/** A proposal placing `tileIds` on `side` of the rule `ruleId` names. */
function placing(id: string, ruleId: string, side: "when" | "do", ...tileIds: string[]): ToolCall {
  return { id, name: "propose_edit", input: { op: "placeTiles", ruleId, side, tileIds } };
}

/** The tile ids on both sides of the brain's first rule. */
function firstRule(workspace: AuthoringWorkspace): { when: string[]; do: string[] } {
  const rule = readProject(workspace).pages[0]!.rules[0]!;
  return { when: rule.when.map((tile) => tile.tileId), do: rule.do.map((tile) => tile.tileId) };
}

/** Every text block of `messages`, in order. */
function texts(messages: readonly ConversationMessage[]): string[] {
  return messages.flatMap((message) => message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])));
}

/** Tool calls of `request` that no result answers. A provider refuses a request holding any. */
function unanswered(request: ModelTurnRequest): string[] {
  const blocks = request.messages.flatMap((message): readonly { type: string }[] => message.content);
  const answered = new Set(
    blocks.flatMap((block) => ("toolUseId" in block && typeof block.toolUseId === "string" ? [block.toolUseId] : []))
  );
  return blocks.flatMap((block) =>
    block.type === "tool_use" && "id" in block && typeof block.id === "string" && !answered.has(block.id)
      ? [block.id]
      : []
  );
}

/** The ids the assistant turns of `request` stand under, in order. */
function turnIds(request: ModelTurnRequest): string[] {
  return request.messages.flatMap((message) => (message.role === "assistant" ? [message.turnId] : []));
}

const done: ScriptedCall = { text: ["Done."] };

describe("a turn that edits a brain", () => {
  test("leaves it compiling, reports each edit, and leaves each one to undo", async () => {
    const { workspace, ruleId, ask } = stand();
    const when = placing("a", ruleId, "when", signalTile);
    const act = placing("b", ruleId, "do", emitTile, loudlyTile);
    const transport = new ScriptedTransport([
      { thinks: true, text: ["First the sense."], toolCalls: [when, act] },
      { toolCalls: [{ id: "c", name: "compile", input: {} }] },
      { text: ["It now emits loudly ", "while the signal is on."] },
    ]);

    const { ending, events } = await ask("shout when the signal is on", transport);

    assert.deepEqual(ending, { kind: "finished", message: "It now emits loudly while the signal is on." });
    assert.deepEqual(firstRule(workspace), { when: [signalTile], do: [emitTile, loudlyTile] });
    assert.equal(compileBrain(workspace).ok, true);
    assert.deepEqual(
      events.map((event) => (event.kind === "activity" ? event.activity : event.kind)),
      ["started", "editing", "landed", "landed", "thinking", "checking", "thinking", "ended"]
    );
    const landed = events.flatMap((event) => (event.kind === "landed" ? event.edits : []));
    assert.deepEqual(
      landed.map((edit) => edit.command),
      [when.input, act.input]
    );
    assert.deepEqual(
      landed.map((edit) => edit.outcome.rule?.ruleId),
      [ruleId, ruleId]
    );

    assert.equal(workspace.history.undoDepth(), 2);
    workspace.history.undo();
    assert.deepEqual(firstRule(workspace), { when: [signalTile], do: [] });
    workspace.history.undo();
    assert.deepEqual(firstRule(workspace), { when: [], do: [] });
  });

  test("pairs each command of a batch with what that command left", async () => {
    const { ruleId, ask } = stand();
    const commands = [
      { op: "placeTiles", ruleId, side: "do", tileIds: [emitTile] },
      { op: "addRule", pageIndex: 0 },
      { op: "placeTile", ruleId: "#1", side: "do", tileId: emitTile },
    ];
    const transport = new ScriptedTransport([
      { toolCalls: [{ id: "a", name: "propose_edit", input: { op: "batch", commands } }] },
      done,
    ]);

    const { events } = await ask("emit twice", transport);

    const landed = events.filter((event) => event.kind === "landed");
    assert.equal(landed.length, 1, "one proposal is one event");
    assert.deepEqual(
      landed[0]!.edits.map((edit) => edit.command),
      commands
    );
    const [first, added, filled] = landed[0]!.edits.map((edit) => edit.outcome.rule?.ruleId);
    assert.equal(first, ruleId);
    assert.notEqual(added, ruleId);
    assert.equal(filled, added, "the third command filled the rule the second one made");
  });

  test("pairs commands sent without the op of a batch with what each left", async () => {
    const { ruleId, ask } = stand();
    const commands = [
      { op: "addRule", pageIndex: 0 },
      { op: "placeTile", ruleId, side: "do", tileId: emitTile },
    ];
    const transport = new ScriptedTransport([
      { toolCalls: [{ id: "a", name: "propose_edit", input: { commands } }] },
      done,
    ]);

    const { events } = await ask("emit", transport);

    const landed = events.filter((event) => event.kind === "landed");
    assert.equal(landed.length, 1);
    assert.deepEqual(
      landed[0]!.edits.map((edit) => edit.command),
      commands
    );
    const [added, filled] = landed[0]!.edits.map((edit) => edit.outcome.rule?.ruleId);
    assert.equal(filled, ruleId);
    assert.notEqual(added, ruleId);
  });

  for (const [form, packaging] of Object.entries({ "with its op": { op: "batch" }, "without its op": {} })) {
    test(`reports the one command of a batch of one, sent ${form}`, async () => {
      const { workspace, ruleId, ask } = stand();
      const command = { op: "placeTile", ruleId, side: "do", tileId: emitTile };
      const transport = new ScriptedTransport([
        { toolCalls: [{ id: "a", name: "propose_edit", input: { ...packaging, commands: [command] } }] },
        done,
      ]);

      const { events } = await ask("emit", transport);

      const landed = events.filter((event) => event.kind === "landed");
      assert.equal(landed.length, 1);
      assert.equal(landed[0]!.edits.length, 1);
      const [{ command: reported, outcome }] = landed[0]!.edits as [LandedCommand];
      assert.deepEqual(reported, command);
      assert.deepEqual(outcome.rule, readProject(workspace).pages[0]!.rules[0]);
      assert.deepEqual(firstRule(workspace), { when: [], do: [emitTile] });
    });
  }

  test("reports a tile sent under another command's property as the command that ran", async () => {
    const { ruleId, ask } = stand();
    const input = { op: "placeTile", ruleId, side: "do", tileIds: [emitTile, loudlyTile] };
    const transport = new ScriptedTransport([{ toolCalls: [{ id: "a", name: "propose_edit", input }] }, done]);

    const { events } = await ask("emit loudly", transport);

    const edits = events.flatMap((event) => (event.kind === "landed" ? event.edits : []));
    assert.deepEqual(
      edits.map(({ command }) => command),
      [{ ...input, op: "placeTiles" }]
    );
    assert.deepEqual(
      edits[0]!.outcome.rule?.do.map((tile) => tile.tileId),
      [emitTile, loudlyTile]
    );
  });

  test("carries on from a proposal the editor refuses", async () => {
    const { workspace, ruleId, ask } = stand();
    const transport = new ScriptedTransport([
      // An actuator has no place on a WHEN side.
      { toolCalls: [placing("a", ruleId, "when", emitTile)] },
      { toolCalls: [placing("b", ruleId, "do", emitTile)] },
      done,
    ]);

    const { ending, events } = await ask("emit", transport);

    assert.equal(ending.kind, "finished");
    assert.deepEqual(firstRule(workspace), { when: [], do: [emitTile] });
    assert.equal(events.filter((event) => event.kind === "landed").length, 1, "the refused edit is not reported");
    const answer = transport.requests[1]!.messages.at(-1)!.content[0]!;
    assert.equal(answer.type, "tool_result");
    const refusal = JSON.parse(answer.content);
    assert.equal(refusal.ok, false);
    assert.equal(typeof refusal.code, "number", "the model reads the code that refused it");
  });

  test("keeps text beside a tool call out of every event, and in the transcript", async () => {
    const { ask, conversation } = stand();
    const aside = "Let me look around first.";
    const transport = new ScriptedTransport([
      { text: [aside], toolCalls: [{ id: "a", name: "read_project", input: {} }] },
      done,
    ]);

    const { ending, events } = await ask("what does it do?", transport);

    assert.deepEqual(ending, { kind: "finished", message: "Done." });
    assert.equal(JSON.stringify(events).includes(aside), false);
    assert.ok(texts(conversation.transcript()[0]!.messages).includes(aside));
  });

  test("keeps the brain as it found it in the transcript, whatever it edits", async () => {
    const { ask, conversation, ruleId, workspace } = stand();
    const found = readProject(workspace);
    const transport = new ScriptedTransport([{ toolCalls: [placing("a", ruleId, "do", emitTile)] }, done]);

    await ask("emit", transport);

    assert.deepEqual(conversation.transcript()[0]!.brain, found);
    assert.notDeepEqual(readProject(workspace), found);
  });

  test("reports the libraries it offered that the shelf holds", async () => {
    const coordinate = "example-org/lib-position";
    const { ask } = stand({
      libraryShelf: () => [{ coordinate, name: "Position", version: "1.0.0", installed: false }],
    });
    const coordinates = [coordinate, "example-org/no-such-library"];
    const transport = new ScriptedTransport([
      { toolCalls: [{ id: "a", name: "offer_libraries", input: { coordinates } }] },
      done,
    ]);

    const { events } = await ask("go to the corner", transport);

    assert.deepEqual(
      events.filter((event) => event.kind === "offered"),
      [{ kind: "offered", coordinates: [coordinate] }]
    );
  });
});

describe("what a transport is given", () => {
  test("offers no way to run the brain, and refuses a call that tries", async () => {
    const reached: string[] = [];
    const { ask } = stand({
      wrapTools: (tools) => ({
        ...tools,
        call: (call, signal) => {
          reached.push(call.name);
          return tools.call(call, signal);
        },
      }),
    });
    const input = { scenario: { seed: 1, subject: "signaller" }, thinks: 1 };
    const transport = new ScriptedTransport([{ toolCalls: [{ id: "a", name: "simulate", input }] }, done]);

    await ask("does it work?", transport);

    const offered = transport.requests[0]!.tools.map((tool) => tool.name);
    assert.ok(offered.includes("propose_edit"));
    assert.equal(offered.includes("simulate"), false);
    assert.deepEqual(reached, []);
    const answer = transport.requests[1]!.messages.at(-1)!.content[0]!;
    assert.equal(answer.type === "tool_result" && answer.isError, true);
  });

  /**
   * The system prompt, the tool definitions and every tile's `assistant` note
   * are the whole of what the model reads of itself. The vocabulary of running a
   * brain is absent from all of it, because the model has no tool to do so.
   */
  test("says nothing of rehearsing", async () => {
    const { ask } = stand();
    const transport = new ScriptedTransport([done]);

    await ask("hello", transport);

    const { system, tools, messages } = transport.requests[0]!;
    assert.ok(system.includes("tile.shaper->"), "the shapers' notes are among what is read");
    assert.doesNotMatch(JSON.stringify([system, tools, messages]), /rehears|simulat/i);
  });

  test("holds the brain as the person left it, on every request", async () => {
    const { workspace, ruleId, ask } = stand();
    const transport = new ScriptedTransport([done, done]);

    await ask("hello", transport);
    await createWorkspaceToolClient(() => workspace).call(
      placing("p", ruleId, "do", emitTile),
      new AbortController().signal
    );
    await ask("and now?", transport);

    const project = JSON.stringify(readProject(workspace));
    const stated = texts(transport.requests[1]!.messages.slice(-1));
    assert.ok(stated.some((text) => text.includes(project)));
    assert.equal(
      texts(transport.requests[0]!.messages).some((text) => text.includes(project)),
      false
    );
    assert.equal(stated.at(-1), "and now?", "the person's words come last");
  });

  describe("when the target's tiles change", () => {
    const arriving = "tile.sensor->sensor.example.arrives";

    /** A stand whose first target tile gives way to {@link arriving} once `arrive` is called. */
    function changing(): Stand & { arrive(): void } {
      let arrived = false;
      const changingStand = stand({
        wrapTools: (tools) => ({
          ...tools,
          catalog: async (signal) => {
            const view = await tools.catalog(signal);
            const [environment, ...rest] = view.groups;
            const [first, ...others] = environment!.tiles;
            if (!arrived) return view;
            const tiles = [{ ...first!, tileId: arriving }, ...others];
            return { ...view, groups: [{ ...environment!, tiles }, ...rest] };
          },
        }),
      });
      return {
        ...changingStand,
        arrive: () => {
          arrived = true;
        },
      };
    }

    /** The texts of `request`'s newest message that name the tile that arrives. */
    function naming(request: ModelTurnRequest): string[] {
      return texts(request.messages.slice(-1)).filter((text) => text.includes(arriving));
    }

    test("the next request says so, once, and the system prompt stays", async () => {
      const { ask, arrive } = changing();
      const transport = new ScriptedTransport([done, done, done]);

      await ask("one", transport);
      arrive();
      await ask("two", transport);
      await ask("three", transport);

      const [one, two, three] = transport.requests;
      assert.equal(two!.system, one!.system);
      assert.deepEqual(
        [one!, two!, three!].map((request) => naming(request).length),
        [0, 1, 0]
      );
    });

    test("a request the model never answered leaves it to be said again", async () => {
      const { ask, arrive } = changing();
      const fails = new ProviderError(ProviderErrorCode.Unreachable);
      const transport = new ScriptedTransport([done, { fails }, done]);

      await ask("one", transport);
      arrive();
      await ask("two", transport);
      await ask("two", transport);

      assert.equal(naming(transport.requests[2]!).length, 1);
    });
  });
});

describe("one turn after another", () => {
  test("the second turn extends the first unchanged", async () => {
    const { ruleId, ask } = stand();
    const transport = new ScriptedTransport([
      { toolCalls: [placing("a", ruleId, "do", emitTile)] },
      { text: ["It emits now."] },
      { toolCalls: [placing("b", ruleId, "when", signalTile)] },
      done,
    ]);

    await ask("emit", transport);
    await ask("only when the signal is on", transport);

    const { requests } = transport;
    assert.equal(requests.length, 4);
    for (const [index, request] of requests.entries()) {
      if (index === 0) continue;
      const before = requests[index - 1]!;
      assert.deepEqual(request.messages.slice(0, before.messages.length), before.messages);
      assert.ok(request.messages.length > before.messages.length);
      assert.equal(request.system, before.system);
      assert.deepEqual(request.tools, before.tools);
      assert.equal(request.effort, before.effort);
    }
  });

  test("every turn the model wrote stands under the id its request named, final messages included", async () => {
    const { ask } = stand();
    const transport = new ScriptedTransport([
      { toolCalls: [{ id: "a", name: "read_project", input: {} }] },
      { text: ["It does nothing yet."] },
      done,
    ]);

    await ask("what does it do?", transport);
    await ask("thanks", transport);

    const [first, second, third] = transport.requests;
    assert.deepEqual(turnIds(third!), [first!.turnId, second!.turnId]);
    assert.equal(new Set(transport.requests.map((request) => request.turnId)).size, 3);
  });

  test("two conversations over one transport never share a turn id", async () => {
    const transport = new ScriptedTransport([done, done]);

    await stand().ask("one", transport);
    await stand().ask("two", transport);

    assert.notEqual(transport.requests[0]!.turnId, transport.requests[1]!.turnId);
  });

  test("refuses a second turn while one runs, and takes one again once it ended", async () => {
    const { conversation, ask } = stand();
    const stop = new AbortController();
    const transport = new ScriptedTransport([{ hangs: true }, done]);
    const running = ask("one", transport, { signal: stop.signal });

    await assert.rejects(conversation.send({ kind: "text", text: "two" }, { transport }));

    stop.abort();
    await running;
    assert.equal((await ask("three", transport)).ending.kind, "finished");
  });
});

describe("a turn that is cut off", () => {
  test("stops while the model writes, though the model never reacts", async () => {
    const { workspace, ruleId, ask } = stand();
    const stop = new AbortController();
    const transport = new ScriptedTransport([
      { toolCalls: [placing("a", ruleId, "do", emitTile)] },
      { toolCalls: [placing("b", ruleId, "when", signalTile)], hangs: true },
    ]);
    // Ignores the signal, as a request that cannot be cancelled does.
    const deaf: ModelTransport = {
      streamTurn: (request) => transport.streamTurn(request, new AbortController().signal),
    };

    const { ending, events } = await ask("emit", deaf, {
      signal: stop.signal,
      onEvent: (event) => {
        if (event.kind === "activity" && event.activity === "editing" && transport.requests.length === 2) stop.abort();
      },
    });

    assert.deepEqual(ending, { kind: "stopped" });
    assert.deepEqual(
      firstRule(workspace),
      { when: [], do: [emitTile] },
      "the landed edit stays, the unsent one never ran"
    );
    assert.equal(events.filter((event) => event.kind === "ended").length, 1);
  });

  test("stopped between two calls, runs no more of them and leaves none unanswered", async () => {
    const { workspace, ruleId, ask } = stand();
    const stop = new AbortController();
    const transport = new ScriptedTransport([
      { toolCalls: [placing("a", ruleId, "do", emitTile), placing("b", ruleId, "when", signalTile)] },
      done,
    ]);

    const { ending } = await ask("emit", transport, {
      signal: stop.signal,
      onEvent: (event) => {
        if (event.kind === "landed") stop.abort();
      },
    });
    assert.deepEqual(ending, { kind: "stopped" });
    assert.deepEqual(firstRule(workspace), { when: [], do: [emitTile] });

    await ask("go on", transport);
    assert.deepEqual(unanswered(transport.requests[1]!), []);
  });

  test("ends when the person changes the brain, running no call after it", async () => {
    let changes = 7;
    const { workspace, ruleId, ask } = stand({ personChanges: () => changes });
    const transport = new ScriptedTransport([
      { toolCalls: [placing("a", ruleId, "do", emitTile), placing("b", ruleId, "when", signalTile)] },
      done,
    ]);

    const { ending } = await ask("emit", transport, {
      onEvent: (event) => {
        if (event.kind === "landed") changes++;
      },
    });
    assert.deepEqual(ending, { kind: "person-took-over" });
    assert.deepEqual(firstRule(workspace), { when: [], do: [emitTile] });
    assert.equal(transport.requests.length, 1);

    const next = await ask("carry on", transport);
    assert.equal(next.ending.kind, "finished", "only a change made during the turn ends it");
    assert.deepEqual(unanswered(transport.requests[1]!), []);
  });

  test("reads as stopped when it is stopped in its last allowed model call", async () => {
    const { ruleId, ask } = stand({ limits: { maxModelCalls: 1 } });
    const stop = new AbortController();
    const transport = new ScriptedTransport([{ toolCalls: [placing("a", ruleId, "do", emitTile)] }]);

    const { ending } = await ask("emit", transport, {
      signal: stop.signal,
      onEvent: (event) => {
        if (event.kind === "landed") stop.abort();
      },
    });

    assert.deepEqual(ending, { kind: "stopped" });
  });

  test("reads and calls nothing when it is stopped before it starts", async () => {
    const { ask } = stand();
    const stop = new AbortController();
    stop.abort();
    const transport = new ScriptedTransport([done]);

    const { ending, events } = await ask("emit", transport, { signal: stop.signal });

    assert.deepEqual(ending, { kind: "stopped" });
    assert.deepEqual(events, [{ kind: "started" }, { kind: "ended", ending }]);
    assert.equal(transport.requests.length, 0);
  });
});

describe("a turn that fails", () => {
  test("keeps the edits that landed, and what the provider said for the transcript alone", async () => {
    const { workspace, conversation, ruleId, ask } = stand();
    const detail = "vendor words";
    const transport = new ScriptedTransport([
      { toolCalls: [placing("a", ruleId, "do", emitTile)] },
      { fails: new ProviderError(ProviderErrorCode.OutOfCredit, { detail }) },
      done,
    ]);

    const { ending, events } = await ask("emit", transport);

    assert.deepEqual(ending, { kind: "failed", error: "out-of-credit" });
    assert.deepEqual(firstRule(workspace), { when: [], do: [emitTile] });
    assert.equal(JSON.stringify(events).includes(detail), false);
    assert.equal(conversation.transcript()[0]!.detail, detail);

    await ask("again", transport);
    assert.deepEqual(
      turnIds(transport.requests[2]!),
      [transport.requests[0]!.turnId],
      "the edit it made is still known"
    );
  });

  test("leaves a request the model never answered out of the next one", async () => {
    const { ask } = stand();
    const transport = new ScriptedTransport([{ fails: new ProviderError(ProviderErrorCode.CredentialRejected) }, done]);

    await ask("emit please", transport);
    await ask("emit please", transport);

    const asked = texts(transport.requests[1]!.messages).filter((text) => text === "emit please");
    assert.equal(asked.length, 1);
  });

  test("a refusal keeps landed edits and is not sent to the model again", async () => {
    const { workspace, ruleId, ask } = stand();
    const transport = new ScriptedTransport([
      done,
      { toolCalls: [placing("a", ruleId, "do", emitTile)] },
      { text: ["I will not"], stopReason: "refusal" },
      done,
    ]);
    await ask("hello", transport);

    const { ending } = await ask("something refused", transport);
    assert.deepEqual(ending, { kind: "failed", error: "refused" });
    assert.deepEqual(firstRule(workspace), { when: [], do: [emitTile] });

    await ask("something else", transport);
    const [, second, , last] = transport.requests;
    assert.equal(texts(last!.messages).includes("something refused"), false);
    // What came before the refused turn stands unchanged, so its reasoning is still accepted.
    const kept = second!.messages.slice(0, -1);
    assert.deepEqual(last!.messages.slice(0, -1), kept);
  });

  test("ends as tool-failed when the brain can no longer be reached, answering every call", async () => {
    let closed = false;
    const { ask, ruleId } = stand({
      wrapTools: (tools) => ({
        ...tools,
        call: (call, signal) => (closed ? Promise.reject(new Error("editor closed")) : tools.call(call, signal)),
      }),
    });
    const transport = new ScriptedTransport([
      { toolCalls: [placing("a", ruleId, "do", emitTile), placing("b", ruleId, "when", signalTile)] },
      done,
    ]);

    const { ending, events } = await ask("emit", transport, {
      onEvent: (event) => {
        if (event.kind === "landed") closed = true;
      },
    });
    assert.deepEqual(ending, { kind: "failed", error: "tool-failed" });
    assert.equal(events.filter((event) => event.kind === "landed").length, 1);

    await ask("again", transport);
    assert.deepEqual(unanswered(transport.requests[1]!), []);
  });

  test("ends as tool-failed when the brain cannot be read at all", async () => {
    const { ask } = stand({
      wrapTools: (tools) => ({ ...tools, project: () => Promise.reject(new Error("no editor")) }),
    });
    const transport = new ScriptedTransport([]);

    const { ending } = await ask("emit", transport);

    assert.deepEqual(ending, { kind: "failed", error: "tool-failed" });
    assert.equal(transport.requests.length, 0);
  });
});

describe("a conversation too long for the model", () => {
  const full: ScriptedCall = { fails: new ProviderError(ProviderErrorCode.ContextFull) };

  /**
   * A provider binds reasoning to everything that stood before it. Once older
   * turns are gone, reasoning replayed for the turns kept would be refused, so
   * they stand under ids no transport has a record for.
   */
  test("drops its older turns, once, and gives the turns it keeps new ids", async () => {
    const { ask, conversation } = stand();
    const transport = new ScriptedTransport([done, done, full, done]);
    await ask("first", transport);
    await ask("second", transport);

    const { ending } = await ask("third", transport);

    assert.equal(ending.kind, "finished");
    const [, second, , retried] = transport.requests;
    const asked = texts(retried!.messages);
    assert.equal(asked.includes("first"), false);
    assert.ok(asked.includes("second") && asked.includes("third"));
    assert.equal(turnIds(retried!).length, 1);
    assert.equal(turnIds(retried!).includes(second!.turnId), false);
    assert.equal(conversation.transcript().length, 3, "the transcript still holds every turn");
  });

  test("ends when it is still too long", async () => {
    const { ask } = stand();
    const transport = new ScriptedTransport([done, full, full]);
    await ask("first", transport);

    assert.deepEqual((await ask("second", transport)).ending, { kind: "failed", error: "context-full" });
  });

  test("ends at once when there is no older turn to drop", async () => {
    const { ask } = stand();
    const transport = new ScriptedTransport([full]);

    assert.deepEqual((await ask("first", transport)).ending, { kind: "failed", error: "context-full" });
    assert.equal(transport.requests.length, 1);
  });
});

test("a turn sent with a limit on silence of its own is held to that one, and the next to the conversation's", async () => {
  const { conversation, timer } = stand({ limits: { silenceMs: 1_000 } });
  const transport = new ScriptedTransport([{ hangs: true }, { hangs: true }]);
  /** Which of `waits`, passing one after another, the turn outlives. */
  const outlives = async (silenceMs: number | undefined, ...waits: number[]): Promise<boolean[]> => {
    let ended = false;
    const sent = conversation
      .send({ kind: "text", text: "ring" }, { transport, ...(silenceMs === undefined ? {} : { silenceMs }) })
      .then(() => {
        ended = true;
      });
    const alive: boolean[] = [];
    for (const wait of waits) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      timer.advance(wait);
      await new Promise((resolve) => setTimeout(resolve, 0));
      alive.push(!ended);
    }
    await sent;
    return alive;
  };

  assert.deepEqual(await outlives(5_000, 1_000, 4_000), [true, false]);
  assert.deepEqual(await outlives(undefined, 1_000), [false]);
});
