/**
 * Whole invocations over written model calls and brains of the fake target: from the
 * command line to the files a person reads.
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type { readProject } from "@wendoo/assistant-bridge";
import type { ModelTransport } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import { ScriptedTransport } from "@wendoo/assistant-harness/testing";
import { stand } from "./key-page/test-only-stand";
import type { Surroundings } from "./live-runs";
import type { TransportWishes } from "./model-access";
import { anthropicAccess } from "./model-access";
import { readOptions } from "./options";
import type { RunRecord } from "./run";
import { runInvocation } from "./runner";
import { readSpent } from "./spending";
import { resultsFolder } from "./test-only-results-folder";
import { tile, trials } from "./test-only-trials";
import { allRequestsOf, problemsOf } from "./trials";

const anthropicKey = "sk-ant-api03-madeupmadeupmadeupmadeup";

function surroundings(
  context: TestContext,
  connect: Surroundings["connect"]
): Surroundings & { readonly printed: string[] } {
  const printed: string[] = [];
  return {
    resultsDir: resultsFolder(context),
    print: (line) => printed.push(line),
    printed,
    connect,
    readRouterModels: async () => assert.fail("the router's list was read"),
    onStop: () => {},
  };
}

/** Access whose every conversation gets what `transport` makes for it. */
function access(transport: (wishes: TransportWishes) => ModelTransport): Surroundings["connect"] {
  return async () => ({ problem: async () => undefined, transport });
}

/** The records the invocation left, and its folder. */
function recorded({ resultsDir }: Surroundings): { readonly folder: string; readonly records: RunRecord[] } {
  const [name] = readdirSync(resultsDir).filter((entry) => !entry.startsWith("spending"));
  const folder = join(resultsDir, name!);
  const files = readdirSync(folder).filter((file) => file.endsWith(".json") && file !== "summary.json");
  return { folder, records: files.map((file) => JSON.parse(readFileSync(join(folder, file), "utf8"))) };
}

test("without --live, no client is made and nothing is written", async (context) => {
  const around = surroundings(context, async () => assert.fail("a client was made"));
  await runInvocation(readOptions(["--held-back", "--limit", "10"], trials), around, trials.shelf);

  assert.deepEqual(readdirSync(around.resultsDir), []);
});

test("where nothing is approved for a vendor, no live run on it is taken", () => {
  const unapproved = { ...trials, approved: { ...trials.approved, openai: 0 } };
  const argv = ["--models", "gpt-6.2-sol", "--limit", "0.01"];
  assert.throws(() => readOptions([...argv, "--live"], unapproved));
  assert.throws(() => readOptions(["--models", "gpt-6.2-sol", "--live"], unapproved));
  assert.ok(readOptions(["--models", "gpt-6.2-sol"], unapproved).plans.length > 0, "a dry one is");
});

test("the written requests of a spec are sound, and an unsound one is told", () => {
  const { shelf } = trials;
  for (const request of allRequestsOf(trials)) assert.deepEqual(problemsOf(request, shelf), []);
  const unsound = { name: "Not Good", kind: "add", brain: "quiet", says: [""] } as const;
  const expect = { appear: ["tile.of->nothing"], onlyRules: ["7"] };
  assert.equal(problemsOf({ ...unsound, expect }, shelf).length, 4);
});

test("--live is refused without a limit", () => {
  assert.throws(() => readOptions(["--live"], trials));
  assert.throws(() => readOptions(["--live", "--limit", "0"], trials));
});

test("one invocation runs the models of one vendor, within the total approved for it", () => {
  const limited = (models: string, limit: string) =>
    readOptions(["--models", models, "--live", "--limit", limit], trials);
  for (const [models, vendor, approved] of [
    ["claude-opus-5-6,claude-sonnet-5-6", "anthropic", 50],
    ["gpt-6.3-astra,gpt-6.2-sol,gpt-6.1-terra,gpt-6-luna", "openai", 20],
    ["zai-org/GLM-5.4,moonshotai/Kimi-K3.1-Pro", "huggingface", 10],
  ] as const) {
    const options = limited(models, String(approved));
    assert.ok("vendor" in options);
    assert.deepEqual([options.vendor, options.liveLimit], [vendor, approved]);
    assert.throws(() => limited(models, String(approved + 0.01)));
  }
  assert.throws(() => readOptions(["--models", "claude-sonnet-5-6,gpt-6-luna"], trials));
  assert.throws(() => readOptions(["--models", "gpt-6-luna,zai-org/GLM-5.4"], trials));
  assert.throws(() => readOptions(["--models", "gpt-unknown"], trials));

  // OpenAI's limit is on tokens a minute, which runs side by side pass.
  const parallel = (...argv: string[]): number => readOptions(argv, trials).parallel;
  assert.equal(parallel("--models", "claude-sonnet-5-6"), 4);
  assert.equal(parallel("--models", "gpt-6-luna"), 1);
  assert.equal(parallel("--models", "gpt-6-luna", "--parallel", "3"), 3);
});

