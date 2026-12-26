import { ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider, ProviderLink } from "@wendoo/assistant-providers";
import type { KeyProblem } from "./provider-access";

/** The address of the provider's own page for `purpose`, where it names one. */
export function providerPage(provider: ModelProvider, purpose: ProviderLink["purpose"]): string | undefined {
  return provider.guide.links.find((link) => link.purpose === purpose)?.url;
}

/** Why `provider` would not take a key, as the person reads it beside the field. */
export function keyProblemText(problem: KeyProblem, provider: ModelProvider): string {
  const name = provider.displayName;
  switch (problem) {
    case "not-a-key":
      return `That does not look like a key from ${name}. Check that you copied all of it.`;
    case ProviderErrorCode.CredentialRejected:
      return `${name} did not accept this key. It may be incomplete, expired or disabled.`;
    case ProviderErrorCode.OutOfCredit:
      return "The account this key belongs to has no credit left, or has reached its spending limit.";
    case ProviderErrorCode.RateLimited:
    case ProviderErrorCode.Overloaded:
      return `${name} is too busy to check the key right now. Try again in a minute.`;
    case ProviderErrorCode.Unreachable:
    case ProviderErrorCode.ContextFull:
    case ProviderErrorCode.Refused:
      return `The key could not be checked with ${name}. Check your connection, then try again.`;
  }
}

/** A page of the provider's the person can be sent to. */
export interface PageLink {
  readonly label: string;
  readonly url: string;
}

/** The link that adds credit, where the provider names a page for it. */
export function billingLink(provider: ModelProvider): PageLink | undefined {
  const url = providerPage(provider, "billing");
  return url === undefined ? undefined : { label: "Add credit", url };
}
