import type { TurnEnding } from "@wendoo/assistant-harness";
import { ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider, ProviderLink } from "@wendoo/assistant-providers";
import type { EndingReason, EndingRemedy } from "../conversation/ending-reason";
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

/** The link that adds credit, where the provider names a page for it. */
export function billingRemedy(provider: ModelProvider): EndingRemedy | undefined {
  const url = providerPage(provider, "billing");
  return url === undefined ? undefined : { kind: "link", label: "Add credit", url };
}

/**
 * Why a turn ended as `ending` says and what the person can do about it, or
 * `undefined` where the panel's own words for the ending say enough.
 * `changeKey` takes the person to the key.
 */
export function endingReason(
  ending: TurnEnding,
  provider: ModelProvider,
  changeKey: () => void
): EndingReason | undefined {
  if (ending.kind === "person-took-over") {
    return { code: ending.kind, text: "You changed the brain, so I stopped there.", offersAskAgain: false };
  }
  if (ending.kind !== "failed") return undefined;
  const name = provider.displayName;
  const code = ending.error;
  switch (code) {
    case ProviderErrorCode.CredentialRejected:
      return {
        code,
        text: `${name} did not accept your key, so I stopped there. It may have expired or been disabled.`,
        remedy: { kind: "action", label: "Change key", run: changeKey },
        offersAskAgain: true,
      };
    case ProviderErrorCode.OutOfCredit: {
      const remedy = billingRemedy(provider);
      return {
        code,
        text: `Your ${name} account has no credit left, or has reached its spending limit, so I stopped there.`,
        ...(remedy ? { remedy } : {}),
        offersAskAgain: true,
      };
    }
    case ProviderErrorCode.RateLimited:
      return {
        code,
        text: `Your ${name} account has made too many requests for now, so I stopped there. Wait a minute, then ask again.`,
        offersAskAgain: true,
      };
    case ProviderErrorCode.Overloaded:
      return {
        code,
        text: `${name} is too busy right now, so I stopped there. Wait a minute, then ask again.`,
        offersAskAgain: true,
      };
    case ProviderErrorCode.Unreachable:
      return {
        code,
        text: `I could not reach ${name}, so I stopped there. Check your connection, then ask again.`,
        offersAskAgain: true,
      };
    case ProviderErrorCode.ContextFull:
      return {
        code,
        text: "This conversation has grown too long for me to go on. To start a new one, save your brain and reload the page.",
        offersAskAgain: false,
      };
    case ProviderErrorCode.Refused:
      return { code, text: "I cannot help with that request. Try asking for it another way.", offersAskAgain: false };
    case "tool-failed":
      return { code, text: "I could not reach the brain, so I stopped there.", offersAskAgain: true };
  }
}
