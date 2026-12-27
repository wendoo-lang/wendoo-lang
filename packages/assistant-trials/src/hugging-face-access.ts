import type { ModelEffort, ModelStreamEvent, ModelTurnRequest } from "@wendoo/assistant-harness";
import { ProviderError } from "@wendoo/assistant-harness";
import { createHuggingFaceTransport, huggingFaceSilenceMs } from "@wendoo/assistant-providers/hugging-face";
import { keyPageFetch } from "./key-page/runner-side";
import type { CallReport, ModelAccess, ReportingTransport, TransportWishes } from "./model-access";
import { watchedFetch } from "./watched-fetch";

/** Every effort under its own name, so that a run ran at what it is called. */
const efforts: Readonly<Record<ModelEffort, string>> = {
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "max",
};

/** Stands where the transport wants a token. The key page puts the real one in its place. */
const session = { token: async () => ({ accessToken: "held-by-the-key-page", expiresAt: 0, scopes: [] }) };

/** The account a sentence of Hugging Face's names, after the words that announce it. */
const namedAccount =
  /\b(on behalf of(?:\s+(?:the\s+)?(?:user|org(?:anization)?))?|(?:user|org(?:anization)?)(?:[_ ]?(?:name|id))?|namespace)([\s:=\\"'`@]+)[\w][\w.-]*/gi;

/** `text` without the name of the account Hugging Face puts in some errors. A word that only stands where a name would goes too. */
export function withoutAccountName(text: string): string {
  return text.replace(namedAccount, "$1$2[name]");
}

/** The parts of a chunk of the router's that are read here. */
interface WatchedChunk {
  readonly provider?: unknown;
  readonly usage?: { readonly cost?: unknown } | null;
}

function reportIn({ provider, usage }: WatchedChunk, pinnedTo: readonly string[] | undefined): CallReport {
  const cost = usage?.cost;
  return {
    ...(typeof provider === "string" && provider !== ""
      ? { company: provider, ...(pinnedTo ? { allowed: pinnedTo.includes(provider) } : {}) }
      : {}),
    ...(typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? { cost } : {}),
  };
}

/** A transport for one conversation that reports which company served each call and what the router charged. */
class RouterRunTransport implements ReportingTransport {
  report: CallReport = {};
  private readonly inner: ReportingTransport;

  constructor(send: typeof fetch, { maxOutputTokens, model, onReasoning, pinnedTo }: TransportWishes) {
    const watched = watchedFetch(send, (chunk) => {
      this.report = { ...this.report, ...reportIn(chunk as WatchedChunk, pinnedTo) };
    });
    this.inner = createHuggingFaceTransport({
      session,
      model: { id: model, efforts },
      maxOutputTokens,
      fetch: watched,
      ...(onReasoning ? { onReasoning } : {}),
    });
  }

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    this.report = {};
    try {
      yield* this.inner.streamTurn(request, signal);
    } catch (cause) {
      if (!(cause instanceof ProviderError)) throw cause;
      const { code, message, retryAfterMs } = cause;
      throw new ProviderError(code, {
        detail: withoutAccountName(message),
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      });
    }
  }
}

/**
 * Access to Hugging Face's router through the key page whose address stands in
 * `resultsDir`. No token passes through this process. Whether the token may call
 * models is found out by the first run, which goes alone: the router has no
 * question that costs nothing and needs no wider permission.
 */
export async function huggingFaceAccess(resultsDir: string): Promise<ModelAccess> {
  const send = await keyPageFetch(resultsDir, "huggingface");
  return {
    problem: async () => undefined,
    silenceMs: huggingFaceSilenceMs,
    transport: (wishes) => new RouterRunTransport(send, wishes),
  };
}
