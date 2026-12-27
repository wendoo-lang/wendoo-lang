import type { ModelTransport, ModelTurnRequest } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";

/** Milliseconds a connection check may take. */
const checkTimeoutMs = 30_000;

/** Output tokens a connection check may take. An answer cut off there passes. */
export const checkOutputTokens = 16;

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

/**
 * Run one small turn over `transport`, made to write no more than
 * {@link checkOutputTokens}. Rejects as the turn fails, and as `unreachable`
 * when it has not ended in 30 seconds.
 */
export async function checkTurn(transport: ModelTransport, signal: AbortSignal): Promise<void> {
  const limit = new AbortController();
  const timer = setTimeout(() => {
    limit.abort(new ProviderError(ProviderErrorCode.Unreachable, { detail: `no answer in ${checkTimeoutMs} ms` }));
  }, checkTimeoutMs);
  try {
    for await (const _event of transport.streamTurn(checkRequest, AbortSignal.any([signal, limit.signal])));
  } finally {
    clearTimeout(timer);
  }
}
