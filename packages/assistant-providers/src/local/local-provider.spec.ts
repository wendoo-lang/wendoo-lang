/**
 * The local provider over a written server: which models it offers, what it
 * sends where, and how the ways a server can fail are told apart. The answers
 * have the shapes of LM Studio's and Ollama's own documentation and source.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ProviderErrorCode } from "@wendoo/assistant-harness";
import { ProviderError } from "@wendoo/assistant-harness";
import { failing, messageEnd, messageStart, text } from "../anthropic/test-only-messages-api.js";
import type { Answer } from "../common/test-only-written-api.js";
import { streaming } from "../common/test-only-written-api.js";
import type { ServedModel, ServerFault } from "../contract/model-provider.js";
import { ServerError } from "../contract/model-provider.js";
import { localProvider } from "./local-provider.js";

const address = "http://localhost:1234";
const token = "made-up-server-token";
const page = "https://page.test";
const unaborted = new AbortController().signal;

/** A server answering each path with what is written for it, and any other with 404. */
class WrittenServer {
  readonly sent: { readonly url: string; readonly init: RequestInit; readonly headers: Headers }[] = [];

  constructor(private readonly paths: Readonly<Record<string, Answer | object>>) {}

  readonly fetch: typeof fetch = async (input, init = {}) => {
    this.sent.push({ url: String(input), init, headers: new Headers(init.headers) });
    const answer = this.paths[new URL(String(input)).pathname];
    if (answer === undefined) return new Response("404 page not found", { status: 404 });
    return typeof answer === "function" ? answer(init.signal) : Response.json(answer);
  };

  readonly provider = localProvider({ fetch: this.fetch, origin: page });

  models(at = address, withToken?: string): Promise<readonly ServedModel[]> {
    const { access } = this.provider;
    assert.ok(access.kind === "server");
    return access.models(at, withToken, unaborted);
  }

  askedPaths(): string[] {
    return this.sent.map(({ url }) => new URL(url).pathname);
  }
}

const loaded = (contextLength: number, id: string) => [{ id, config: { context_length: contextLength } }];

const lmStudio = {
  models: [
    { type: "embedding", key: "embedder", loaded_instances: [], max_context_length: 2048 },
    { type: "decision", key: "decider", loaded_instances: [], max_context_length: null },
    {
      type: "llm",
      key: "caller",
      capabilities: { trained_for_tool_use: true },
      loaded_instances: loaded(8192, "caller"),
      max_context_length: 131072,
    },
    {
      type: "llm",
      key: "talker",
      capabilities: { trained_for_tool_use: false },
      loaded_instances: [],
      max_context_length: 4096,
    },
  ],
};

describe("the models of a server", () => {
  test("LM Studio's are its language models, with their tools and the context they are loaded with", async () => {
    assert.deepEqual(await new WrittenServer({ "/api/v1/models": lmStudio }).models(), [
      { id: "caller", callsTools: true, contextLength: 8192, maxContextLength: 131072 },
      { id: "talker", callsTools: false, maxContextLength: 4096 },
    ]);
  });

  test("Ollama's are those it runs itself, with what it says of each", async () => {
    const about: Readonly<Record<string, object>> = {
      "caller:latest": {
        capabilities: ["completion", "tools"],
        model_info: { "general.architecture": "qwen3", "qwen3.context_length": 40960 },
      },
      "talker:latest": { capabilities: ["completion"], model_info: {} },
      "embedder:latest": { capabilities: ["embedding"] },
    };
    const server = new WrittenServer({
      "/api/tags": {
        models: [...Object.keys(about).map((name) => ({ name })), { name: "far:cloud", remote_model: "far" }],
      },
      "/api/ps": { models: [{ name: "caller:latest", context_length: 4096 }] },
      "/api/show": () => Response.json(about[JSON.parse(String(server.sent.at(-1)!.init.body)).model]),
    });

    assert.deepEqual(await server.models(), [
      { id: "caller:latest", callsTools: true, contextLength: 4096, maxContextLength: 40960 },
      { id: "talker:latest", callsTools: false },
    ]);
  });

  test("another server's are its ids alone", async () => {
    const server = new WrittenServer({ "/v1/models": { object: "list", data: [{ id: "a" }, { id: "b" }] } });
    assert.deepEqual(await server.models(), [{ id: "a" }, { id: "b" }]);
  });

  test("are found at an address however it was pasted", async () => {
    const cases: readonly (readonly [string, string])[] = [
      ["http://localhost:1234", "http://localhost:1234"],
      ["localhost:1234", "http://localhost:1234"],
      [" 192.168.1.20:1234/ ", "http://192.168.1.20:1234"],
      ["http://localhost:1234/v1", "http://localhost:1234"],
      ["http://localhost:1234/v1/", "http://localhost:1234"],
      ["http://localhost:1234/v1/models", "http://localhost:1234"],
      ["http://localhost:1234/api/v1", "http://localhost:1234"],
      ["https://models.example.org/box/v1", "https://models.example.org/box"],
      ["[::1]:11434", "http://[::1]:11434"],
    ];
    for (const [pasted, base] of cases) {
      const server = new WrittenServer({ "/api/v1/models": lmStudio, "/box/api/v1/models": lmStudio });
      await server.models(pasted);
      assert.equal(server.sent[0]!.url, `${base}/api/v1/models`, pasted);
    }
  });
});

