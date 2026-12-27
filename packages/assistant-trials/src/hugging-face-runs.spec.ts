/**
 * Invocations on Hugging Face through the key page: the router's list as a
 * written answer to the runner, and its model calls as written answers to the
 * page. No request leaves this computer.
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { describe, test } from "node:test";
import { huggingFaceAccess, withoutAccountName } from "./hugging-face-access";
import type { Outside } from "./key-page/test-only-stand";
import { stand, streamed, until } from "./key-page/test-only-stand";
import { readOptions } from "./options";
import { checkEfforts, readRouterModels, routerPricing } from "./router-models";
import type { RunRecord } from "./run";
import { runInvocation } from "./runner";
import { readSpent } from "./spending";
import { trials } from "./test-only-trials";

const token = "hf_madeupmadeupmadeupmadeupmadeup";
const model = "maker/open-1";

const company = (provider: string, input: number, output: number, more: object = {}) => ({
  provider,
  status: "live",
  supports_tools: true,
  pricing: { input, output, input_cache_read: input / 10 },
  ...more,
});

/** Three companies the router may choose, and two dearer ones it may not. */
const listed = {
  id: model,
  reasoning: { supported_efforts: ["max", "high", "low"] },
  providers: [
    company("cheap", 1, 2, { provider_name: "Cheap Inc" }),
    company("dear", 2, 10, {
      provider_name: "Dear",
      pricing: { input: 2, output: 10, input_cache_read: 0.2, input_cache_write: 4 },
    }),
    company("middle", 1.5, 6, { provider_name: "Middle" }),
    company("down", 100, 100, { status: "error" }),
    company("no tools", 100, 100, { supports_tools: false }),
  ],
};

const others = [
  {
    id: "maker/open-2",
    reasoning: { supported_efforts: ["high"] },
    providers: [company("cheap", 1, 2), company("other", 1, 2)],
  },
  { id: "maker/no-tools", providers: [company("cheap", 1, 2, { supports_tools: false })] },
  { id: "maker/no-price", providers: [company("cheap", 1, 2), company("silent", 1, 2, { pricing: { input: 1 } })] },
  { id: "maker/no-efforts", reasoning: null, providers: [company("cheap", 1, 2)] },
];

const listing: typeof fetch = async () => Response.json({ data: [listed, ...others] });

