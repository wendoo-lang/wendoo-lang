import {
  type Anthropic,
  APIError,
  AuthenticationError,
  ContentTooLargeError,
  CredentialsError,
  OverloadedError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
  ServiceUnavailableError,
} from "@anthropic-ai/sdk";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import { wordsOf } from "../common/cause-words.js";

/** Causes the API names with a code of their own. Each is narrower than the error's `type`. */
const byErrorCode: ReadonlyMap<string, ProviderErrorCode> = new Map([
  ["enforced_spend_limit_reached", ProviderErrorCode.OutOfCredit],
  ["contract_spend_limit_reached", ProviderErrorCode.OutOfCredit],
  ["organization_on_hold", ProviderErrorCode.CredentialRejected],
]);

const byType: ReadonlyMap<string, ProviderErrorCode> = new Map([
  ["authentication_error", ProviderErrorCode.CredentialRejected],
  ["permission_error", ProviderErrorCode.CredentialRejected],
  ["billing_error", ProviderErrorCode.OutOfCredit],
  ["rate_limit_error", ProviderErrorCode.RateLimited],
  ["overloaded_error", ProviderErrorCode.Overloaded],
  ["request_too_large", ProviderErrorCode.ContextFull],
]);

/** For an answer with no `type`, such as one a gateway before the API gives. */
const byClass = [
  [AuthenticationError, ProviderErrorCode.CredentialRejected],
  [PermissionDeniedError, ProviderErrorCode.CredentialRejected],
  [PaymentRequiredError, ProviderErrorCode.OutOfCredit],
  [RateLimitError, ProviderErrorCode.RateLimited],
  [OverloadedError, ProviderErrorCode.Overloaded],
  [ServiceUnavailableError, ProviderErrorCode.Overloaded],
  [ContentTooLargeError, ProviderErrorCode.ContextFull],
] as const;

/**
 * Causes the API reports as a plain `invalid_request_error`, told apart by
 * nothing but the message. Anthropic may reword these; a message that matches
 * none of them reads as `unreachable`.
 */
const byInvalidRequestMessage: readonly (readonly [RegExp, ProviderErrorCode])[] = [
  [/prompt is too long/i, ProviderErrorCode.ContextFull],
  [/credit balance is too low/i, ProviderErrorCode.OutOfCredit],
  [/reached your specified (workspace )?API usage limits/i, ProviderErrorCode.OutOfCredit],
];

/** What the API says of a model it does not serve to the account: `model:` and the id. */
const modelWords = /\bmodel\b/i;

function codeOf(cause: unknown): ProviderErrorCode {
  if (cause instanceof CredentialsError) return ProviderErrorCode.CredentialRejected;
  if (!(cause instanceof APIError)) return ProviderErrorCode.Unreachable;
  const known =
    byErrorCode.get(cause.errorCode ?? "") ??
    byType.get(cause.type ?? "") ??
    byClass.find(([errorClass]) => cause instanceof errorClass)?.[1];
  if (known) return known;
  if (cause.type === "not_found_error" && modelWords.test(cause.apiMessage ?? "")) {
    return ProviderErrorCode.ModelUnavailable;
  }
  if (cause.type === "invalid_request_error") {
    const message = cause.apiMessage ?? "";
    const told = byInvalidRequestMessage.find(([pattern]) => pattern.test(message));
    if (told) return told[1];
  }
  return ProviderErrorCode.Unreachable;
}

/** The time a `retry-after` header names, which the API gives in seconds. */
function retryAfterMs(cause: unknown): number | undefined {
  const header = cause instanceof APIError ? cause.headers?.get("retry-after") : undefined;
  const seconds = header ? Number(header) : Number.NaN;
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

/**
 * `text` without the credential of `client`: the one it was given, whatever its
 * form, and anything shaped like one of Anthropic's, which covers a credential
 * the SDK looked up itself.
 */
function withoutCredential(text: string, client: Anthropic): string {
  let clean = text;
  for (const secret of [client.apiKey, client.authToken]) if (secret) clean = clean.replaceAll(secret, "[credential]");
  return clean.replace(/sk-ant-[\w-]+/g, "[credential]");
}

/** Whatever a call through `client` threw, as the provider failure it is, with no credential in its words. */
export function toProviderError(cause: unknown, client: Anthropic): ProviderError {
  if (cause instanceof ProviderError) return cause;
  const wait = retryAfterMs(cause);
  return new ProviderError(codeOf(cause), {
    detail: withoutCredential(wordsOf(cause), client),
    ...(wait === undefined ? {} : { retryAfterMs: wait }),
  });
}