test("what was spent on one vendor leaves the other's total alone", async (context) => {
  const oldLines = [
    '{"id":"a","at":"2026-12-26T04:53:03.653Z","run":"add--claude-opus-5-6--medium--1","reserved":0.75}',
    '{"id":"a","at":"2026-12-26T04:53:08.149Z","cost":0.25}',
    '{"id":"b","at":"2026-12-26T04:53:09.007Z","run":"add--claude-opus-5-6--medium--1","reserved":49}',
  ].join("\n");
  const answering = access(() => new ScriptedTransport([{ text: ["It emits."], usage: { outputTokens: 1_000 } }]));
  const around = surroundings(context, answering);
  const [claudes, openais] = ["spending.jsonl", "spending-openai.jsonl"].map((file) => join(around.resultsDir, file));
  writeFileSync(claudes!, `${oldLines}\n`);

  const argv = ["--requests", "explain", "--live"];
  await runInvocation(readOptions([...argv, "--models", "gpt-6.2-sol", "--limit", "20"], trials), around, trials.shelf);
  assert.equal(readSpent(openais!), 0.01);
  assert.equal(readFileSync(claudes!, "utf8"), `${oldLines}\n`);
  assert.equal(readSpent(claudes!), 49.25);

  // Five cents are left, and a first call on Opus sets more than that aside.
  const claude = surroundings(context, answering);
  writeFileSync(join(claude.resultsDir, "spending.jsonl"), `${oldLines}\n`);
  const runs = readOptions([...argv, "--models", "claude-opus-5-6", "--limit", "49.3"], trials);
  await runInvocation(runs, claude, trials.shelf);
  assert.deepEqual(
    recorded(claude).records.map(({ cutOff }) => cutOff),
    ["total-limit"]
  );
  assert.ok(readFileSync(join(claude.resultsDir, "spending.jsonl"), "utf8").startsWith(oldLines));
});

test("a request held back from tuning runs only when it is asked for", () => {
  const names = (...argv: string[]): string[] => readOptions(argv, trials).requests.map(({ name }) => name);
  assert.ok(!names().includes("adjust-held-back"));
  assert.ok(names("--held-back").includes("adjust-held-back"));
  assert.deepEqual(names("--requests", "adjust-held-back"), ["adjust-held-back"]);
});

test("the harder requests run only when their set or their name is asked for", () => {
  const names = (...argv: string[]): string[] => readOptions(argv, trials).requests.map(({ name }) => name);
  assert.ok(!names().includes("add-harder"));
  assert.ok(names("--set", "harder").includes("add-harder"));
  assert.ok(!names("--set", "harder").includes("add"));
  assert.deepEqual(names("--requests", "add-harder"), ["add-harder"]);
});

/**
 * Plays a script whose calls are made from the brain the request holds, whose
 * rule ids are new in each run.
 */
class BrainScript implements ModelTransport {
  private inner?: ScriptedTransport;

  constructor(private readonly script: (ruleIds: readonly string[]) => readonly ScriptedCall[]) {}

  streamTurn(...[request, signal]: Parameters<ModelTransport["streamTurn"]>): ReturnType<ModelTransport["streamTurn"]> {
    if (!this.inner) {
      const [brain] = request.messages[0]!.content.flatMap((block) =>
        block.type === "text" && block.text.startsWith("[brain]") ? [block.text] : []
      );
      const project = JSON.parse(brain!.slice(brain!.indexOf("\n"))) as ReturnType<typeof readProject>;
      const ruleIds = project.pages.flatMap(({ rules }) => rules.map(({ ruleId }) => ruleId));
      this.inner = new ScriptedTransport(this.script(ruleIds));
    }
    return this.inner.streamTurn(request, signal);
  }
}

const usage = { inputTokens: 100, cacheReadInputTokens: 20_000, cacheWriteInputTokens: 1_000, outputTokens: 500 };
/** 100 at $2, 20,000 at $0.10, 1,000 at $2.50 and 500 at $10, each a million. */
const callCost = 0.0097;

