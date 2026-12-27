/**
 * Invocations on a local model server: a small HTTP server written here, which
 * lists its models as LM Studio does and answers every message with one text.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { describe, test } from "node:test";
import { Anthropic } from "@wendoo/assistant-providers/anthropic";
import type { Surroundings } from "./live-runs";
import type { ServerFault } from "./local-server";
import { localAccess, ServerProblem } from "./local-server";
import { anthropicAccess } from "./model-access";
import { readOptions } from "./options";
import type { RunRecord } from "./run";
import { runInvocation } from "./runner";
import { resultsFolder } from "./test-only-results-folder";
import { trials } from "./test-only-trials";

const token = "written-server-token";

/** Two ids that would share a file name if the slash of the first became a dash. */
const models = ["maker/small", "maker-small"];

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

interface WrittenServer {
  readonly address: string;
  /** The path and headers of every request, in order. */
  readonly asked: { readonly path: string; readonly headers: IncomingMessage["headers"] }[];
  /** How often a model was called. */
  calls(): number;
}

const json = (response: ServerResponse, status: number, body: unknown): void => {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
};

const answerInText: Handler = (_request, response) => {
  const events = [
    { type: "message_start", message: { usage: { input_tokens: 900, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "It eats plants." } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } },
    { type: "message_stop" },
  ];
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
};

