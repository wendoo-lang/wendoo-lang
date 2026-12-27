import { Anthropic, APIConnectionError } from "@anthropic-ai/sdk";
import type { ModelStreamEvent, ModelTransport, ModelTurnRequest } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import { createAnthropicTransport } from "../anthropic/anthropic-transport.js";
import { toProviderError } from "../anthropic/failures.js";
import type { ModelProvider, ProviderConnection, ServerConnection } from "../contract/model-provider.js";
import { ServerError } from "../contract/model-provider.js";
import { serverBase } from "./address.js";
import { localGuide } from "./guide.js";
import type { ServerSurroundings } from "./server-fetch.js";
import { noAnswer, serverFetch } from "./server-fetch.js";
import { serverModels } from "./server-models.js";

/** What the local provider takes from outside. */
export type LocalProviderOptions = ServerSurroundings;

/** Output tokens one call may write, reasoning included: a third of the context a model is asked to have. */
const maxOutputTokens = 16_000;

/** Milliseconds a server may read a prompt, or load a model, without a word. */
const silenceMs = 600_000;

/** The longest a timer runs, for requests whose caller decides when to stop. */
const longestTimerMs = 2 ** 31 - 1;

/** Given to the SDK for a server without a token, so that it looks for no credential of its own. Never sent. */
const noToken = "[no-local-model-token]";

/** What LM Studio and the engines under it say of a prompt that does not fit. They have no code for it. */
const contextWords = /context (length|size|window)|when context the overflows/i;

function toServerConnection(connection: ProviderConnection): ServerConnection {
  if (connection.kind === "server") return connection;
  throw new ProviderError(ProviderErrorCode.CredentialRejected, { detail: "a local model is reached by an address" });
}

/**
 * `failure` as a server of the person's own means it: `context-full` where it only
 * said so in words, and `unreachable` for a model it does not have, which is no
 * matter of an account.
 */
function asServerFailure(failure: ProviderError): ProviderError {
  const { code, message: detail } = failure;
  if (code !== ProviderErrorCode.Unreachable && code !== ProviderErrorCode.ModelUnavailable) return failure;
  const isTooLong = contextWords.test(detail);
  return new ProviderError(isTooLong ? ProviderErrorCode.ContextFull : ProviderErrorCode.Unreachable, { detail });
}

/** A transport to a local server, whose failures are read by {@link asServerFailure}. */
class LocalTransport implements ModelTransport {
  constructor(private readonly inner: ModelTransport) {}

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    try {
      yield* this.inner.streamTurn(request, signal);
    } catch (cause) {
      throw cause instanceof ProviderError ? asServerFailure(cause) : cause;
    }
  }
}

/**
 * A model the person runs in LM Studio, Ollama or another server that speaks
 * Anthropic's Messages API. Give it the page's origin, which its guide names, and
 * the browser's `navigator.permissions`. A server is sent nothing until it is asked
 * for its models, checked, or given a turn.
 */
export function localProvider(options: LocalProviderOptions): ModelProvider {
  const clientFor = ({ address, token }: ServerConnection): Anthropic => {
    const base = serverBase(address);
    return new Anthropic({
      baseURL: base,
      apiKey: null,
      authToken: token ?? noToken,
      fetch: serverFetch(base, token, options),
      timeout: longestTimerMs,
      dangerouslyAllowBrowser: true,
      logLevel: "off",
    });
  };

  /** Why a small request to `connection` failed with `cause`, after asking the server about itself. */
  const diagnose = async (
    connection: ServerConnection,
    client: Anthropic,
    cause: unknown,
    signal: AbortSignal
  ): Promise<ProviderError> => {
    const base = serverBase(connection.address);
    if (cause instanceof APIConnectionError) return noAnswer(base, options);
    const failure = asServerFailure(toProviderError(cause, client));
    if (failure.code !== ProviderErrorCode.Unreachable) return failure;
    const models = await serverModels(base, connection.token, options, signal);
    const isThere = models.some(({ id }) => id === connection.model);
    return new ServerError(isThere ? "model-failed" : "model-missing", { detail: failure.message });
  };

  return {
    id: "local",
    displayName: "Local model",
    guide: localGuide(options.origin),
    access: {
      kind: "server",
      suggestedAddresses: [
        { name: "LM Studio", address: "http://localhost:1234" },
        { name: "Ollama", address: "http://localhost:11434" },
      ],
      models: async (address, token, signal) => serverModels(serverBase(address), token, options, signal),
    },
    silenceMs,
    check: async (given, signal) => {
      const connection = toServerConnection(given);
      const client = clientFor(connection);
      try {
        const answer = await client.messages.create(
          { model: connection.model, max_tokens: 16, messages: [{ role: "user", content: "Say ok." }] },
          { signal, maxRetries: 0 }
        );
        if (answer?.type !== "message") throw new Error("the answer is no message");
      } catch (cause) {
        if (signal.aborted) throw signal.reason;
        throw await diagnose(connection, client, cause, signal);
      }
    },
    createTransport: (given) => {
      const connection = toServerConnection(given);
      return new LocalTransport(
        createAnthropicTransport({ client: clientFor(connection), modelId: connection.model, maxOutputTokens })
      );
    },
  };
}
