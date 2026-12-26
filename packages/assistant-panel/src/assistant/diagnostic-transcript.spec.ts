/**
 * What a copied conversation tells someone without the app. The transcript's
 * own words are free to change, so these look for the data a reader needs: ids,
 * codes, token counts and what was said.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import { diagnosticTranscript } from "./diagnostic-transcript";
import {
  assistantStand,
  goodKey,
  loudlyTile,
  placing,
  shelvedLibrary,
  signalTile,
  writtenProvider,
} from "./test-only-stand";

/** The transcript of a conversation holding a finished turn, a failed one and one a library began. */
async function transcript() {
  const provider = writtenProvider();
  const stand = assistantStand(provider);
  const unfinished = { op: "placeTiles", ruleId: stand.ruleId, side: "do", tileIds: [loudlyTile] };
  provider.scripts.push([
    { text: ["Let me look around."], toolCalls: [{ id: "bad", name: "propose_edit", input: unfinished }] },
    { toolCalls: [placing(stand.ruleId, signalTile), { id: "none", name: "no_such_tool", input: {} }] },
    { text: ["It waits for the signal."], usage: { inputTokens: 11, cacheReadInputTokens: 2222, outputTokens: 33 } },
    { fails: new ProviderError(ProviderErrorCode.OutOfCredit, { detail: "vendor words" }) },
    { text: ["It is in place."] },
  ]);
  await stand.ask("wait for the signal");
  await stand.ask("then\nring");
  stand.conversation().libraryAdded(shelvedLibrary.coordinate);
  await stand.rests();
  const heading = { brainName: "Signaller", brainId: stand.brainId, providers: ["written", "other", undefined] };
  const text = diagnosticTranscript(stand.conversation().transcript(), heading);
  return { stand, text, turns: text.split("\n--- turn ").slice(1) };
}

describe("a copied conversation", () => {
  test("holds what each turn was asked for, what it answered and how it ended", async () => {
    const { stand, text, turns } = await transcript();

    assert.equal(turns.length, 3);
    for (const held of ["Signaller", stand.brainId]) assert.ok(text.includes(held), held);
    assert.match(turns[0]!, /^provider: written$/m);
    assert.match(turns[1]!, /^provider: other$/m);
    for (const held of ["| wait for the signal", "| It waits for the signal.", "finished"])
      assert.ok(turns[0]!.includes(held), held);
    for (const held of ["| then\n| ring", "out-of-credit", "| vendor words"]) assert.ok(turns[1]!.includes(held), held);
    for (const held of [shelvedLibrary.coordinate, "| It is in place."]) assert.ok(turns[2]!.includes(held), held);
  });

  test("holds every tool call with its input, and why a refused one was refused", async () => {
    const { stand, turns } = await transcript();
    const lines = turns[0]!.split("\n");
    const outcomeOf = (named: string) => lines[lines.findIndex((line) => line.includes(named)) + 1]!;

    assert.match(
      outcomeOf(loudlyTile),
      /refused: [A-Z]\w+ \{.*\}/,
      "the diagnostic by its name, with what it was about"
    );
    assert.ok(outcomeOf(loudlyTile).includes(stand.ruleId));
    assert.match(outcomeOf(signalTile), /accepted/);
    assert.match(outcomeOf("no_such_tool"), /unknown_tool/);
  });

  test("holds the text beside the tool calls once, and the final message once", async () => {
    const { turns } = await transcript();

    for (const said of ["Let me look around.", "It waits for the signal."])
      assert.equal(turns[0]!.split(said).length - 1, 1, said);
  });

  test("shows the brain each turn found", async () => {
    const { stand, turns } = await transcript();
    const found = turns.map((turn) => turn.split("\n").find((line) => line.includes(`(${stand.ruleId})`))!);

    assert.doesNotMatch(found[0]!, /\[/, "the rule was empty before the first turn");
    assert.match(found[1]!, /WHEN \[[^\]]+\] DO -/);
  });

  test("counts the tokens of each model call", async () => {
    const { turns } = await transcript();

    for (const count of ["11", "2222", "33"]) assert.match(turns[0]!, new RegExp(`\\b${count}\\b`));
  });

  test("holds no key, and is the same text each time it is written", async () => {
    const { stand, text } = await transcript();
    const heading = { brainName: "Signaller", brainId: stand.brainId, providers: ["written", "other", undefined] };

    assert.equal(text.includes(goodKey), false);
    assert.equal(diagnosticTranscript(stand.conversation().transcript(), heading), text);
  });

  test("tells of a turn that still runs", async () => {
    const provider = writtenProvider();
    const stand = assistantStand(provider);
    provider.scripts.push([{ toolCalls: [placing(stand.ruleId, signalTile)] }, { hangs: true }]);
    stand.say("wait for the signal");
    await stand.until(() => provider.made[0]?.transport.requests.length === 2);

    const text = diagnosticTranscript(stand.conversation().transcript(), {
      brainName: "S",
      brainId: "b",
      providers: ["written"],
    });

    assert.ok(text.includes(signalTile));
    stand.assistant.stopAll();
    await stand.rests();
  });
});