/** Starts a server that goes when `context`'s test ends. */
async function serve(
  context: TestContext,
  {
    needsToken = false,
    native = true,
    onMessage = answerInText,
  }: { readonly needsToken?: boolean; readonly native?: boolean; readonly onMessage?: Handler } = {}
): Promise<WrittenServer> {
  const asked: WrittenServer["asked"] = [];
  const server = createServer((request, response) => {
    request.resume();
    const path = request.url!;
    asked.push({ path, headers: request.headers });
    if (needsToken && request.headers.authorization !== `Bearer ${token}`) return json(response, 401, {});
    if (path === "/v1/models") return json(response, 200, { data: models.map((id) => ({ id })) });
    if (path === "/v1/messages") return onMessage(request, response);
    if (path !== "/api/v1/models" || !native) return json(response, 200, { error: "no such endpoint" });
    const loaded = { id: "maker/small", config: { context_length: 32_768 } };
    json(response, 200, {
      models: [
        { key: "maker/small", loaded_instances: [loaded] },
        { key: "maker-small", loaded_instances: [] },
      ],
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    calls: () => asked.filter(({ path }) => path === "/v1/messages").length,
  };
}

function surroundings(context: TestContext, more: Partial<Surroundings> = {}): Surroundings {
  return {
    resultsDir: resultsFolder(context),
    print: () => {},
    connect: async () => assert.fail("a vendor was reached for"),
    readRouterModels: async () => assert.fail("the router's list was read"),
    onStop: () => {},
    ...more,
  };
}

/** The command line of runs of one request on the server at `address`. */
function localArgv(address: string, ...more: string[]): string[] {
  return ["--server", address, "--models", models[0]!, "--requests", "explain", ...more];
}

/** The text of every file of the one invocation, by name. */
function filesOf({ resultsDir }: Surroundings): ReadonlyMap<string, string> {
  const [name] = readdirSync(resultsDir).filter((entry) => !entry.startsWith("spending"));
  const folder = join(resultsDir, name!);
  return new Map(readdirSync(folder).map((file) => [file, readFileSync(join(folder, file), "utf8")]));
}

function recordsOf(files: ReadonlyMap<string, string>): RunRecord[] {
  return [...files].flatMap(([file, text]) =>
    file.endsWith(".json") && file !== "summary.json" ? [JSON.parse(text) as RunRecord] : []
  );
}

/** Sets environment variables until `context`'s test ends. */
function setEnvironment(context: TestContext, variables: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries(variables)) {
    const before = process.env[name];
    process.env[name] = value;
    context.after(() => {
      if (before === undefined) delete process.env[name];
      else process.env[name] = before;
    });
  }
}

test("runs end with their pages, each under a name of its own, and leave the spending file and its lock alone", async (context) => {
  const server = await serve(context);
  const around = surroundings(context);
  const spending = join(around.resultsDir, "spending.jsonl");
  // Neither is readable as what it is, so a local run that opened one would fail.
  writeFileSync(spending, "not spending\n");
  writeFileSync(`${spending}.lock`, "another process\n");
  await runInvocation(
    readOptions([...localArgv(server.address), "--models", models.join(","), "--live"], trials),
    around,
    trials.shelf
  );

  const files = filesOf(around);
  const records = recordsOf(files);
  assert.equal(records.length, 2);
  assert.equal([...files.keys()].filter((file) => file.endsWith(".md")).length, 3);
  for (const { cost, turns } of records) {
    assert.equal(cost, undefined);
    assert.equal(turns[0]!.ending.kind, "finished");
    assert.equal(turns[0]!.calls[0]!.usage.outputTokens, 7);
    assert.ok(turns[0]!.calls[0]!.ms >= 0);
  }
  for (const text of files.values()) assert.ok(!text.includes("127.0.0.1") && !text.includes("$"));
  assert.equal(readFileSync(spending, "utf8"), "not spending\n");
  assert.equal(readFileSync(`${spending}.lock`, "utf8"), "another process\n");
});

test("without --live the server is not asked anything", async (context) => {
  const server = await serve(context);
  const around = surroundings(context);
  await runInvocation(readOptions(localArgv(server.address), trials), around, trials.shelf);

  assert.equal(server.asked.length, 0);
  assert.deepEqual(readdirSync(around.resultsDir), []);
});

describe("what credential goes where", () => {
  // The profile does not exist, so a client that looked for a sign-in would fail.
  const ofAnthropic = {
    ANTHROPIC_API_KEY: "anthropic-secret-key",
    ANTHROPIC_AUTH_TOKEN: "anthropic-secret-token",
    ANTHROPIC_CUSTOM_HEADERS: "x-api-key: anthropic-secret-header\nauthorization: Bearer anthropic-secret-header",
    ANTHROPIC_PROFILE: "anthropic-secret-profile",
  };
  const cases = [
    { name: "its own token", serverToken: token, authorization: `Bearer ${token}` },
    { name: "no credential when it has no token", serverToken: undefined, authorization: undefined },
  ];
  for (const { authorization, name, serverToken } of cases) {
    test(`the server is sent ${name}, and none of Anthropic's`, async (context) => {
      setEnvironment(context, ofAnthropic);
      const server = await serve(context, { needsToken: serverToken !== undefined });
      await runInvocation(
        readOptions(localArgv(server.address, "--live"), trials),
        surroundings(context, { serverToken }),
        trials.shelf
      );

      assert.equal(server.calls(), 1);
      for (const { headers } of server.asked) {
        assert.equal(headers.authorization, authorization);
        assert.equal(headers["x-api-key"], undefined);
        assert.ok(!JSON.stringify(headers).includes("anthropic-secret"));
      }
    });
  }

  test("Anthropic is not sent the server's token", async (context) => {
    const sent: string[] = [];
    const written: typeof fetch = async (_input, init) => {
      sent.push(JSON.stringify([...new Headers(init?.headers)]) + String(init?.body));
      return Response.json({ type: "error", error: { type: "api_error", message: "written" } }, { status: 500 });
    };
    setEnvironment(context, { LOCAL_MODEL_TOKEN: token });
    const client = new Anthropic({ apiKey: "written", fetch: written, maxRetries: 0 });
    const around = surroundings(context, { serverToken: token, connect: async () => anthropicAccess(client) });
    await assert.rejects(runInvocation(readOptions(["--live", "--limit", "1"], trials), around, trials.shelf));

    assert.ok(sent.length > 0 && sent.every((request) => !request.includes(token)));
  });

  test("a server that repeats the token in an error does not get it into the files", async (context) => {
    const { address } = await serve(context, {
      onMessage: ({ headers }, response) => json(response, 500, { error: { message: headers.authorization } }),
    });
    const around = surroundings(context, { serverToken: token });
    await runInvocation(readOptions(localArgv(address, "--live"), trials), around, trials.shelf);

    const files = filesOf(around);
    assert.equal(recordsOf(files)[0]!.turns[0]!.ending.kind, "failed");
    for (const text of files.values()) assert.ok(!text.includes(token));
  });
});

describe("a server that cannot serve the runs is told apart, before anything is written", () => {
  const refusal = async (argv: string[], context: TestContext): Promise<ServerProblem> => {
    const around = surroundings(context);
    const problem = await runInvocation(readOptions([...argv, "--live"], trials), around, trials.shelf).then(
      () => assert.fail("the runs started"),
      (cause: unknown) => cause
    );
    assert.ok(problem instanceof ServerProblem, String(problem));
    assert.deepEqual(readdirSync(around.resultsDir), []);
    return problem;
  };
  const faultIs = (problem: ServerProblem, fault: ServerFault): void => assert.equal(problem.fault, fault);

  test("nothing answers", async (context) => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise((resolve) => closed.close(resolve));
    faultIs(await refusal(localArgv(`http://127.0.0.1:${port}`), context), "unreachable");
  });

  test("it requires a token", async (context) => {
    const { address } = await serve(context, { needsToken: true });
    faultIs(await refusal(localArgv(address), context), "token-refused");
  });

  test("it does not have the model, and the ones it has are named", async (context) => {
    const { address } = await serve(context);
    const problem = await refusal([...localArgv(address), "--models", "maker/other"], context);
    faultIs(problem, "model-missing");
    for (const model of models) assert.ok(problem.message.includes(model));
  });
});

test("the context length is read where the server tells it, and a server that does not is no failure", async (context) => {
  const telling = await serve(context);
  assert.deepEqual(await localAccess(telling.address, undefined).check(models), [
    { model: "maker/small", contextLength: 32_768 },
    { model: "maker-small" },
  ]);
  const silent = await serve(context, { native: false });
  assert.deepEqual(await localAccess(silent.address, undefined).check(["maker/small"]), [{ model: "maker/small" }]);
});

test("a call that stays silent for longer than --silence is given up", async (context) => {
  const { address } = await serve(context, { onMessage: () => {} });
  const around = surroundings(context);
  await runInvocation(readOptions(localArgv(address, "--live", "--silence", "0.002"), trials), around, trials.shelf);

  assert.equal(recordsOf(filesOf(around))[0]!.turns[0]!.ending.kind, "failed");
});

test("once the runner is stopped, the call under way finishes and no other starts", async (context) => {
  let stop = (): void => assert.fail("nothing to stop with was handed over");
  const server = await serve(context, {
    onMessage: (request, response) => {
      stop();
      answerInText(request, response);
    },
  });
  const around = surroundings(context, {
    onStop: (given) => {
      stop = given;
    },
  });
  await runInvocation(readOptions(localArgv(server.address, "--live", "--repeats", "2"), trials), around, trials.shelf);

  assert.equal(server.calls(), 1);
  const cutOffs = recordsOf(filesOf(around)).map(({ cutOff }) => cutOff);
  assert.deepEqual(cutOffs, [undefined, "stopped"]);
});

test("the options of a local run and of one that is paid for do not lend each other their defaults", () => {
  const local = readOptions(["--server", "http://192.168.1.20:1234/v1", "--models", "maker/small", "--live"], trials);
  assert.ok("server" in local);
  assert.equal(local.server, "http://192.168.1.20:1234");
  assert.equal(local.parallel, 1);
  assert.equal(local.silenceMs, 600_000);

  assert.throws(() => readOptions(["--server", "http://192.168.1.20:1234"], trials));
  assert.throws(() => readOptions(["--server", "192.168.1.20:1234", "--models", "maker/small"], trials));
  // An id that has no price is refused where runs are paid for: here, or by the router's list for one with a slash.
  assert.throws(() => readOptions(["--models", "maker-small"], trials));
});
