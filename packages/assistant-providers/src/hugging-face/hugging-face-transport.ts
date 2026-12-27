import type { ModelStreamEvent, ModelTransport, ModelTurnRequest } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { HuggingFaceSession } from "@wendoo/identity/hugging-face";
import { OpenAI } from "openai/client";
import { toProviderError } from "./failures.js";
import type { RouterModel } from "./model.js";
import { huggingFaceModel } from "./model.js";
import type { RouterAssistantMessage } from "./request.js";
import { toRouterRequest } from "./request.js";
import type { RouterChunk } from "./written-turn.js";
import { WrittenTurn } from "./written-turn.js";

/** The one address a person's token is sent to. */
const routerAddress = "https://router.huggingface.co/v1";

/** Output tokens one call may write unless the caller says otherwise, reasoning included. */
const defaultMaxOutputTokens = 32_000;

/** What a Hugging Face transport is built over. */
export interface HuggingFaceTransportOptions {
  /** Gives the token of each call, and is asked for it as the call starts. */
  readonly session: Pick<HuggingFaceSession, "token">;
  /** Defaults to the provider's own model. */
  readonly model?: RouterModel;
  /** Output tokens one call may write, reasoning included. Defaults to 32,000. */
  readonly maxOutputTokens?: number;
  /** Sends every request. Defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
  /**
   * Given each completed call's {@link ModelTurnRequest.turnId}, with the
   * reasoning in it and what the model said beside its tool calls, for diagnosis.
   */
  readonly onReasoning?: (turnId: string, reasoning: string) => void;
}

class HuggingFaceTransport implements ModelTransport {
  private readonly recorded = new Map<string, RouterAssistantMessage>();

  constructor(private readonly options: HuggingFaceTransportOptions) {}

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    const { maxOutputTokens = defaultMaxOutputTokens, model = huggingFaceModel, onReasoning, session } = this.options;
    let token: string | undefined;
    try {
      token = (await session.token())?.accessToken;
      if (token === undefined) {
        throw new ProviderError(ProviderErrorCode.CredentialRejected, { detail: "nobody is signed in" });
      }
      const turn = new WrittenTurn();
      const body = toRouterRequest(request, model, this.recorded, maxOutputTokens);
      const chunks = await this.client(token).chat.completions.create(body, { signal, maxRetries: 0 });
      for await (const chunk of chunks) yield* turn.read(chunk as RouterChunk);
      const end = turn.end();
      this.recorded.set(request.turnId, turn.message());
      const reasoning = turn.reasoning();
      if (reasoning) onReasoning?.(request.turnId, reasoning);
      yield* end;
    } catch (cause) {
      if (signal.aborted) throw signal.reason;
      throw toProviderError(cause, token);
    }
  }

  /** A client for one call. It takes nothing from an OpenAI account set up in the surroundings. */
  private client(token: string): OpenAI {
    const { fetch } = this.options;
    return new OpenAI({
      apiKey: token,
      adminAPIKey: null,
      organization: null,
      project: null,
      baseURL: routerAddress,
      dangerouslyAllowBrowser: true,
      logLevel: "off",
      ...(fetch ? { fetch } : {}),
    });
  }
}

/**
 * A transport for one conversation over Hugging Face's router. It keeps no token:
 * a call made while nobody is signed in fails as `credential-rejected`, and one
 * whose session cannot reach Hugging Face as `unreachable`.
 */
export function createHuggingFaceTransport(options: HuggingFaceTransportOptions): ModelTransport {
  return new HuggingFaceTransport(options);
}
