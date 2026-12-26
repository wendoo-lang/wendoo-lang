import type { TurnEnding } from "@wendoo/assistant-harness";
import { ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider } from "@wendoo/assistant-providers";
import type { PageLink } from "../setup/words";
import { billingLink } from "../setup/words";

/** Something the person can do about a turn that ended: follow a link, or press a button. */
export type EndingRemedy =
  | ({ readonly kind: "link" } & PageLink)
  | { readonly kind: "action"; readonly label: string; readonly run: () => void };

/** Why a turn ended before its final message, and what the person can do about it. */
export interface EndingReason {
  /** Names the reason; stable, and never shown. */
  readonly code: string;
  /** Display wording for the person. */
  readonly text: string;
  readonly remedy?: EndingRemedy;
  /** Whether asking the same thing again can go better. */
  readonly offersAskAgain: boolean;
}

/** The ways out of an ending that the panel itself carries out. */
export interface EndingRemedies {
  /** Take the person to their key. */
  readonly changeKey: () => void;
  /** Begin a new conversation, keeping the request for the box. */
  readonly startOver: () => void;
}

/** Why a turn on `provider` ended as `ending` says, and what the person can do about it. */
export function endingReason(
  ending: Exclude<TurnEnding, { kind: "finished" }>,
  provider: ModelProvider,
  remedies: EndingRemedies
): EndingReason {
  switch (ending.kind) {
    case "stopped":
      return { code: ending.kind, text: "I stopped there.", offersAskAgain: false };
    case "person-took-over":
      return { code: ending.kind, text: "You changed the brain, so I stopped there.", offersAskAgain: false };
    case "gave-up":
      return {
        code: ending.kind,
        text: "I could not finish that one. Try again, or ask for a smaller part of it.",
        offersAskAgain: true,
      };
    case "failed":
      return failureReason(ending.error, provider, remedies);
  }
}

/** Why a turn on `provider` failed as `code`, and what the person can do about it. */
function failureReason(
  code: ProviderErrorCode | "tool-failed",
  provider: ModelProvider,
  remedies: EndingRemedies
): EndingReason {
  const name = provider.displayName;
  switch (code) {
    case ProviderErrorCode.CredentialRejected:
      return {
        code,
        text: `${name} did not accept your key, so I stopped there. It may have expired or been disabled.`,
        remedy: { kind: "action", label: "Change key", run: remedies.changeKey },
        offersAskAgain: true,
      };
    case ProviderErrorCode.OutOfCredit: {
      const link = billingLink(provider);
      return {
        code,
        text: `Your ${name} account has no credit left, or has reached its spending limit, so I stopped there.`,
        ...(link ? { remedy: { kind: "link", ...link } } : {}),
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
        text: "This conversation has grown too long for me to go on. Start a new one to carry on with the brain as it is.",
        remedy: { kind: "action", label: "New conversation", run: remedies.startOver },
        offersAskAgain: false,
      };
    case ProviderErrorCode.Refused:
      return { code, text: "I cannot help with that request. Try asking for it another way.", offersAskAgain: false };
    case "tool-failed":
      return { code, text: "I could not reach the brain, so I stopped there.", offersAskAgain: true };
  }
}
