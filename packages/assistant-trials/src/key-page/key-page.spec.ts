/** The key page and its server, and invocations on Anthropic and OpenAI through them. */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { describe, test } from "node:test";
import { Anthropic, anthropicProvider } from "@wendoo/assistant-providers/anthropic";
import { openaiProvider } from "@wendoo/assistant-providers/openai";
import { MeteredTransport } from "../metered-transport";
import { anthropicAccess, openaiAccess } from "../model-access";
import { readOptions } from "../options";
import { writtenPricing } from "../prices";
import type { RunRecord } from "../run";
import { runInvocation } from "../runner";
import { readSpent, Spending } from "../spending";
import { resultsFolder } from "../test-only-results-folder";
import { trials } from "../test-only-trials";
import { readAddress, writeAddress } from "./address-file";
import type { CredentialKind } from "./credentials";
import { credentials, kindOf } from "./credentials";
import type { KeyHolder } from "./key-holder";
import { tokenHeader } from "./protocol";
import { keyPageFetch } from "./runner-side";
import { startKeyPage } from "./server";
import { never, stand, streamed, until } from "./test-only-stand";

const key = "sk-proj-madeupmadeupmadeupmadeup";
const token = "hf_madeupmadeupmadeupmadeupmadeup";
const responses = "https://api.openai.com/v1/responses";
const completions = "https://router.huggingface.co/v1/chat/completions";
const anthropicKey = "sk-ant-api03-madeupmadeupmadeupmadeup";
const messages = "https://api.anthropic.com/v1/messages";

