/**
 * The key page over its real server and its real script, with written answers in
 * OpenAI's place. The script's `fetch` keeps what goes to the server and hands
 * what goes to OpenAI to the test, so nothing leaves this computer.
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { describe, test } from "node:test";
import { openaiProvider } from "@wendoo/assistant-providers/openai";
import { MeteredTransport } from "../metered-transport";
import { openaiAccess } from "../model-access";
import { readOptions } from "../options";
import type { RunRecord } from "../run";
import { runInvocation } from "../runner";
import { readSpent, Spending } from "../spending";
import { resultsFolder } from "../test-only-results-folder";
import { readAddress, writeAddress } from "./address-file";
import type { HolderState } from "./key-holder";
import { isAllowed, KeyHolder, looksLikeKey } from "./key-holder";
import { tokenHeader } from "./protocol";
import { keyPageFetch } from "./runner-side";
import { startKeyPage } from "./server";

const key = "sk-proj-madeupmadeupmadeupmadeup";
const responses = "https://api.openai.com/v1/responses";

/** Answers a call the page makes to OpenAI. */
type OpenAIStand = (url: string, init: RequestInit) => Response | Promise<Response>;

const until = async (isSo: () => boolean): Promise<void> => {
  while (!isSo()) await new Promise((resolve) => setTimeout(resolve, 1));
};

/** A server, and one page open on it over `openai`. */
async function stand(context: TestContext, openai: OpenAIStand = () => assert.fail("OpenAI was called")) {
  const resultsDir = resultsFolder(context);
  const server = await startKeyPage(resultsDir);
  context.after(() => server.stop());
  const { hash, origin } = new URL(server.pageAddress);

  /** Everything the page sent to the server: addresses, headers and bodies. */
  const toServer: string[] = [];
  const toOpenAI: { readonly url: string; readonly init: RequestInit }[] = [];
  const openPage = async () => {
    const leaving = new AbortController();
    let state: HolderState | undefined;
    const holder = new KeyHolder({
      server: origin,
      token: hash.slice(1),
      onChange: (next) => {
        state = next;
      },
      fetch: async (input, init = {}) => {
        const url = String(input);
        if (url.startsWith("https:")) {
          toOpenAI.push({ url, init });
          return openai(url, init);
        }
        const body = init.body instanceof Uint8Array ? Buffer.from(init.body).toString() : String(init.body);
        toServer.push([url, JSON.stringify(init.headers), body].join("\n"));
        return fetch(url, { ...init, signal: leaving.signal });
      },
    });
    const served = holder.serve();
    await until(() => state?.connection === "open");
    return { holder, served, state: () => state!, close: () => leaving.abort() };
  };
  return { origin, pageToken: hash.slice(1), resultsDir, server, toOpenAI, toServer, openPage };
}

const never = (init: RequestInit): Promise<never> =>
  new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))));

/** An answer that streams `pieces`, and then stays open until its call is aborted unless `ends`. */
function streamed(pieces: readonly Uint8Array[], init: RequestInit, ends: boolean): Response {
  return new Response(
    new ReadableStream({
      start: (controller) => {
        for (const piece of pieces) controller.enqueue(piece);
        if (ends) controller.close();
        else init.signal!.addEventListener("abort", () => controller.error(new Error("aborted")));
      },
    }),
    { headers: { "content-type": "text/event-stream" } }
  );
}

