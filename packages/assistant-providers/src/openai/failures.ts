import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { OpenAI } from "openai/client";
import { APIError } from "openai/core/error";
import { wordsOf } from "../common/cause-words.js";

/** Causes the API names in an error's `code`, or in its `type` where that is the narrower of the two. */
const byName: ReadonlyMap<string, ProviderErrorCode> = new Map([
  ["invalid_api_key", ProviderErrorCode.CredentialRejected],
  ["credit_balance_exhausted", ProviderErrorCode.OutOfCredit],
  ["organization_spend_limit_exceeded", ProviderErrorCode.OutOfCredit],
  ["project_spend_limit_exceeded", ProviderErrorCode.OutOfCredit],
  ["api_key_spend_limit_exceeded", ProviderErrorCode.OutOfCredit],
  ["organization_usage_limit_exceeded", ProviderErrorCode.OutOfCredit],
  ["billing_not_active", ProviderErrorCode.OutOfCredit],
  ["insufficient_quota", ProviderErrorCode.OutOfCredit],
  ["rate_limit_exceeded", ProviderErrorCode.RateLimited],
  ["slow_down", ProviderErrorCode.RateLimited],
  ["server_is_overloaded", ProviderErrorCode.Overloaded],
  ["context_length_exceeded", ProviderErrorCode.ContextFull],
  ["invalid_prompt", ProviderErrorCode.Refused],
  ["content_filter", ProviderErrorCode.Refused],
  ["bio_policy", ProviderErrorCode.Refused],
  ["misalignment_policy_violation", ProviderErrorCode.Refused],
  ["model_not_found", ProviderErrorCode.ModelUnavailable],
  ["unsupported_country_region_territory", ProviderErrorCode.ModelUnavailable],
  ["data_residency_mismatch", ProviderErrorCode.ModelUnavailable],
]);

/** For an answer whose names say nothing more. */
const byStatus: ReadonlyMap<number, ProviderErrorCode> = new Map([
  [403, ProviderErrorCode.ModelUnavailable],
  [429, ProviderErrorCode.RateLimited],
]);

/**
 * What the API says to an organization it has not verified, for a stream or a
 * reasoning summary. The error is a plain `unsupported_value`, told apart by
 * nothing but the message. OpenAI may reword it; a message that does not match
 * reads as `unreachable`.
 */
const verificationWords = /organization must be verified|verify organization/i;

function codeOf(cause: unknown): ProviderErrorCode {
  if (!(cause instanceof APIError)) return ProviderErrorCode.Unreachable;
  if (cause.status === 401) return ProviderErrorCode.CredentialRejected;
  return (
    byName.get(cause.code ?? "") ??
    byName.get(cause.type ?? "") ??
    byStatus.get(cause.status ?? 0) ??
    (verificationWords.test(cause.message) ? ProviderErrorCode.ModelUnavailable : ProviderErrorCode.Unreachable)
  );
}

/** The number `text` holds, or `undefined` for text that is absent, blank or no number. */
function numberIn(text: string | null): number | undefined {
  const value = text?.trim() ? Number(text) : Number.NaN;
  return Number.isFinite(value) ? value : undefined;
}

/**
 * How long the API asks to wait: `Infinity` where it asks for no other call, and
 * `undefined` where it says nothing or, as in a page, its headers cannot be read.
 */
function retryAfterMs(cause: unknown): number | undefined {
  const headers = cause instanceof APIError ? cause.headers : undefined;
  if (!headers) return undefined;
  if (headers.get("x-should-retry") === "false") return Number.POSITIVE_INFINITY;
  const milliseconds = numberIn(headers.get("retry-after-ms"));
  if (milliseconds !== undefined) return milliseconds;
  const wait = headers.get("retry-after");
  const seconds = numberIn(wait);
  if (seconds !== undefined) return seconds * 1000;
  const until = Date.parse(wait ?? "");
  return Number.isNaN(until) ? undefined : Math.max(0, until - Date.now());
}

/**
 * `text` without the credential of `client`, and without anything shaped like a
 * key of OpenAI's, the partly masked form its own messages quote included.
 */
function withoutCredential(text: string, client: OpenAI): string {
  const clean = client.apiKey ? text.replaceAll(client.apiKey, "[credential]") : text;
  return clean.replace(/\bsk-[\w*-]+/g, "[credential]");
}

/** An error the API reported inside an answer it had begun, in the form of one it answers a request with. */
export function reportedError(
  error: OpenAI.Responses.ResponseError | OpenAI.Responses.ResponseErrorEvent | null
): APIError {
  return new APIError(undefined, error ?? undefined, "the response failed", undefined);
}

/** Whatever a call through `client` threw, as the provider failure it is, with no credential in its words. */
export function toProviderError(cause: unknown, client: OpenAI): ProviderError {
  if (cause instanceof ProviderError) return cause;
  const wait = retryAfterMs(cause);
  return new ProviderError(codeOf(cause), {
    detail: withoutCredential(wordsOf(cause), client),
    ...(wait === undefined ? {} : { retryAfterMs: wait }),
  });
}