describe("a call through the page", () => {
  test("reaches OpenAI with the page's key and the runner's body, and none of the runner's headers", async (context) => {
    const { openPage, resultsDir, toOutside } = await stand(context, () => Response.json({ ok: true }));
    const { holder } = await openPage();
    await holder.give(` ${key}\n`);
    const send = await keyPageFetch(resultsDir, "openai");

    const answer = await send(responses, {
      method: "POST",
      body: '{"a":1}',
      headers: { authorization: "Bearer placeholder", "x-runner": "1" },
    });

    assert.deepEqual(await answer.json(), { ok: true });
    assert.equal(toOutside.length, 1);
    assert.equal(toOutside[0]!.url, responses);
    assert.equal(toOutside[0]!.init.body, '{"a":1}');
    assert.deepEqual(toOutside[0]!.init.headers, {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    });
    // A redirect would carry the key elsewhere.
    assert.equal(toOutside[0]!.init.redirect, "error");
  });

  test("reaches Anthropic with the headers its own client sends from a page", async (context) => {
    let fromClient = new Headers();
    const client = new Anthropic({
      apiKey: anthropicKey,
      dangerouslyAllowBrowser: true,
      fetch: async (_input, init) => {
        fromClient = new Headers(init?.headers);
        return Response.json({});
      },
    });
    await client.messages.create({ model: "claude-sonnet-5-6", max_tokens: 1, messages: [] });
    const { openPage, resultsDir, toOutside } = await stand(context, () => Response.json({}));
    await (await openPage()).holder.give(anthropicKey);
    await (await keyPageFetch(resultsDir, "anthropic"))(messages, { method: "POST", body: "{}" });

    const sent = Object.entries(toOutside[0]!.init.headers as Record<string, string>);
    assert.deepEqual(sent.map(([name]) => name).sort(), [
      "anthropic-dangerous-direct-browser-access",
      "anthropic-version",
      "authorization",
      "content-type",
    ]);
    for (const [name, value] of sent) assert.equal(value, fromClient.get(name), name);
  });

  test("is answered with every byte OpenAI sent, in order, as it comes", async (context) => {
    // Cut in the middle of a character and of a line.
    const bytes = new TextEncoder().encode(`data: {"text":"${"caf\u00e9 \u2192 ".repeat(200)}"}\n\n`);
    const pieces = Array.from({ length: Math.ceil(bytes.length / 7) }, (_, at) => bytes.slice(at * 7, at * 7 + 7));
    const { openPage, resultsDir } = await stand(context, (_url, init) => streamed(pieces, init, false));
    const { holder, state } = await openPage();
    await holder.give(key);

    const answer = await (await keyPageFetch(resultsDir, "openai"))(responses, { method: "POST", body: "{}" });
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
      const { openPage, resultsDir, toOutside } = await stand(context, openai);
      const { holder, state } = await openPage();
      await holder.give(key);
      const stop = new AbortController();
      const answered = (await keyPageFetch(resultsDir, "openai"))(responses, {
        method: "POST",
        body: "{}",
        signal: stop.signal,
      })
        .then((answer) => answer.text())
        .catch(() => "broken off");
      await until(() => toOutside.length === 1);
      stop.abort();

      assert.equal(await answered, "broken off");
      await until(() => state().underWay === 0);
      assert.ok(toOutside[0]!.init.signal!.aborted);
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
      const { openPage, resultsDir, toOutside } = await stand(context, (url, init) =>
        url === responses ? streamed([piece], init, false) : never(init)
      );
      const page = await openPage();
      await page.holder.give(key);
      const send = await keyPageFetch(resultsDir, "openai");
      const begun = await send(responses, { method: "POST", body: "{}" });
      const waiting = assert.rejects(send("https://api.openai.com/v1/models/gpt-6-luna"));
      await until(() => toOutside.length === 2);
      void end(page);

      await assert.rejects(begun.text());
      await waiting;
      await until(() => !page.state().holds && page.state().underWay === 0);
      assert.ok(toOutside.every(({ init }) => init.signal!.aborted));
      // One that comes after is refused without being made, which costs nothing.
      const refused = await send(responses, { method: "POST", body: "{}" });
      assert.equal(refused.status, 401);
      assert.equal(toOutside.length, 2);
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
    await asPage("key", '{"holds":"openai"}');
    const send = await keyPageFetch(resultsDir, "openai");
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

describe("a credential", () => {
  // Each is refused at every address of the others, and at anything near its own.
  const cases: readonly (readonly [string, string, CredentialKind | undefined])[] = [
    ["POST", responses, "openai"],
    ["GET", "https://api.openai.com/v1/models/gpt-6.2-sol", "openai"],
    ["POST", completions, "huggingface"],
    ["POST", messages, "anthropic"],
    ["GET", "https://api.anthropic.com/v1/models/claude-sonnet-5-6", "anthropic"],
    ["GET", messages, undefined],
    ["POST", `${messages}/`, undefined],
    ["POST", `${messages}?beta=true`, undefined],
    ["POST", `${messages}/batches`, undefined],
    ["GET", "https://api.anthropic.com/v1/models", undefined],
    ["GET", "https://api.anthropic.com/v1/models/../files", undefined],
    ["GET", "https://api.anthropic.com/v1/models/a?x=1", undefined],
    ["DELETE", "https://api.anthropic.com/v1/models/claude-sonnet-5-6", undefined],
    ["POST", "http://api.anthropic.com/v1/messages", undefined],
    ["POST", "https://api.anthropic.com.example.org/v1/messages", undefined],
    ["GET", responses, undefined],
    ["POST", `${responses}/`, undefined],
    ["POST", `${responses}?x=1`, undefined],
    ["GET", `${responses}/resp_1`, undefined],
    ["GET", "https://api.openai.com/v1/models", undefined],
    ["GET", "https://api.openai.com/v1/models/", undefined],
    ["GET", "https://api.openai.com/v1/models/../files", undefined],
    ["GET", "https://api.openai.com/v1/models/a/b", undefined],
    ["GET", "https://api.openai.com/v1/models/a?x=1", undefined],
    ["DELETE", "https://api.openai.com/v1/models/gpt-6.2-sol", undefined],
    ["POST", "https://api.openai.com/v1/chat/completions", undefined],
    ["POST", "http://api.openai.com/v1/responses", undefined],
    ["POST", "https://api.openai.com.example.org/v1/responses", undefined],
    ["POST", "https://example.org/v1/responses", undefined],
    ["GET", completions, undefined],
    ["POST", `${completions}/`, undefined],
    ["POST", `${completions}?x=1`, undefined],
    ["GET", "https://router.huggingface.co/v1/models", undefined],
    ["POST", "https://router.huggingface.co/v1/responses", undefined],
    ["POST", "https://huggingface.co/v1/chat/completions", undefined],
    ["POST", "http://router.huggingface.co/v1/chat/completions", undefined],
    ["POST", "https://router.huggingface.co.example.org/v1/chat/completions", undefined],
  ];
  test("may go to the addresses of its own vendor's work and nowhere else", () => {
    for (const [method, url, allowed] of cases) {
      for (const kind of ["anthropic", "openai", "huggingface"] as const) {
        assert.equal(credentials[kind].allows(method, url), kind === allowed, `${kind}: ${method} ${url}`);
      }
    }
  });

  for (const [kind, held, otherKind, other, url] of [
    ["anthropic", anthropicKey, "openai", key, responses],
    ["openai", key, "huggingface", token, completions],
    ["huggingface", token, "anthropic", anthropicKey, messages],
  ] as const) {
    test(`of ${kind} stays in the page when its server asks for a call to ${url}`, async (context) => {
      const { openPage, resultsDir, toOutside } = await stand(context);
      const { holder, state } = await openPage();
      await holder.give(held);
      const refused = await (await keyPageFetch(resultsDir, kind))(url, { method: "POST", body: "{}" });
      // A status no vendor turns a call away with, so that the meter does not take it for a free one.
      assert.equal(refused.status, 500);
      assert.equal(toOutside.length, 0);
      assert.equal(state().made, 0);
      assert.notEqual(state().lastFailure, undefined);
    });

    test(`of ${kind} serves no run that needs one of ${otherKind}, from the start or once it was put in its place`, async (context) => {
      const { openPage, resultsDir, toOutside } = await stand(context);
      const { holder, state } = await openPage();
      await holder.give(other);
      const send = await keyPageFetch(resultsDir, otherKind);
      await holder.give(held);
      assert.equal(state().holds, kind);

      await assert.rejects(keyPageFetch(resultsDir, otherKind));
      assert.equal((await send(url, { method: "POST", body: "{}" })).status, 401);
      assert.equal(toOutside.length, 0);
    });
  }

  test("is told by its form, an Anthropic and an OpenAI key as the app tells them", () => {
    const { access } = openaiProvider();
    const { access: anthropicsAccess } = anthropicProvider();
    assert.ok(access.kind === "key" && anthropicsAccess.kind === "key");
    for (const text of [
      key,
      ` ${key}\n`,
      "sk-abcdefghijklmnopqrstuvwxyz",
      "",
      "sk-short",
      "sk-admin-abcdefghijklmnopqrstuvwxyz",
      anthropicKey,
      ` ${anthropicKey}\n`,
      "sk-ant-short",
      "sk-ant-admin01-abcdefghijklmnopqrstuvwxyz",
      "sk-ant-oat01-abcdefghijklmnopqrstuvwxyz",
      `${anthropicKey} ${anthropicKey}`,
      `KEY=${key}`,
      `${key} ${key}`,
    ]) {
      assert.equal(kindOf(text) === "openai", access.looksValid(text), text);
      assert.equal(kindOf(text) === "anthropic", anthropicsAccess.looksValid(text), text);
    }
    assert.equal(kindOf(` ${token}\n`), "huggingface");
    for (const text of ["hf_", "hf_short", `${token} ${key}`, `TOKEN=${token}`]) assert.equal(kindOf(text), undefined);
  });

  test("that an answer quotes does not reach the server, in a refusal or cut in two in a stream", async (context) => {
    for (const [kind, held, url] of [
      ["anthropic", anthropicKey, messages],
      ["openai", key, responses],
      ["huggingface", token, completions],
    ] as const) {
      const quoting = `data: {"error":"no use for ${held}"}\n\ndata: ${held}`;
      const pieces = [quoting.slice(0, 40), quoting.slice(40)].map((piece) => new TextEncoder().encode(piece));
      const answers = [
        (init: RequestInit) => streamed(pieces, init, true),
        () => Response.json({ error: `no use for ${held}` }, { status: 401 }),
      ];
      const { openPage, resultsDir, toServer } = await stand(context, (_url, init) => answers.shift()!(init));
      const { holder, state } = await openPage();
      await holder.give(held);
      const send = await keyPageFetch(resultsDir, kind);
      for (let at = 0; at < 2; at++) {
        assert.match(await (await send(url, { method: "POST", body: "{}" })).text(), /no use for/);
      }
      assert.doesNotMatch(toServer.join("\n") + state().lastFailure, /madeup/);
    }
  });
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

  test("lets no other site read it or frame it, and lets the page reach the three vendors alone", async (context) => {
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
    assert.deepEqual(policy.get("connect-src"), [
      "'self'",
      messages,
      "https://api.anthropic.com/v1/models/",
      "https://api.openai.com",
      completions,
    ]);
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
    assert.deepEqual(wanted, ["/page", "/credentials", "/key-holder", "/protocol"]);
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
    const { openPage, resultsDir, toOutside } = await stand(context, () => Response.json({}));
    const first = await openPage();
    await first.holder.give(key);
    const second = await openPage();
    await first.served;
    assert.deepEqual([first.state().connection, first.state().holds], ["gone", undefined]);
    assert.equal(await first.holder.give(key), false);

    await second.holder.give(key);
    await (await keyPageFetch(resultsDir, "openai"))(responses, { method: "POST", body: "{}" });
    assert.equal(toOutside.length, 1);
    assert.equal(second.state().made, 1);
  });

  test("is gone for the page once it stops, and the key with it", async (context) => {
    const { openPage, server } = await stand(context);
    const { holder, served, state } = await openPage();
    await holder.give(key);
    await server.stop();
    await served;
    assert.deepEqual([state().connection, state().holds], ["gone", undefined]);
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
  const live = ["--requests", "explain", "--models", "gpt-6.2-sol", "--live", "--limit", "20"];

  async function invoke(resultsDir: string, argv = live): Promise<string[]> {
    const printed: string[] = [];
    await runInvocation(
      readOptions(argv, trials),
      {
        resultsDir,
        print: (line) => printed.push(line),
        connect: () => openaiAccess(resultsDir),
        readRouterModels: async () => assert.fail("the router's list was read"),
        onStop: () => {},
      },
      trials.shelf
    );
    return printed;
  }

  test("runs through the page, counts in OpenAI's file alone, and leaves the key in the page", async (context) => {
    const { openPage, resultsDir, toOutside, toServer } = await stand(context, (url) =>
      url === responses ? explaining() : Response.json({ id: "gpt-6.2-sol" })
    );
    const { holder } = await openPage();
    await holder.give(key);
    const printed = await invoke(resultsDir);

    assert.deepEqual(
      toOutside.map(({ url }) => url),
      ["https://api.openai.com/v1/models/gpt-6.2-sol", responses]
    );
    const body = JSON.parse(String(toOutside[1]!.init.body));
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
    const { openPage, resultsDir, toOutside } = await stand(context, (url, init) =>
      url === responses ? streamed([begun], init, false) : Response.json({})
    );
    const page = await openPage();
    await page.holder.give(key);
    const over = invoke(resultsDir);
    await until(() => toOutside.length === 2);
    page.close();
    await over;

    const { max_output_tokens: ceiling } = JSON.parse(String(toOutside[1]!.init.body));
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
        pricing: writtenPricing("gpt-6.2-sol"),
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
    const file = "explain--gpt-6.2-sol--medium--1.json";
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
    const { openPage, resultsDir, toOutside } = await stand(context, () =>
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
    assert.equal(toOutside.length, 0);
    await holder.give(key);
    await refused(resultsDir);

    assert.equal(new Set(words).size, 4, "a server that is not there reads the same whether or not it left a file");
    assert.ok(toOutside.every(({ init }) => init.method === "GET"));
    for (const dir of [alone, resultsDir]) assert.deepEqual(readdirSync(dir), ["key-page.json"]);
  });
});

describe("an invocation on Claude", () => {
  const failure = (type: string, message: string) => ({ type: "error", error: { type, message } });
  /** An answer of the Messages API: one text, 20,000 tokens written to the cache, and 100 out. */
  const answering = (): Response => {
    const usage = {
      input_tokens: 0,
      cache_creation_input_tokens: 20_000,
      cache_read_input_tokens: 0,
      output_tokens: 1,
    };
    const events = [
      { type: "message_start", message: { usage } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "It wanders." } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 100 } },
      { type: "message_stop" },
    ];
    return new Response(events.map(event).join(""), { headers: { "content-type": "text/event-stream" } });
  };

  /** Run one request whose call to the model is answered by `answer`. */
  async function invoke(context: TestContext, answer: () => Response) {
    const stood = await stand(context, (url) => (url === messages ? answer() : Response.json({ id: "a model" })));
    const page = await stood.openPage();
    await page.holder.give(anthropicKey);
    const { resultsDir } = stood;
    const printed: string[] = [];
    await runInvocation(
      readOptions(["--requests", "explain", "--live", "--limit", "20"], trials),
      {
        resultsDir,
        print: (line) => printed.push(line),
        connect: () => anthropicAccess(resultsDir),
        readRouterModels: async () => assert.fail("the router's list was read"),
        onStop: () => {},
      },
      trials.shelf
    );
    const written = readdirSync(resultsDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));
    const spent = readSpent(join(resultsDir, "spending.jsonl"));
    const said = [...stood.toServer, ...printed, ...written, page.state().lastFailure].join("\n");
    return { ...stood, spent, said };
  }

  test("runs through the page, is counted at what its tokens cost, and leaves the key in the page", async (context) => {
    const { said, spent, toOutside } = await invoke(context, answering);

    assert.deepEqual(
      toOutside.map(({ url }) => url),
      ["https://api.anthropic.com/v1/models/claude-sonnet-5-6", messages]
    );
    // 20,000 at $2.50 and 100 at $10, each a million.
    assert.ok(Math.abs(spent - 0.051) < 1e-9, `${spent}`);
    assert.ok(!said.includes("madeup"));
  });

  test("counts nothing for a call Anthropic turned away", async (context) => {
    const { said, spent } = await invoke(context, () =>
      Response.json(failure("invalid_request_error", `Your credit balance is too low for ${anthropicKey}`), {
        status: 400,
      })
    );
    assert.equal(spent, 0);
    assert.ok(!said.includes("madeup"));
  });

  test("counts in full for a call the page could not carry to Anthropic", async (context) => {
    const { said, spent } = await invoke(context, () => {
      throw new TypeError(`net::ERR_WRITTEN ${anthropicKey}`);
    });
    assert.ok(spent > 0.16);
    assert.ok(!said.includes("madeup"));
  });

  test("starts nothing without an Anthropic key in the page", async (context) => {
    const { openPage, resultsDir } = await stand(context);
    const { holder } = await openPage();
    await assert.rejects(anthropicAccess(resultsDir));
    await holder.give(key);
    await assert.rejects(anthropicAccess(resultsDir));
  });
});
