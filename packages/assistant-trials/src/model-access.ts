import type { ModelStreamEvent, ModelTransport, ModelTurnRequest } from "@wendoo/assistant-harness";
import { Anthropic, createAnthropicTransport } from "@wendoo/assistant-providers/anthropic";
import { createOpenAITransport, OpenAI, openaiProvider } from "@wendoo/assistant-providers/openai";
import { keyPageFetch } from "./key-page/runner-side";
import { watchedFetch } from "./watched-fetch";

/** What a vendor says of one call beside its answer. */
export interface CallReport {
  /** The company that served it, where the vendor sends calls on to others. */
  readonly company?: string;
  /** Whether that is the company the model is pinned to. Absent where any company may serve it. */
  readonly allowed?: boolean;
  /** Dollars it cost. */
  readonly cost?: number;
}

/** A transport for one conversation that may pass on what the vendor says of its calls. */
export interface ReportingTransport extends ModelTransport {
  /** What was said so far of the call made last. Absent for a vendor that says nothing. */
  readonly report?: CallReport;
}

/** How a live run reaches the models. */
export interface ModelAccess {
  /** Ask, without cost, whether the credential reaches each of `models`. Returns what is wrong, in words for the person. */
  problem(models: readonly string[]): Promise<string | undefined>;
  /** Milliseconds a call may go without a sign of life. Absent, the harness's own limit holds. */
  readonly silenceMs?: number;
  /** A transport for one conversation. */
  transport(options: TransportWishes): ReportingTransport;
}

/** What a run asks of its transport. */
export interface TransportWishes {
  readonly model: string;
  /** The names an answer may give the company that `model` is pinned to. Absent where any company may serve it. */
  readonly pinnedTo?: readonly string[];
  readonly maxOutputTokens: number;
  /** Given the reasoning summary of each call, by turn id. Absent, none is asked for. */
  readonly onReasoning?: (turnId: string, summary: string) => void;
}

/** Stands where a client wants a key. The key page puts the real one in its place. */
const heldByThePage = "held-by-the-key-page";

/** What is wrong with the first of `models` that `ask` fails for, in the words `wordsFor` has for the failure. */
async function firstProblem(
  models: readonly string[],
  ask: (model: string) => Promise<unknown>,
  wordsFor: (cause: unknown, model: string) => string
): Promise<string | undefined> {
  for (const model of models) {
    try {
      await ask(model);
    } catch (cause) {
      return wordsFor(cause, model);
    }
  }
  return undefined;
}

/** What `cause` says about the access through the key page, without quoting it: an error may hold part of a key. */
function anthropicProblem(cause: unknown, model: string): string {
  const status = cause instanceof Anthropic.APIError ? cause.status : undefined;
  if (status === 401) {
    return "Anthropic did not accept the key, or the key page no longer holds one. Look at what the key page says, and paste the key there again.";
  }
  if (status === 403) return `Anthropic does not let this key ask about ${model}. Look at what the key page says.`;
  if (status === 404) return `This account cannot use ${model}.`;
  return `Anthropic could not be asked about ${model}${status ? ` (${status})` : ""}. Look at what the key page says.`;
}

/**
 * Access to Anthropic through the key page whose address stands in `resultsDir`.
 * No key passes through this process: the client is given words in place of one,
 * and no credential or address from the environment.
 */
export async function anthropicAccess(resultsDir: string): Promise<ModelAccess> {
  const client = new Anthropic({
    apiKey: heldByThePage,
    webhookKey: null,
    baseURL: "https://api.anthropic.com",
    logLevel: "off",
    maxRetries: 0,
    fetch: await keyPageFetch(resultsDir, "anthropic"),
  });
  return {
    problem: (models) => firstProblem(models, (model) => client.models.retrieve(model), anthropicProblem),
    transport: ({ model, ...wishes }) => createAnthropicTransport({ client, modelId: model, ...wishes }),
  };
}

/** What `cause` says about the access through the key page, without quoting it. */
function openaiProblem(cause: unknown, model: string): string {
  const status = cause instanceof OpenAI.APIError ? cause.status : undefined;
  if (status === 401)
    return "OpenAI did not accept the key, or the key page no longer holds one. Paste the key there again.";
  if (status === 403) {
    return `OpenAI does not let this key ask about ${model}. The account may not use it, or the key is restricted: then allow it to read models.`;
  }
  if (status === 404) return `This account cannot use ${model}.`;
  return `OpenAI could not be asked about ${model}${status ? ` (${status})` : ""}. Look at what the key page says.`;
}

/** Events that say a response stands in line, before the model has written anything. */
const beforeOutput = new Set(["response.created", "response.queued", "response.in_progress"]);

/** Whether `event`, one the Responses API sent, is of a response the account may be charged for. */
function isCharged(event: {
  readonly type: string;
  readonly response?: { readonly usage?: object | null } | null;
}): boolean {
  if (beforeOutput.has(event.type)) return false;
  return (event.type !== "response.failed" && event.type !== "error") || !!event.response?.usage;
}

/**
 * A transport over `client` for one conversation. OpenAI can turn a call away
 * after it began the stream. Such a call fails here without an event before it,
 * as one that is turned away at once does: a sign of life is passed on only once
 * the account may be charged.
 */
class OpenAIRunTransport implements ModelTransport {
  private charged = false;
  private readonly inner: ModelTransport;

  constructor(client: OpenAI, send: typeof fetch, { model, ...wishes }: TransportWishes) {
    const watched = watchedFetch(send, (event) => {
      if (isCharged(event as Parameters<typeof isCharged>[0])) this.charged = true;
    });
    this.inner = createOpenAITransport({ client: client.withOptions({ fetch: watched }), modelId: model, ...wishes });
  }

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    this.charged = false;
    for await (const event of this.inner.streamTurn(request, signal)) {
      if (this.charged || event.type !== "thinking") yield event;
    }
  }
}

/**
 * Access to OpenAI through the key page whose address stands in `resultsDir`.
 * No key passes through this process: the client is given words in place of one,
 * and nothing from the environment.
 */
export async function openaiAccess(resultsDir: string): Promise<ModelAccess> {
  const send = await keyPageFetch(resultsDir, "openai");
  const client = new OpenAI({
    apiKey: heldByThePage,
    adminAPIKey: null,
    organization: null,
    project: null,
    webhookSecret: null,
    baseURL: "https://api.openai.com/v1",
    logLevel: "off",
    maxRetries: 0,
    fetch: send,
  });
  return {
    problem: (models) => firstProblem(models, (model) => client.models.retrieve(model), openaiProblem),
    silenceMs: openaiProvider().silenceMs,
    transport: (wishes) => new OpenAIRunTransport(client, send, wishes),
  };
}
