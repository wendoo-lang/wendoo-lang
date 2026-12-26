import type { ModelTransport } from "@wendoo/assistant-harness";
import { Anthropic, createAnthropicTransport } from "@wendoo/assistant-providers/anthropic";

/** How a live run reaches the models. */
export interface ModelAccess {
  /** Ask, without cost, whether the sign-in reaches each of `models`. Returns what is wrong, in words for the person. */
  problem(models: readonly string[]): Promise<string | undefined>;
  /** A transport for one conversation. */
  transport(options: TransportWishes): ModelTransport;
}

/** What a run asks of its transport. */
export interface TransportWishes {
  readonly model: string;
  readonly maxOutputTokens: number;
  /** Given the reasoning summary of each call, by turn id. Absent, none is asked for. */
  readonly onReasoning?: (turnId: string, summary: string) => void;
}

/** What `cause` says about the access, without quoting it: an error may hold part of a credential. */
function problemOf(cause: unknown, model: string): string {
  if (cause instanceof Anthropic.CredentialsError) {
    return "There is no usable Anthropic sign-in on this machine. Sign in with `ant auth login`, then start again.";
  }
  if (cause instanceof Anthropic.AuthenticationError || cause instanceof Anthropic.PermissionDeniedError) {
    return "Anthropic did not accept the sign-in; it may have expired. Sign in again with `ant auth login`, then start again.";
  }
  if (cause instanceof Anthropic.NotFoundError) return `This account cannot use ${model}.`;
  const status = cause instanceof Anthropic.APIError && cause.status ? ` (${cause.status})` : "";
  return `Anthropic could not be asked about ${model}${status}. The sign-in may have expired, or the network may be down.`;
}

/** Access through `client`, which by default finds its credential the way the SDK does. */
export function anthropicAccess(client: Anthropic = new Anthropic()): ModelAccess {
  return {
    problem: async (models) => {
      for (const model of models) {
        try {
          await client.models.retrieve(model);
        } catch (cause) {
          return problemOf(cause, model);
        }
      }
      return undefined;
    },
    transport: ({ model, ...wishes }) => createAnthropicTransport({ client, modelId: model, ...wishes }),
  };
}