describe("a call through the page", () => {
  test("reaches OpenAI with the page's key and the runner's body, and none of the runner's headers", async (context) => {
    const { openPage, resultsDir, toOpenAI } = await stand(context, () => Response.json({ ok: true }));
    const { holder } = await openPage();
    await holder.give(` ${key}\n`);
    const send = await keyPageFetch(resultsDir);

    const answer = await send(responses, {
      method: "POST",
      body: '{"a":1}',
      headers: { authorization: "Bearer placeholder", "x-runner": "1" },
    });

    assert.deepEqual(await answer.json(), { ok: true });
    assert.equal(toOpenAI.length, 1);
    assert.equal(toOpenAI[0]!.url, responses);
    assert.equal(toOpenAI[0]!.init.body, '{"a":1}');
    assert.deepEqual(toOpenAI[0]!.init.headers, {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    });
    // A redirect would carry the key elsewhere.
    assert.equal(toOpenAI[0]!.init.redirect, "error");
  });

  test("is answered with every byte OpenAI sent, in order, as it comes", async (context) => {
    // Cut in the middle of a character and of a line.
    const bytes = new TextEncoder().encode(`data: {"text":"${"caf\u00e9 \u2192 ".repeat(200)}"}\n\n`);
    const pieces = Array.from({ length: Math.ceil(bytes.length / 7) }, (_, at) => bytes.slice(at * 7, at * 7 + 7));
    const { openPage, resultsDir } = await stand(context, (_url, init) => streamed(pieces, init, false));
    const { holder, state } = await openPage();
    await holder.give(key);

    const answer = await (await keyPageFetch(resultsDir))(responses, { method: "POST", body: "{}" });
    const reader = answer.body!.getReader();
    const got: number[] = [];
    while (got.length < bytes.length) got.push(...(await reader.read()).value!);

    assert.deepEqual(got, [...bytes]);
    assert.equal(answer.headers.get("content-type"), "text/event-stream");
    assert.equal(state().underWay, 1, "it is handed on before it has ended");
    await reader.cancel();
  });

  test("is aborted at OpenAI when the runner aborts it, before an answer and during one", async (context) => {
    const piece = new TextEncoder().encode("data: {}\n\n");
    for (const openai of [
      (_url: string, init: RequestInit) => never(init),
      (_url: string, init: RequestInit) => streamed([piece], init, false),
    ]) {
      const { openPage, resultsDir, toOpenAI } = await stand(context, openai);
      const { holder, state } = await openPage();
      await holder.give(key);
      const stop = new AbortController();
      const answered = (await keyPageFetch(resultsDir))(responses, { method: "POST", body: "{}", signal: stop.signal })
        .then((answer) => answer.text())
        .catch(() => "broken off");
      await until(() => toOpenAI.length === 1);
      stop.abort();

      assert.equal(await answered, "broken off");
      await until(() => state().underWay === 0);
      assert.ok(toOpenAI[0]!.init.signal!.aborted);
      assert.equal(state().lastFailure, undefined, "a stop is no failure");
    }
  });

  const endings = {
    "closes or reloads": ({ close }: { close: () => void }) => close(),
    "forgets the key": ({ holder }: { holder: KeyHolder }) => holder.forget(),
  };
  for (const [name, end] of Object.entries(endings)) {
    test(`breaks off at once when the page ${name}`, async (context) => {
      const piece = new TextEncoder().encode("data: {}\n\n");
      const { openPage, resultsDir, toOpenAI } = await stand(context, (url, init) =>
        url === responses ? streamed([piece], init, false) : never(init)
      );
      const page = await openPage();
      await page.holder.give(key);
      const send = await keyPageFetch(resultsDir);
      const begun = await send(responses, { method: "POST", body: "{}" });
      const waiting = assert.rejects(send("https://api.openai.com/v1/models/gpt-6-luna"));
      await until(() => toOpenAI.length === 2);
      void end(page);

      await assert.rejects(begun.text());
      await waiting;
      await until(() => !page.state().holdsKey && page.state().underWay === 0);
      assert.ok(toOpenAI.every(({ init }) => init.signal!.aborted));
      // One that comes after is refused without being made, which costs nothing.
      const refused = await send(responses, { method: "POST", body: "{}" });
      assert.equal(refused.status, 401);
      assert.equal(toOpenAI.length, 2);
    });
  }

  test("breaks off when a piece of its answer is missing", async (context) => {
    const { origin, pageToken, resultsDir } = await stand(context);
    const asPage = (path: string, body?: string) =>
      fetch(`${origin}/page/${path}`, {
        method: path === "work" ? "GET" : "POST",
        headers: { [tokenHeader]: pageToken },
        ...(body === undefined ? {} : { body }),
      });
    const work = (await asPage("work")).body!.pipeThrough(new TextDecoderStream()).getReader();
    await asPage("key", '{"holds":true}');
    const send = await keyPageFetch(resultsDir);
    const losses = [
      async (id: string) => (await asPage(`piece?call=${id}&at=1`, "b")).status,
      async (id: string) => (await asPage(`end?call=${id}&pieces=2`)).status,
    ];
    for (const lose of losses) {
      const asked = send(responses, { method: "POST", body: "{}" });
      const { id } = JSON.parse((await work.read()).value!) as { readonly id: string };
      await asPage(`head?call=${id}`, '{"status":200,"contentType":"text/plain"}');
      assert.equal(await lose(id), 410);
      await assert.rejects((await asked).text());
    }
  });
});