const near = (actual: number, expected: number): void => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual}`);

describe("the router's list", () => {
  test("is asked for without a credential", async () => {
    const asked: Parameters<typeof fetch>[] = [];
    await readRouterModels([model], async (...call) => {
      asked.push(call);
      return listing(...call);
    });
    assert.deepEqual(
      asked.map(([url]) => url),
      ["https://router.huggingface.co/v1/models"]
    );
    assert.equal(asked[0]![1]?.headers, undefined);
  });

  test("prices a call at the dearest company that may serve it, and guesses the middle one", async () => {
    const pricing = routerPricing((await readRouterModels([model], listing))[0]!);
    // A million written to the cache at $4, and a million out at $10.
    near(pricing.most(1_000_000, 1_000_000), 14);
    const usage = { inputTokens: 1_000_000, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 };
    near(pricing.guess(usage), 1.5);
    assert.equal(pricing.cost, undefined, "only the router knows what a call did cost");
  });

  test("refuses a model it does not have with tools, or whose price it leaves open", async () => {
    for (const id of ["maker/unknown", "Maker/Open-1", "maker/no-tools", "maker/no-price"]) {
      await assert.rejects(readRouterModels([model, id], listing), id);
    }
    await assert.rejects(readRouterModels([model], async () => new Response("", { status: 500 })));
  });

  test("prices a pinned model at its own company, among those that serve it with tools now", async () => {
    const [pinned] = await readRouterModels([`${model}:middle`], listing);
    const pricing = routerPricing(pinned!);
    near(pricing.most(1_000_000, 1_000_000), 7.5);
    near(
      pricing.guess({ inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 500_000 }),
      3
    );
    for (const suffix of ["down", "no tools", "Middle", "unknown", "", "middle:cheap", "fastest", "cheapest"]) {
      await assert.rejects(readRouterModels([`${model}:${suffix}`], listing), suffix);
    }
  });

  test("refuses an effort the model does not list under that name", async () => {
    const [open, silent] = await readRouterModels([model, "maker/no-efforts"], listing);
    checkEfforts(open!, ["low", "high", "max"]);
    assert.throws(() => checkEfforts(open!, ["high", "medium"]));
    assert.throws(() => checkEfforts(silent!, ["high"]));
  });
});

const chunk = (delta: object, finish: string | null = null, more: object = {}) => ({
  provider: "A Company",
  choices: [{ index: 0, delta, finish_reason: finish }],
  ...more,
});
const usage = { prompt_tokens: 20_000, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens: 100 };
const sent = (...events: readonly object[]): Uint8Array =>
  new TextEncoder().encode(`${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`);

/** An answer that explains, with `reported` beside its token counts. */
const explaining = (init: RequestInit, reported: object = { cost: 0.0123 }): Response =>
  streamed(
    [sent(chunk({ content: "It wanders." }), chunk({}, "stop", { usage: { ...usage, ...reported } }))],
    init,
    true
  );

/** An answer that reads the brain and has not finished. */
const reading = (init: RequestInit): Response => {
  const call = { index: 0, id: "c1", type: "function", function: { name: "read_project", arguments: "{}" } };
  const end = chunk({}, "tool_calls", { usage: { ...usage, cost: 0.01 } });
  return streamed([sent(chunk({ tool_calls: [call] }), end)], init, true);
};

const refusal = (status: number, error: object | string) => Response.json({ error }, { status });

describe("an invocation", () => {
  const argv = ["--requests", "explain", "--models", model, "--efforts", "max", "--live", "--limit", "10"];

  /** Runs `args` over a page that holds the token and reaches `outside`. */
  async function invoke(context: TestContext, outside: Outside, args = argv) {
    const around = await stand(context, outside);
    const page = await around.openPage();
    await page.holder.give(token);
    const { resultsDir } = around;
    const printed: string[] = [];
    const over = runInvocation(
      readOptions(args, trials),
      {
        resultsDir,
        print: (line) => printed.push(line),
        connect: () => huggingFaceAccess(resultsDir),
        readRouterModels: (ids) => readRouterModels(ids, listing),
        onStop: () => {},
      },
      trials.shelf
    );
    const results = () => {
      const folder = readdirSync(resultsDir, { withFileTypes: true }).find((entry) => entry.isDirectory())!.name;
      return new Map(
        readdirSync(join(resultsDir, folder)).map((name) => [
          name,
          readFileSync(join(resultsDir, folder, name), "utf8"),
        ])
      );
    };
    const records = () =>
      [...results()].flatMap(([name, text]) =>
        name.endsWith(".json") && name !== "summary.json" ? [JSON.parse(text) as RunRecord] : []
      );
    const spent = () => readSpent(join(resultsDir, "spending-hugging-face.jsonl"));
    return { ...around, page, printed, over, results, records, spent };
  }

  test("counts what the router reports, in its own file, and records who served each call", async (context) => {
    const { over, printed, records, results, resultsDir, spent, toOutside, toServer } = await invoke(
      context,
      (_url, init) => explaining(init)
    );
    await over;

    assert.deepEqual(
      toOutside.map(({ url }) => url),
      ["https://router.huggingface.co/v1/chat/completions"]
    );
    const body = JSON.parse(String(toOutside[0]!.init.body));
    assert.deepEqual([body.model, body.reasoning_effort], [model, "max"]);
    near(spent(), 0.0123);
    for (const other of ["spending.jsonl", "spending-openai.jsonl"]) assert.ok(!existsSync(join(resultsDir, other)));

    const [{ cost, estimatedCost, turns }] = records() as [RunRecord];
    const [call] = turns[0]!.calls;
    assert.deepEqual([cost, estimatedCost], [0.0123, 0]);
    assert.deepEqual([call!.company, call!.cost, call!.stopReason], ["A Company", 0.0123, "end_turn"]);
    const page = [...results()].find(([name]) => name.endsWith("--1.md"))![1];
    assert.ok(page.includes("| A Company | $0.012300 |"));
    const [facts, ...more] = JSON.parse(results().get("summary.json")!).companies;
    assert.deepEqual([facts.model, facts.company, facts.calls, facts.allowed], [model, "A Company", 1, undefined]);
    assert.equal(more.length, 0);
    assert.ok(results().get("summary.md")!.includes("A Company"));
    assert.ok(![...toServer, ...printed, ...results().values()].join("\n").includes("madeup"));
  });

  /** The dearest company's 16,000 tokens out alone, at $10 a million. */
  const ceiling = 0.16;
  const uncounted: readonly (readonly [string, Outside])[] = [
    ["reports no cost", (_url, init) => explaining(init, {})],
    ["reports a cost that is no number", (_url, init) => explaining(init, { cost: "0.01" })],
    ["breaks off", (_url, init) => streamed([sent(chunk({ content: "So" }))], init, true)],
    [
      "could not be carried to the router",
      () => {
        throw new TypeError("net::ERR_WRITTEN");
      },
    ],
  ];
  for (const [name, outside] of uncounted) {
    test(`counts a call that ${name} at all it set aside, by the dearest company`, async (context) => {
      const { over, records, spent } = await invoke(context, outside);
      await over;
      assert.ok(spent() > ceiling, `${spent()}`);
      assert.equal(records()[0]!.estimatedCost, spent());
    });
  }

  test("counts a call in full when the page is lost during it", async (context) => {
    const { over, page, spent, toOutside } = await invoke(context, (_url, init) =>
      streamed([sent(chunk({ content: "So" }))], init, false)
    );
    await until(() => toOutside.length === 1);
    page.close();
    await over;
    assert.ok(spent() > ceiling, `${spent()}`);
  });

  test("counts nothing for a token the router refuses, and records neither it nor whose it is", async (context) => {
    const words = `This token ${token} does not have permission to call Inference Providers on behalf of user some-body`;
    const { over, printed, records, results, spent, toOutside } = await invoke(context, () => refusal(403, words), [
      "--models",
      model,
      "--efforts",
      "high",
      "--live",
      "--limit",
      "10",
    ]);
    await over;

    assert.equal(spent(), 0);
    assert.equal(toOutside.length, 1, "the first run goes alone, and the others are not started");
    assert.match(records()[0]!.turns[0]!.detail!, /permission/);
    assert.doesNotMatch([...results().values(), ...printed].join("\n"), /madeup|some-body/);
  });

  test("stops at a rate limit in the middle of a run, and names the runs that are left", async (context) => {
    let calls = 0;
    const { over, printed, records } = await invoke(
      context,
      (_url, init) => {
        calls++;
        if (calls === 1) return explaining(init);
        if (calls === 2) return reading(init);
        return refusal(429, { code: 429, message: "slow down", metadata: { error_type: "rate_limit_exceeded" } });
      },
      [
        ...["--requests", "explain,add,adjust", "--models", `${model},maker/open-2`],
        ...["--efforts", "high", "--parallel", "1", "--live", "--limit", "10"],
      ]
    );
    await over;

    const made = records().filter(({ turns }) => turns[turns.length - 1]!.ending.kind === "finished");
    assert.equal(made.length, 1);
    assert.equal(records().length, 2);
    const line = printed.find((text) => text.trim().startsWith("--models"))!;
    const left = readOptions(line.trim().split(" "), trials);
    assert.deepEqual(left.models, [model]);
    assert.deepEqual(new Set(left.plans.map(({ effort }) => effort)), new Set(["high"]));
    const names = new Set([...left.requests, made[0]!.plan.request].map(({ name }) => name));
    assert.equal(left.requests.length, 2);
    assert.deepEqual(names, new Set(["explain", "add", "adjust"]));
  });

  describe("on a pinned model", () => {
    const pinned = `${model}:cheap`;
    const from = (provider: string, init: RequestInit): Response => {
      const end = chunk({}, "stop", { provider, usage: { ...usage, cost: 0.01 } });
      return streamed([sent(chunk({ content: "It wanders." }, null, { provider }), end)], init, true);
    };

    test("sends the router the pinned id, and keeps its runs apart from the model's others", async (context) => {
      const { over, records, results, toOutside } = await invoke(context, (_url, init) => from("Cheap Inc", init), [
        ...argv,
        ...["--models", `${model},${pinned}`],
      ]);
      await over;
      assert.deepEqual(
        toOutside.map(({ init }) => JSON.parse(String(init.body)).model),
        [model, pinned]
      );
      assert.deepEqual(new Set(records().map(({ plan }) => plan.model)), new Set([model, pinned]));
      const { companies, groups } = JSON.parse(results().get("summary.json")!);
      assert.equal(groups.length, 2);
      assert.deepEqual(
        companies.map((facts: Readonly<Record<string, unknown>>) => [facts.model, facts.company, facts.allowed]),
        // An answer names a company as it is shown, not as the list and the id have it.
        [
          [model, "Cheap Inc", undefined],
          [pinned, "Cheap Inc", true],
        ]
      );
    });

    test("names another company that served a call, also when the call broke off", async (context) => {
      const answers = [
        (init: RequestInit) => from("Middle", init),
        (init: RequestInit) => streamed([sent(chunk({ content: "So" }, null, { provider: "Dear" }))], init, true),
      ];
      const { over, printed, results } = await invoke(context, (_url, init) => answers.shift()!(init), [
        ...argv,
        ...["--models", pinned, "--repeats", "2"],
      ]);
      await over;
      const { companies } = JSON.parse(results().get("summary.json")!);
      assert.deepEqual(
        companies.map((facts: Readonly<Record<string, unknown>>) => [facts.company, facts.allowed]),
        [
          ["Middle", false],
          ["Dear", false],
        ]
      );
      for (const text of [results().get("summary.md")!, printed.join("\n")]) {
        assert.ok(text.includes("Middle") && text.includes("Dear"));
      }
    });
  });

  test("counts for each company what tells that it serves a model badly", async (context) => {
    const calls = (...names: readonly string[]) =>
      names.map((name, index) => ({ index, id: `c${index}`, type: "function", function: { name, arguments: "{}" } }));
    const calling = (provider: string, finish: string, ...names: readonly string[]) =>
      sent(
        chunk({ tool_calls: calls(...names) }, null, { provider }),
        chunk({}, finish, { provider, usage: { ...usage, cost: 0.01 } })
      );
    const nothing = sent(chunk({}, "length", { provider: "Dear", usage: { ...usage, cost: 0.01 } }));
    const answers = [
      nothing,
      calling("Dear", "tool_calls", "propose_edit", "propose_edit", "read_project"),
      calling("Cheap Inc", "tool_calls", "read_project"),
    ];
    const { over, results } = await invoke(context, (_url, init) => {
      const answer = answers.shift();
      return answer ? streamed([answer], init, true) : explaining(init);
    });
    await over;

    const { companies } = JSON.parse(results().get("summary.json")!);
    assert.deepEqual(
      companies.map((facts: Readonly<Record<string, unknown>>) => [
        ...[facts.company, facts.calls, facts.refusedProposals, facts.mostToolCalls, facts.cutByLength],
      ]),
      [
        ["Dear", 2, 2, 3, 1],
        ["Cheap Inc", 1, 0, 1, 0],
        ["A Company", 1, 0, 0, 0],
      ]
    );
  });

  test("starts nothing at an effort the model does not list", async (context) => {
    const around = await invoke(context, () => assert.fail("the router was called"), [...argv, "--efforts", "medium"]);
    await assert.rejects(around.over);
    assert.deepEqual(readdirSync(around.resultsDir), ["key-page.json"]);
  });
});

test("the name of an account goes from the words that announce it", () => {
  for (const text of [
    "on behalf of user some-body.",
    "on behalf of some-body",
    'the user "some-body" may not',
    "username: some-body",
    '"user_id":"some-body"',
    "organization some-body has no credit",
  ]) {
    assert.doesNotMatch(withoutAccountName(text), /some-body/, text);
  }
  // Words the provider tells failures by.
  const kept = "This model's maximum context length is 1048576 tokens.";
  assert.equal(withoutAccountName(kept), kept);
});
