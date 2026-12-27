import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import { APIError } from "openai/core/error";
import { wordsOf } from "../common/cause-words.js";
import { retryAfterMs } from "../common/retry-after.js";

/** Causes the router names in an error's `metadata.error_type`. */
const byType: ReadonlyMap<unknown, ProviderErrorCode> = new Map([
  ["authentication", ProviderErrorCode.CredentialRejected],
  ["permission_denied", ProviderErrorCode.CredentialRejected],
  ["payment_required", ProviderErrorCode.OutOfCredit],
  ["token_limit_exceeded", ProviderErrorCode.OutOfCredit],
  ["rate_limit_exceeded", ProviderErrorCode.RateLimited],
  ["provider_overloaded", ProviderErrorCode.Overloaded],
  ["provider_unavailable", ProviderErrorCode.Overloaded],
  ["context_length_exceeded", ProviderErrorCode.ContextFull],
  ["payload_too_large", ProviderErrorCode.ContextFull],
  ["string_too_long", ProviderErrorCode.ContextFull],
  ["content_policy_violation", ProviderErrorCode.Refused],
  ["refusal", ProviderErrorCode.Refused],
  ["not_found", ProviderErrorCode.ModelUnavailable],
]);

/** Causes that nothing but the words of an error tells from others of its status. */
const byWords: readonly (readonly [number, RegExp, ProviderErrorCode])[] = [
  [400, /context (length|window)/i, ProviderErrorCode.ContextFull],
  // No company that serves the model does what the request uses.
  [503, /routing requirements/i, ProviderErrorCode.ModelUnavailable],
];

const byStatus: ReadonlyMap<number, ProviderErrorCode> = new Map([
  [401, ProviderErrorCode.CredentialRejected],
  // What Hugging Face answers a token that lacks the permission to call models.
  [403, ProviderErrorCode.CredentialRejected],
  [402, ProviderErrorCode.OutOfCredit],
  [404, ProviderErrorCode.ModelUnavailable],
  [413, ProviderErrorCode.ContextFull],
  [429, ProviderErrorCode.RateLimited],
  [502, ProviderErrorCode.Overloaded],
  [503, ProviderErrorCode.Overloaded],
]);

/** The router's own code for a model that is not served by the company named, or by any the person allows. */
const modelNotSupported = "model_not_supported";

/** The `metadata.error_type` of an error's body, which may be a plain string. */
function errorTypeIn(body: unknown): unknown {
  return (body as { metadata?: { error_type?: unknown } | null } | undefined)?.metadata?.error_type;
}

/** The status of `cause`. An error reported inside an answer has it in its code alone. */
function statusOf(cause: APIError): number {
  return cause.status ?? Number(cause.code);
}

function codeOf(cause: unknown): ProviderErrorCode {
  if (!(cause instanceof APIError)) return ProviderErrorCode.Unreachable;
  if (cause.code === modelNotSupported) return ProviderErrorCode.ModelUnavailable;
  const status = statusOf(cause);
  return (
    byType.get(errorTypeIn(cause.error)) ??
    byWords.find(([of, words]) => of === status && words.test(cause.message))?.[2] ??
    byStatus.get(status) ??
    ProviderErrorCode.Unreachable
  );
}

const companyFailures: ReadonlySet<ProviderErrorCode> = new Set([
  ProviderErrorCode.RateLimited,
  ProviderErrorCode.Overloaded,
  ProviderErrorCode.ModelUnavailable,
]);

/** Whether `cause` says that the company asked could not serve the call, which another may. */
export function isOfCompany(cause: unknown): boolean {
  if (!(cause instanceof APIError)) return false;
  const code = codeOf(cause);
  return companyFailures.has(code) || (code === ProviderErrorCode.Unreachable && statusOf(cause) >= 500);
}

/** `text` without `token`, and without anything shaped like a token of Hugging Face's. */
function withoutToken(text: string, token: string | undefined): string {
  const clean = token ? text.replaceAll(token, "[credential]") : text;
  return clean.replace(/\bhf_[\w.*-]+/g, "[credential]");
}

/** An error the router reported inside an answer it had begun, in the form of one it answers a request with. */
export function reportedError(error: object | undefined): APIError {
  return new APIError(undefined, error, "the answer failed", undefined);
}

/** Whatever a call made with `token` threw, as the provider failure it is, with no token in its words. */
export function toProviderError(cause: unknown, token: string | undefined): ProviderError {
  if (cause instanceof ProviderError) return cause;
  const wait = cause instanceof APIError ? retryAfterMs(cause.headers) : undefined;
  return new ProviderError(codeOf(cause), {
    detail: withoutToken(wordsOf(cause), token),
    ...(wait === undefined ? {} : { retryAfterMs: wait }),
  });
}