test("a live run is recorded: the brain before and after, the refusal, the message and the cost", async (context) => {
  const around = surroundings(
    context,
    access(
      () =>
        new BrainScript(([loud]) => [
          {
            toolCalls: [
              {
                id: "c1",
                name: "propose_edit",
                input: { op: "placeTile", ruleId: loud, side: "when", tileId: tile.emit },
              },
            ],
            usage,
          },
          {
            toolCalls: [
              {
                id: "c2",
                name: "propose_edit",
                input: { op: "deleteTile", ruleId: loud, side: "do", position: 1 },
              },
            ],
            usage,
          },
          {
            text: [
              `[It](rule:${loud}) emits more quietly, [as asked](\`rule:${loud}\`): \`rule:${loud}\`. `,
              "[Gone](rule:gone).",
            ],
            usage,
          },
        ])
    )
  );
  await runInvocation(readOptions(["--requests", "adjust", "--live", "--limit", "5"], trials), around, trials.shelf);

  const { folder, records } = recorded(around);
  const [record] = records;
  assert.equal(records.length, 1);
  assert.equal(record!.turns[0]!.ending.kind, "finished");
  assert.ok(record!.checks!.length > 0 && record!.checks!.every(({ held }) => held));
  assert.deepEqual(
    record!.turns[0]!.steps.flatMap((step) =>
      step.kind === "model" ? step.tools.map(({ refused }) => !!refused) : []
    ),
    [true, false]
  );
  assert.ok(Math.abs(record!.cost! - 3 * callCost) < 1e-9);
  assert.ok(Math.abs(readSpent(join(around.resultsDir, "spending.jsonl")) - 3 * callCost) < 1e-9);

  const page = readFileSync(join(folder, "adjust--claude-sonnet-5-6--medium--1.md"), "utf8");
  // Rule 1 as it was and as it is, in the labels the person sees.
  assert.match(page, /^ +1 {2}WHEN \[[^\]]+\] DO \[[^\]]+\] \[[^\]]+\]$/m);
  assert.match(page, /^ +1 {2}WHEN \[[^\]]+\] DO \[[^\]]+\]$/m);
  // Rule 1 once, for the three forms that point at it.
  assert.equal(page.match(/^- `rule:.*` is rule 1$/gm)?.length, 1);
  assert.match(page, /^- `rule:gone` is NOT IN THE BRAIN$/m);
  assert.ok(readFileSync(join(folder, "summary.md"), "utf8").includes("adjust--claude-sonnet-5-6--medium--1"));
});

test("at the limit, runs end as cut off, unjudged, and what was recorded stays", async (context) => {
  const around = surroundings(
    context,
    // $0.50 a call: of a $1.40 limit, the third could not set its most aside.
    access(() => new ScriptedTransport([{ text: ["It emits."], usage: { outputTokens: 25_000 } }]))
  );
  const argv = ["--requests", "explain", "--models", "claude-opus-5-6", "--repeats", "4", "--parallel", "3"];
  await runInvocation(readOptions([...argv, "--live", "--limit", "1.4"], trials), around, trials.shelf);

  const { records } = recorded(around);
  assert.deepEqual(records.map(({ cutOff }) => cutOff ?? "ran").sort(), ["ran", "ran", "total-limit", "total-limit"]);
  assert.ok(records.filter(({ cutOff }) => cutOff).every(({ checks }) => checks === undefined));
  assert.equal(readSpent(join(around.resultsDir, "spending.jsonl")), 1);
  assert.ok(!existsSync(join(around.resultsDir, "spending.jsonl.lock")));
});

test("a model that cannot be reached fails one run, and the others are not started", async (context) => {
  const around = surroundings(
    context,
    access(() => new ScriptedTransport([{ fails: new ProviderError(ProviderErrorCode.Unreachable) }]))
  );
  await runInvocation(readOptions(["--live", "--limit", "10"], trials), around, trials.shelf);

  assert.equal(recorded(around).records.length, 1);
});

test("a key that Anthropic refuses stops the runner before it starts a run", async (context) => {
  const { openPage, resultsDir, toOutside } = await stand(context, () =>
    Response.json({ type: "error", error: { type: "authentication_error", message: "expired" } }, { status: 401 })
  );
  await (await openPage()).holder.give(anthropicKey);
  const around = { ...surroundings(context, () => anthropicAccess(resultsDir)), resultsDir };
  await assert.rejects(runInvocation(readOptions(["--live", "--limit", "10"], trials), around, trials.shelf));

  assert.deepEqual(
    toOutside.map(({ url }) => url),
    ["https://api.anthropic.com/v1/models/claude-sonnet-5-6"]
  );
  assert.deepEqual(readdirSync(resultsDir), ["key-page.json"]);
});

test("what is set aside for a call covers the output ceiling Anthropic is sent", async (context) => {
  const ceilings: number[] = [];
  const { openPage, resultsDir } = await stand(context, (url, init) => {
    if (new URL(url).pathname !== "/v1/messages") return Response.json({ id: "a model" });
    ceilings.push(JSON.parse(String(init.body)).max_tokens);
    return new Response("", { headers: { "content-type": "text/event-stream" } });
  });
  await (await openPage()).holder.give(anthropicKey);
  const around = { ...surroundings(context, () => anthropicAccess(resultsDir)), resultsDir };
  await runInvocation(readOptions(["--requests", "explain", "--live", "--limit", "10"], trials), around, trials.shelf);

  // The one call broke off without a token count, so what it set aside stands.
  assert.equal(ceilings.length, 1);
  assert.ok(readSpent(join(resultsDir, "spending.jsonl")) > (ceilings[0]! * 10) / 1_000_000);
});