test("the page calls the two addresses of the runner's work and nothing else", async (context) => {
  const cases: readonly (readonly [string, string, boolean])[] = [
    ["POST", responses, true],
    ["GET", "https://api.openai.com/v1/models/gpt-6.2-sol", true],
    ["GET", responses, false],
    ["POST", `${responses}/`, false],
    ["POST", `${responses}?x=1`, false],
    ["GET", `${responses}/resp_1`, false],
    ["GET", "https://api.openai.com/v1/models", false],
    ["GET", "https://api.openai.com/v1/models/", false],
    ["GET", "https://api.openai.com/v1/models/../files", false],
    ["GET", "https://api.openai.com/v1/models/a/b", false],
    ["GET", "https://api.openai.com/v1/models/a?x=1", false],
    ["DELETE", "https://api.openai.com/v1/models/gpt-6.2-sol", false],
    ["POST", "http://api.openai.com/v1/responses", false],
    ["POST", "https://api.openai.com.example.org/v1/responses", false],
    ["POST", "https://example.org/v1/responses", false],
  ];
  for (const [method, url, allowed] of cases) assert.equal(isAllowed(method, url), allowed, `${method} ${url}`);

  const { openPage, resultsDir, toOpenAI } = await stand(context);
  const { holder, state } = await openPage();
  await holder.give(key);
  const refused = await (await keyPageFetch(resultsDir))("https://example.org/v1/responses", { method: "POST" });
  assert.equal(refused.status, 502);
  assert.equal(toOpenAI.length, 0);
  assert.equal(state().made, 0);
  assert.notEqual(state().lastFailure, undefined);
});

test("a key is told from other things as the app tells it", () => {
  const { access } = openaiProvider();
  assert.ok(access.kind === "key");
  for (const text of [
    key,
    ` ${key}\n`,
    "sk-abcdefghijklmnopqrstuvwxyz",
    "",
    "sk-short",
    "sk-admin-abcdefghijklmnopqrstuvwxyz",
    "sk-ant-api03-abcdefghijklmnopqrstuvwxyz",
    `KEY=${key}`,
    `${key} ${key}`,
  ]) {
    assert.equal(looksLikeKey(text), access.looksValid(text), text);
  }
});

