import { request as httpRequest } from "node:http";
import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { Anthropic, createAnthropicTransport } from "@wendoo/assistant-providers/anthropic";
import type { ModelAccess } from "./model-access";

/** What stands between the runner and a model on the server. */
export type ServerFault = "unreachable" | "unexpected-answer" | "token-refused" | "model-missing";

/** The server cannot serve the runs. The message is written for the person and holds no token. */
export class ServerProblem extends Error {
  constructor(
    readonly fault: ServerFault,
    message: string
  ) {
    super(message);
    this.name = "ServerProblem";
  }
}

/** What the server said of a model it has. */
export interface ServedModel {
  readonly model: string;
  /** Tokens of context the model is loaded with. Absent when the server does not say, or has not loaded it yet. */
  readonly contextLength?: number;
}

/** How a live run reaches the models of a server on the local network. */
export interface LocalAccess extends Pick<ModelAccess, "transport"> {
  /** Ask the server for each of `models`. Throws a {@link ServerProblem} when it cannot serve one. */
  check(models: readonly string[]): Promise<readonly ServedModel[]>;
}

/** Milliseconds one question of {@link LocalAccess.check} may take. */
const checkTimeoutMs = 10_000;

/** The longest a Node timer runs. */
const longestTimerMs = 2 ** 31 - 1;

/** Given to the SDK for a server without a token, so that it looks for no credential of its own. Never sent. */
const noToken = "[no-local-model-token]";

/** The headers of the SDK that go to the server. */
const passedHeaders = ["accept", "content-type", "anthropic-version", "anthropic-beta"] as const;

/**
 * A `fetch` with no time limit but the caller's signal, for a server that is
 * silent while it reads a prompt. It sends `token` as the only credential,
 * whatever headers it is given, and follows no redirect. A failed connection
 * rejects with the error's code alone, without the address.
 */
function serverFetch(token: string | undefined): typeof fetch {
  return (input, init) =>
    new Promise((resolve, reject) => {
      const given = new Headers(init?.headers);
      const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
      for (const name of passedHeaders) {
        const value = given.get(name);
        if (value !== null) headers[name] = value;
      }
      const sent = httpRequest(
        String(input),
        { method: init?.method ?? "GET", headers, agent: false, signal: init?.signal ?? undefined },
        (response) => {
          const body = Readable.toWeb(response) as ReadableStream<Uint8Array>;
          resolve(
            new Response(body as unknown as BodyInit, {
              status: response.statusCode,
              headers: Object.entries(response.headers).map(([name, value]): [string, string] => [name, String(value)]),
            })
          );
        }
      );
      sent.on("error", (cause: NodeJS.ErrnoException) => reject(new Error(cause.code ?? "connection failed")));
      sent.end(init?.body as string | undefined);
    });
}

/** The parts of LM Studio's own model list that are read here. */
interface NativeModel {
  readonly key: string;
  readonly loaded_instances?: readonly {
    readonly id: string;
    readonly config?: { readonly context_length?: number };
  }[];
}

function contextLengthOf(model: string, list: readonly NativeModel[]): number | undefined {
  const instances = list.flatMap(({ key, loaded_instances = [] }) =>
    loaded_instances.map(({ config, id }) => ({ key, id, contextLength: config?.context_length }))
  );
  return (instances.find(({ id }) => id === model) ?? instances.find(({ key }) => key === model))?.contextLength;
}

/**
 * Access to a server that speaks Anthropic's Messages API, such as LM Studio.
 *
 * @param server Its origin, for example `http://192.168.1.20:1234`.
 * @param token The server's own token, for one that requires it.
 */
export function localAccess(server: string, token: string | undefined): LocalAccess {
  const send = serverFetch(token);
  const client = new Anthropic({
    baseURL: server,
    authToken: token ?? noToken,
    fetch: send,
    timeout: longestTimerMs,
    logLevel: "off",
  });

  /** What the server answers at `path`; `body` is `undefined` for an answer that is not JSON. */
  const ask = async (path: string): Promise<{ readonly status: number; readonly body: unknown }> => {
    const response = await send(`${server}${path}`, { signal: AbortSignal.timeout(checkTimeoutMs) });
    const text = await response.text();
    try {
      return { status: response.status, body: JSON.parse(text) };
    } catch {
      return { status: response.status, body: undefined };
    }
  };

  /** The ids of the models the server has. */
  const modelIds = async (): Promise<readonly string[]> => {
    const { body, status } = await ask("/v1/models").catch((cause: unknown) => {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new ServerProblem(
        "unreachable",
        `Nothing answered at ${server} (${reason}). Check that LM Studio is running there with its server started, that "Serve on Local Network" is on, and that the PC's firewall lets the port through.`
      );
    });
    if (status === 401 || status === 403) {
      throw new ServerProblem(
        "token-refused",
        token
          ? "The server did not accept the token in LOCAL_MODEL_TOKEN. Create one in LM Studio's server settings, under Manage Tokens."
          : "The server requires a token. Create one in LM Studio's server settings, under Manage Tokens, and set it as LOCAL_MODEL_TOKEN."
      );
    }
    const list = (body as { readonly data?: unknown } | null | undefined)?.data;
    if (!Array.isArray(list)) {
      throw new ServerProblem(
        "unexpected-answer",
        `${server} answered (${status}), but not with a list of models. Check that the address and port are LM Studio's.`
      );
    }
    return list.map(({ id }: { readonly id: string }) => id);
  };

  return {
    check: async (models) => {
      const ids = await modelIds();
      const missing = models.filter((model) => !ids.includes(model));
      if (missing.length > 0) {
        throw new ServerProblem(
          "model-missing",
          `The server does not have ${missing.join(", ")}. It has: ${ids.join(", ") || "none"}. A model that is downloaded but not listed has to be loaded in LM Studio first.`
        );
      }
      const native = await ask("/api/v1/models").catch(() => undefined);
      const list = (native?.body as { readonly models?: unknown } | null | undefined)?.models;
      return models.map((model) => {
        const contextLength = Array.isArray(list) ? contextLengthOf(model, list) : undefined;
        return { model, ...(contextLength === undefined ? {} : { contextLength }) };
      });
    },
    transport: ({ model, ...wishes }) => createAnthropicTransport({ client, modelId: model, ...wishes }),
  };
}
