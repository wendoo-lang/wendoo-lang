import { Anthropic } from "@anthropic-ai/sdk";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider, ProviderConnection } from "../contract/model-provider.js";
import { createAnthropicTransport } from "./anthropic-transport.js";
import { toProviderError } from "./failures.js";
import { anthropicGuide } from "./guide.js";

/** What the Anthropic provider takes from outside. */
export interface AnthropicProviderOptions {
  /** Sends every request. Defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
}

/** The model the provider runs the assistant on. */
export const anthropicModelId = "claude-sonnet-5-6";

/** The one address a person's key is sent to. */
const apiAddress = "https://api.anthropic.com";

/** Milliseconds a connection check may take. */
const checkTimeoutMs = 30_000;

/** Whether `key` has the form of an API key. An admin key and a sign-in token share its prefix and serve no model. */
function looksLikeApiKey(key: string): boolean {
  return /^sk-ant-(?!admin|oat)[\w-]{20,}$/.test(key.trim());
}

/** Claude, reached with the person's own Anthropic key. Works in a browser page and in Node. */
export function anthropicProvider(options: AnthropicProviderOptions = {}): ModelProvider {
  const connect = (connection: ProviderConnection): Anthropic => {
    if (connection.kind !== "key") {
      throw new ProviderError(ProviderErrorCode.CredentialRejected, { detail: "Anthropic is reached with a key" });
    }
    return new Anthropic({
      apiKey: connection.key.trim(),
      baseURL: apiAddress,
      dangerouslyAllowBrowser: true,
      logLevel: "off",
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  };
  return {
    id: "anthropic",
    displayName: "Anthropic",
    guide: anthropicGuide,
    access: { kind: "key", looksValid: looksLikeApiKey },
    check: async (connection, signal) => {
      const client = connect(connection);
      try {
        await client.messages.create(
          {
            model: anthropicModelId,
            max_tokens: 16,
            output_config: { effort: "low" },
            messages: [{ role: "user", content: "Say ok." }],
          },
          { signal, maxRetries: 0, timeout: checkTimeoutMs }
        );
      } catch (cause) {
        throw toProviderError(cause, client);
      }
    },
    createTransport: (connection) =>
      createAnthropicTransport({ client: connect(connection), modelId: anthropicModelId }),
  };
}