describe("the server", () => {
  /** The status of a request sent with exactly these headers, and the headers of its answer. */
  function ask(origin: string, path: string, headers: Readonly<Record<string, string>>, method = "GET") {
    return new Promise<{ status: number; headers: Readonly<Record<string, unknown>> }>((resolve, reject) => {
      httpRequest(`${origin}${path}`, { method, headers }, (response) => {
        response.destroy();
        resolve({ status: response.statusCode!, headers: response.headers });
      })
        .on("error", reject)
        .end();
    });
  }

  test("answers its own name alone, and gives the page and the runner a token each", async (context) => {
    const { origin, pageToken, resultsDir } = await stand(context);
    const { host, port } = new URL(origin);
    const runnerToken = readAddress(resultsDir)!.token;
    const statusOf = async (path: string, token: string, name = host, method = "GET") =>
      (await ask(origin, path, { host: name, [tokenHeader]: token }, method)).status;

    assert.equal(await statusOf("/", ""), 200);
    assert.equal(await statusOf("/runner/state", runnerToken), 200);
    for (const name of [`localhost:${port}`, `rebound.example.org:${port}`, "127.0.0.1"]) {
      assert.equal(await statusOf("/", "", name), 403, name);
      assert.equal(await statusOf("/runner/state", runnerToken, name), 403, name);
    }
    for (const token of ["", "guess", pageToken]) {
      assert.equal(await statusOf("/runner/state", token), 403);
      assert.equal(await statusOf("/runner/call", token, host, "POST"), 403);
    }
    for (const token of ["", "guess", runnerToken]) {
      assert.equal(await statusOf("/page/work", token), 403);
      assert.equal(await statusOf("/page/key", token, host, "POST"), 403);
    }
  });

  test("lets no other site read it or frame it, and lets the page reach OpenAI alone", async (context) => {
    const { origin } = await stand(context);
    const { headers } = await ask(origin, "/", { host: new URL(origin).host, origin: "https://example.org" });

    assert.ok(!Object.keys(headers).some((name) => name.startsWith("access-control-")));
    assert.equal(headers["referrer-policy"], "no-referrer");
    const policy = new Map(
      String(headers["content-security-policy"])
        .split("; ")
        .map((rule) => [rule.split(" ")[0], rule.split(" ").slice(1)])
    );
    assert.deepEqual(policy.get("default-src"), ["'none'"]);
    assert.deepEqual(policy.get("connect-src"), ["'self'", "https://api.openai.com"]);
    assert.deepEqual(policy.get("script-src"), ["'self'"]);
    assert.deepEqual(policy.get("frame-ancestors"), ["'none'"]);
  });

  test("sets no time after which a client's idle connection is closed under it", async (context) => {
    const { origin } = await stand(context);
    const { headers } = await ask(origin, "/", { host: new URL(origin).host, connection: "keep-alive" });
    assert.equal(headers.connection, "keep-alive");
    assert.equal(headers["keep-alive"], undefined);
  });

  test("serves every module its page imports", async (context) => {
    const { origin } = await stand(context);
    const wanted = ["/page"];
    for (const path of wanted) {
      const answer = await fetch(`${origin}${path}`);
      assert.equal(answer.status, 200, path);
      const imported = [...(await answer.text()).matchAll(/from "\.(\/[^"]+)"/g)].map(([, name]) => name!);
      wanted.push(...imported.filter((name) => !wanted.includes(name)));
    }
    assert.deepEqual(wanted, ["/page", "/key-holder", "/protocol"]);
  });

  test("leaves its address for the owner of the files alone, and takes it away when it stops", async (context) => {
    const resultsDir = resultsFolder(context);
    const server = await startKeyPage(resultsDir);
    const file = join(resultsDir, "key-page.json");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    await assert.rejects(startKeyPage(resultsDir), "a second one would take the runner from the first");
    assert.ok(existsSync(file));
    await server.stop();
    assert.ok(!existsSync(file));
  });

  test("takes the place of one that was killed", async (context) => {
    const resultsDir = resultsFolder(context);
    writeAddress(resultsDir, { address: "http://127.0.0.1:1", token: "gone" });
    const server = await startKeyPage(resultsDir);
    assert.notEqual(readAddress(resultsDir)!.token, "gone");
    await server.stop();
  });

  test("hands its work to the page opened last, and the one before forgets its key", async (context) => {
    const { openPage, resultsDir, toOpenAI } = await stand(context, () => Response.json({}));
    const first = await openPage();
    await first.holder.give(key);
    const second = await openPage();
    await first.served;
    assert.deepEqual([first.state().connection, first.state().holdsKey], ["gone", false]);
    assert.equal(await first.holder.give(key), false);

    await second.holder.give(key);
    await (await keyPageFetch(resultsDir))(responses, { method: "POST", body: "{}" });
    assert.equal(toOpenAI.length, 1);
    assert.equal(second.state().made, 1);
  });

  test("is gone for the page once it stops, and the key with it", async (context) => {
    const { openPage, server } = await stand(context);
    const { holder, served, state } = await openPage();
    await holder.give(key);
    await server.stop();
    await served;
    assert.deepEqual([state().connection, state().holdsKey], ["gone", false]);
  });
});

const event = (body: { readonly type: string }): string => `event: ${body.type}\ndata: ${JSON.stringify(body)}\n\n`;

