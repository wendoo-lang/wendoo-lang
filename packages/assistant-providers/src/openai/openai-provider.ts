import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import { OpenAI } from "openai/client";
import { checkOutputTokens, checkTurn } from "../common/check-turn.js";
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
    check: async (connection, signal) =>
      checkTurn(
        createOpenAITransport({
          client: connect(connection),
          modelId: openaiModelId,
          maxOutputTokens: checkOutputTokens,
        }),
        signal
      ),
    createTransport: (connection) => createOpenAITransport({ client: connect(connection), modelId: openaiModelId }),
  };
}