describe("what a server is sent", () => {
  const answering = { "/v1/messages": streaming(messageStart, ...text(0, "Done."), ...messageEnd("end_turn")) };

  /** Run one model call on the model `caller` and return the request it made. */
  async function called(withToken?: string) {
    const server = new WrittenServer(answering);
    const transport = server.provider.createTransport({
      kind: "server",
      address: `${address}/v1`,
      model: "caller",
      ...(withToken ? { token: withToken } : {}),
    });
    const request = { turnId: "t", system: "s", tools: [], messages: [], effort: "medium" } as const;
    for await (const _event of transport.streamTurn(request, unaborted));
    assert.equal(server.sent.length, 1);
    return server.sent[0]!;
  }

  // Ollama's CORS refuses a page that sends any header outside its own list, which has none of Anthropic's.
  test("is the token as its one credential, and no header a page needs more permission for", async () => {
    const { headers, init, url } = await called(token);

    assert.equal(url, `${address}/v1/messages`);
    assert.deepEqual([...headers.keys()].sort(), ["accept", "authorization", "content-type"]);
    assert.equal(headers.get("authorization"), `Bearer ${token}`);
    assert.equal(init.redirect, "error", "what is asked goes to no other address");
    assert.equal(JSON.parse(String(init.body)).model, "caller");
    assert.ok(JSON.parse(String(init.body)).max_tokens < 48_000);
  });

  test("is no credential at all without a token, whatever key the machine holds for Anthropic", async () => {
    const before = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-ant-api03-madeupmadeupmadeup";
    try {
      const { headers } = await called();
      assert.deepEqual([...headers.keys()].sort(), ["accept", "content-type"]);
    } finally {
      if (before === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = before;
    }
  });

  test("is told to be of the local network only for a bare name called from an https page", async () => {
    const cases: readonly (readonly [string, string, string | undefined])[] = [
      ["http://gaming-pc:1234", "https://page.test", "local"],
      ["http://gaming-pc:1234", "http://localhost:8080", undefined],
      ["http://localhost:1234", "https://page.test", undefined],
      ["http://192.168.1.20:1234", "https://page.test", undefined],
      ["https://models.example.org", "https://page.test", undefined],
    ];
    for (const [at, origin, space] of cases) {
      const server = new WrittenServer({ "/api/v1/models": lmStudio });
      const { access } = localProvider({ fetch: server.fetch, origin });
      assert.ok(access.kind === "server");
      await access.models(at, undefined, unaborted);
      assert.equal(
        (server.sent[0]!.init as { targetAddressSpace?: string }).targetAddressSpace,
        space,
        `${at} ${origin}`
      );
    }
  });
});

const refusesConnection: Answer = () => {
  throw new TypeError("Failed to fetch");
};
const everyPath = (answer: Answer) =>
  Object.fromEntries(["/api/v1/models", "/api/tags", "/v1/models", "/v1/messages"].map((path) => [path, answer]));

describe("a server that cannot serve the assistant", () => {
  const cases: readonly (readonly [
    string,
    Readonly<Record<string, Answer | object>>,
    ServerFault | ProviderErrorCode,
  ])[] = [
    ["does not answer", everyPath(refusesConnection), "unreachable"],
    ["refuses the token", everyPath(() => Response.json({ error: "no" }, { status: 401 })), "credential-rejected"],
    ["is no model server", everyPath(() => new Response("<html></html>")), "not-a-model-server"],
    // LM Studio answers an unknown path with 200 and an error.
    ["knows no model list", everyPath(() => Response.json({ error: "Unexpected endpoint" })), "not-a-model-server"],
  ];
  const nameOf = (cause: unknown): string => {
    assert.ok(cause instanceof ProviderError, String(cause));
    return cause instanceof ServerError ? cause.fault : cause.code;
  };
  const connection = { kind: "server", address, model: "gone", token } as const;

  for (const [name, paths, expected] of cases) {
    test(`because it ${name} is told as ${expected}, listing its models and checking alike`, async () => {
      const server = new WrittenServer(paths);
      await assert.rejects(server.models(), (cause) => nameOf(cause) === expected);
      await assert.rejects(server.provider.check(connection, unaborted), (cause) => nameOf(cause) === expected);
    });
  }

  test("because the model is gone is told from a fault with the model", async () => {
    const paths = {
      "/api/v1/models": lmStudio,
      "/v1/messages": failing(404, { type: "not_found_error", message: "no such model" }),
    };
    const checking = (model: string) => new WrittenServer(paths).provider.check({ ...connection, model }, unaborted);
    await assert.rejects(checking("gone"), (cause) => nameOf(cause) === "model-missing");
    await assert.rejects(checking("caller"), (cause) => nameOf(cause) === "model-failed");
  });

  test("because the address is none asks nothing", async () => {
    for (const written of ["", "http://", "ftp://localhost", "two words", "http://me:secret@localhost:1234"]) {
      const server = new WrittenServer({});
      await assert.rejects(server.models(written), (cause) => nameOf(cause) === "not-an-address", written);
      assert.equal(server.sent.length, 0);
    }
  });

  test("because the browser was told not to is told where the browser says so", async () => {
    const denying = (denied: string) => ({
      query: ({ name }: { readonly name: string }) =>
        Promise.resolve({ state: name === denied ? "denied" : "granted" }),
    });
    const knowsNone = { query: () => Promise.reject(new TypeError("not a permission name")) };
    const permissions = [
      [address, denying("loopback-network"), "permission-denied"],
      [address, denying("local-network"), "unreachable"],
      ["http://192.168.1.20:1234", denying("local-network"), "permission-denied"],
      [address, knowsNone, "unreachable"],
    ] as const;
    for (const [at, reader, expected] of permissions) {
      const provider = localProvider({
        fetch: new WrittenServer(everyPath(refusesConnection)).fetch,
        origin: page,
        permissions: reader,
      });
      await assert.rejects(
        provider.check({ ...connection, address: at }, unaborted),
        (cause) => nameOf(cause) === expected
      );
    }
  });

  const tooLong = "The number of tokens to keep from the initial prompt is greater than the context length";
  const duringATurn = [
    ["the prompt does not fit the context it is loaded with", 400, "api_error", tooLong, "context-full"],
    // No account stands between the person and a model of their own server.
    ["the model is gone", 404, "not_found_error", "model 'caller' not found", "unreachable"],
  ] as const;
  for (const [reason, status, type, message, expected] of duringATurn) {
    test(`during a turn because ${reason} is told as ${expected}`, async () => {
      const server = new WrittenServer({ "/v1/messages": failing(status, { type, message }) });
      const transport = server.provider.createTransport(connection);
      const request = { turnId: "t", system: "s", tools: [], messages: [], effort: "medium" } as const;
      await assert.rejects(
        async () => {
          for await (const _event of transport.streamTurn(request, unaborted));
        },
        (cause) => nameOf(cause) === expected
      );
    });
  }
});

test("a check is one small request, and ends when the person stops it", async () => {
  const served = new WrittenServer({ "/v1/messages": { id: "m", type: "message", role: "assistant", content: [] } });
  const connection = { kind: "server", address, model: "caller" } as const;
  await served.provider.check(connection, unaborted);
  assert.deepEqual(served.askedPaths(), ["/v1/messages"]);

  const stopping = new AbortController();
  const loading = new WrittenServer({
    "/v1/messages": (signal) =>
      new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason))),
  });
  const checked = loading.provider.check(connection, stopping.signal);
  setTimeout(() => stopping.abort(), 0);
  await assert.rejects(checked, (cause) => !(cause instanceof ProviderError));
  assert.deepEqual(loading.askedPaths(), ["/v1/messages"]);
});