/** An answer of the Responses API: one message, and 20,000 tokens in, all written to the cache, and 100 out. */
function explaining(): Response {
  const content = [{ type: "output_text", text: "It wanders.", annotations: [] }];
  const item = { id: "msg_1", type: "message", role: "assistant", status: "completed", phase: "final_answer", content };
  const usage = {
    input_tokens: 20_000,
    input_tokens_details: { cached_tokens: 0, cache_write_tokens: 20_000 },
    output_tokens: 100,
  };
  const events = [
    { type: "response.created", response: {} },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { status: "completed", incomplete_details: null, usage } },
  ];
  return new Response(events.map(event).join(""), { headers: { "content-type": "text/event-stream" } });
}

describe("an invocation on OpenAI", () => {
  const live = ["--requests", "explain-herbivore", "--models", "gpt-6.2-sol", "--live", "--limit", "20"];

  async function invoke(resultsDir: string, argv = live): Promise<string[]> {
    const printed: string[] = [];
    await runInvocation(readOptions(argv), {
      resultsDir,
      print: (line) => printed.push(line),
      connect: () => openaiAccess(resultsDir),
      onStop: () => {},
    });
    return printed;
  }

  test("runs through the page, counts in OpenAI's file alone, and leaves the key in the page", async (context) => {
    const { openPage, resultsDir, toOpenAI, toServer } = await stand(context, (url) =>
      url === responses ? explaining() : Response.json({ id: "gpt-6.2-sol" })
    );
    const { holder } = await openPage();
    await holder.give(key);
    const printed = await invoke(resultsDir);

    assert.deepEqual(
      toOpenAI.map(({ url }) => url),
      ["https://api.openai.com/v1/models/gpt-6.2-sol", responses]
    );
    const body = JSON.parse(String(toOpenAI[1]!.init.body));
    assert.equal(body.model, "gpt-6.2-sol");
    // 20,000 at $2.50 and 100 at $10, each a million.
    assert.ok(Math.abs(readSpent(join(resultsDir, "spending-openai.jsonl")) - 0.051) < 1e-9);
    assert.ok(!existsSync(join(resultsDir, "spending.jsonl")));

    const written = readdirSync(resultsDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));
    assert.ok(written.length >= 5);
    assert.ok(![...toServer, ...printed, ...written].join("\n").includes("madeup"));
  });

  test("counts a call in full when the page is lost before its tokens are told", async (context) => {
    const begun = new TextEncoder().encode(event({ type: "response.created" }));
    const { openPage, resultsDir, toOpenAI } = await stand(context, (url, init) =>
      url === responses ? streamed([begun], init, false) : Response.json({})
    );
    const page = await openPage();
    await page.holder.give(key);
    const over = invoke(resultsDir);
    await until(() => toOpenAI.length === 2);
    page.close();
    await over;

    const { max_output_tokens: ceiling } = JSON.parse(String(toOpenAI[1]!.init.body));
    assert.ok(readSpent(join(resultsDir, "spending-openai.jsonl")) > (ceiling * 10) / 1_000_000);
  });

  const beginnings = [
    { type: "response.created", response: {} },
    { type: "response.in_progress", response: {} },
  ];
  const failing = (code: string, usage?: object) => ({
    type: "response.failed",
    response: { status: "failed", error: { code, message: "try again" }, ...(usage ? { usage } : {}) },
  });
  const thought = { type: "response.output_item.added", output_index: 0, item: { type: "reasoning", id: "rs_1" } };
  const endings: readonly (readonly [string, readonly { readonly type: string }[], boolean])[] = [
    ["rate limited before any output", [failing("rate_limit_exceeded")], false],
    ["overloaded before any output", [failing("server_is_overloaded")], false],
    ["rate limited once the model has begun", [thought, failing("rate_limit_exceeded")], true],
    ["rate limited with tokens to its name", [failing("rate_limit_exceeded", { input_tokens: 9 })], true],
    ["failed for another reason", [failing("server_error")], true],
  ];
  for (const [name, events, isCounted] of endings) {
    test(`counts ${isCounted ? "in full" : "nothing"} for a call whose stream ends as ${name}`, async (context) => {
      const { openPage, resultsDir } = await stand(context, (url) =>
        url === responses
          ? new Response([...beginnings, ...events].map(event).join(""), {
              headers: { "content-type": "text/event-stream" },
            })
          : Response.json({})
      );
      const access = await openPage().then(async ({ holder }) => {
        await holder.give(key);
        return openaiAccess(resultsDir);
      });
      const spending = new Spending(join(resultsDir, "spending-openai.jsonl"), 20);
      const transport = new MeteredTransport({
        transport: access.transport({ model: "gpt-6.2-sol", maxOutputTokens: 16_000 }),
        model: "gpt-6.2-sol",
        maxOutputTokens: 16_000,
        spending,
        runLimit: 1,
        run: "test",
      });
      const request = { turnId: "t", system: "s", tools: [], messages: [], effort: "medium" } as const;
      await assert.rejects(async () => {
        for await (const _event of transport.streamTurn(request, new AbortController().signal));
      });
      spending.release();

      // The output ceiling alone is $0.16.
      assert.ok(isCounted ? spending.spent > 0.16 : spending.spent === 0, `${spending.spent}`);
    });
  }

  test("counts in full, and says why, for a call the page could not carry to OpenAI", async (context) => {
    const { openPage, resultsDir } = await stand(context, (url) => {
      if (url !== responses) return Response.json({});
      throw new TypeError(`net::ERR_WRITTEN ${key}`);
    });
    const { holder } = await openPage();
    await holder.give(key);
    await invoke(resultsDir);

    assert.ok(readSpent(join(resultsDir, "spending-openai.jsonl")) > 0.16);
    const folder = readdirSync(resultsDir, { withFileTypes: true }).find((entry) => entry.isDirectory())!.name;
    const file = "explain-herbivore--gpt-6.2-sol--medium--1.json";
    const record = JSON.parse(readFileSync(join(resultsDir, folder, file), "utf8")) as RunRecord;
    assert.deepEqual(record.turns[0]!.ending, { kind: "failed", error: "unreachable" });
    assert.ok(record.turns[0]!.detail!.includes("net::ERR_WRITTEN"));
    assert.ok(!record.turns[0]!.detail!.includes("madeup"));
  });

  test("counts nothing for a call OpenAI turned away, and hands on no part of a key it quotes", async (context) => {
    const { openPage, resultsDir, toServer } = await stand(context, (url) =>
      url === responses
        ? Response.json(
            { error: { message: `no credit for ${key} (sk-proj-****eup1)`, code: "credit_balance_exhausted" } },
            { status: 429 }
          )
        : Response.json({})
    );
    const { holder, state } = await openPage();
    await holder.give(key);
    await invoke(resultsDir);

    assert.equal(readSpent(join(resultsDir, "spending-openai.jsonl")), 0);
    assert.ok(!/madeup|eup1/.test(toServer.join("\n") + state().lastFailure));
  });

  test("starts nothing without a server, a page, a key, or a model the account has", async (context) => {
    const alone = resultsFolder(context);
    const { openPage, resultsDir, toOpenAI } = await stand(context, () =>
      Response.json({ error: { message: "no such model", code: "model_not_found" } }, { status: 404 })
    );
    const words: string[] = [];
    const refused = (dir: string) => assert.rejects(invoke(dir), (cause: Error) => words.push(cause.message) > 0);

    await refused(alone);
    writeAddress(alone, { address: "http://127.0.0.1:1", token: "gone" });
    await refused(alone);
    await refused(resultsDir);
    const { holder } = await openPage();
    await refused(resultsDir);
    assert.equal(toOpenAI.length, 0);
    await holder.give(key);
    await refused(resultsDir);

    assert.equal(new Set(words).size, 4, "a server that is not there reads the same whether or not it left a file");
    assert.ok(toOpenAI.every(({ init }) => init.method === "GET"));
    for (const dir of [alone, resultsDir]) assert.deepEqual(readdirSync(dir), ["key-page.json"]);
  });
});
