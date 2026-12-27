import type { ModelStreamEvent, ModelTransport, ModelTurnRequest } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { HuggingFaceSession } from "@wendoo/identity/hugging-face";
import { OpenAI } from "openai/client";
import { isOfCompany, toProviderError } from "./failures.js";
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
  /** Defaults to the provider's own model, at its companies. */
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
  /** The company that last completed a call. */
  private answeredBy: string | undefined;

  constructor(private readonly options: HuggingFaceTransportOptions) {}

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    let token: string | undefined;
    try {
      token = (await this.options.session.token())?.accessToken;
      if (token === undefined) {
        throw new ProviderError(ProviderErrorCode.CredentialRejected, { detail: "nobody is signed in" });
      }
      yield* this.askCompanies(request, this.client(token), signal);
    } catch (cause) {
      if (signal.aborted) throw signal.reason;
      throw toProviderError(cause, token);
    }
  }

  /**
   * The call as the first company that can serve it answers it. It moves on for a
   * failure of the company's, until one has written text or begun a tool call.
   * Throws the first company's failure when every one failed so.
   */
  private async *askCompanies(
    request: ModelTurnRequest,
    client: OpenAI,
    signal: AbortSignal
  ): AsyncIterable<ModelStreamEvent> {
    let firstFailure: { readonly cause: unknown } | undefined;
    for (const company of this.companiesInOrder()) {
      let hasWritten = false;
      try {
        for await (const event of this.ask(company, request, client, signal)) {
          if (event.type !== "thinking") hasWritten = true;
          yield event;
        }
        return;
      } catch (cause) {
        if (signal.aborted || hasWritten || !isOfCompany(cause)) throw cause;
        firstFailure ??= { cause };
      }
      // The company answered, if only to turn the call away, so the next one has the whole time of a silence.
      yield { type: "thinking" };
    }
    throw firstFailure?.cause;
  }

  /**
   * The companies to ask, the one that holds the conversation in its cache first.
   * Holds `undefined` alone for a model that is asked for by its id.
   */
  private companiesInOrder(): ReadonlySet<string | undefined> {
    const { companies } = this.options.model ?? huggingFaceModel;
    if (!companies) return new Set([undefined]);
    return new Set(this.answeredBy === undefined ? companies : [this.answeredBy, ...companies]);
  }

  /** The call as `company` answers it, kept for later requests once it is complete. */
  private async *ask(
    company: string | undefined,
    request: ModelTurnRequest,
    client: OpenAI,
    signal: AbortSignal
  ): AsyncIterable<ModelStreamEvent> {
    const { maxOutputTokens = defaultMaxOutputTokens, model = huggingFaceModel, onReasoning } = this.options;
    const turn = new WrittenTurn();
    const body = toRouterRequest(request, model, company, this.recorded, maxOutputTokens);
    const chunks = await client.chat.completions.create(body, { signal, maxRetries: 0 });
    for await (const chunk of chunks) yield* turn.read(chunk as RouterChunk);
    const end = turn.end();
    this.answeredBy = company;
    this.recorded.set(request.turnId, turn.message());
    const reasoning = turn.reasoning();
    if (reasoning) onReasoning?.(request.turnId, reasoning);
    yield* end;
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
