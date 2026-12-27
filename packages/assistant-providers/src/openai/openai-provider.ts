import type { ModelTurnRequest } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import { OpenAI } from "openai/client";
import type { ModelProvider, ProviderConnection } from "../contract/model-provider.js";
import { openaiGuide } from "./guide.js";
import { createOpenAITransport } from "./openai-transport.js";

/** What the OpenAI provider takes from outside. */
export interface OpenAIProviderOptions {
  /** Sends every request. Defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
}

/** The model the provider runs the assistant on. */
export const openaiModelId = "gpt-6.2-sol";

/** The one address a person's key is sent to. */
const apiAddress = "https://api.openai.com/v1";

/** Milliseconds a connection check may take. */
const checkTimeoutMs = 30_000;

/** Output tokens a connection check may take, the fewest the API allows. An answer cut off there passes. */
const checkOutputTokens = 16;

/** The turn a connection check asks for: streamed and offered a tool, as every turn is. */
const checkRequest: ModelTurnRequest = {
  turnId: "check",
  system: "Answer in one word.",
  tools: [
    {
      name: "read_project",
      description: "Read the project.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
  ],
  messages: [{ role: "user", content: [{ type: "text", text: "Say ok." }] }],
  effort: "low",
};

/** Milliseconds the model may reason without a word. */
const silenceMs = 180_000;

/** Whether `key` has the form of an API key. An admin key and a key of Anthropic's share its prefix, and serve no model here. */
function looksLikeApiKey(key: string): boolean {
  return /^sk-(?!admin-|ant-)[\w-]{20,}$/.test(key.trim());
}

/** OpenAI's model, reached with the person's own key. Works in a browser page and in Node. */
export function openaiProvider(options: OpenAIProviderOptions = {}): ModelProvider {
  const connect = (connection: ProviderConnection): OpenAI => {
    if (connection.kind !== "key") {
      throw new ProviderError(ProviderErrorCode.CredentialRejected, { detail: "OpenAI is reached with a key" });
    }
    return new OpenAI({
      apiKey: connection.key.trim(),
      baseURL: apiAddress,
      dangerouslyAllowBrowser: true,
      logLevel: "off",
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  };
  return {
    id: "openai",
    displayName: "OpenAI",
    guide: openaiGuide,
    access: { kind: "key", looksValid: looksLikeApiKey },
    silenceMs,
    check: async (connection, signal) => {
      const transport = createOpenAITransport({
        client: connect(connection),
        modelId: openaiModelId,
        maxOutputTokens: checkOutputTokens,
      });
      const limit = new AbortController();
      const timer = setTimeout(() => {
        limit.abort(new ProviderError(ProviderErrorCode.Unreachable, { detail: `no answer in ${checkTimeoutMs} ms` }));
      }, checkTimeoutMs);
      try {
        for await (const _event of transport.streamTurn(checkRequest, AbortSignal.any([signal, limit.signal])));
      } finally {
        clearTimeout(timer);
      }
    },
    createTransport: (connection) => createOpenAITransport({ client: connect(connection), modelId: openaiModelId }),
  };
}
