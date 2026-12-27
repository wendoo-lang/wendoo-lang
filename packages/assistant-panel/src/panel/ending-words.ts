import type { TurnEnding } from "@wendoo/assistant-harness";
import { ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider } from "@wendoo/assistant-providers";
import type { ListedProvider } from "../setup/providers";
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

/** The provider a turn ran on. */
export interface TurnProvider {
  readonly listed: ListedProvider;
  /** Its code; absent when that did not load. */
  readonly provider?: ModelProvider | undefined;
}

/** The ways out of an ending that the panel itself carries out. */
export interface EndingRemedies {
  /** Take the person to their access to the provider the turn ran on. */
  readonly manage: () => void;
  /** Take the person to the choice of a provider. */
  readonly chooseProvider: () => void;
  /** Begin a new conversation, keeping the request for the box. */
  readonly startOver: () => void;
}

/** Why a turn that ran `on` a provider ended as `ending` says, and what the person can do about it. */
export function endingReason(
  ending: Exclude<TurnEnding, { kind: "finished" }>,
  on: TurnProvider | undefined,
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
      return (
        (on?.provider?.access.kind === "server" && serverFailureReason(ending.error, remedies)) ||
        failureReason(ending.error, on, remedies)
      );
  }
}

/** Why a turn on the person's own server failed as `code`, for the failures that read differently there. */
function serverFailureReason(
  code: ProviderErrorCode | "tool-failed",
  { manage, startOver }: EndingRemedies
): EndingReason | undefined {
  switch (code) {
    case ProviderErrorCode.CredentialRejected:
      return {
        code,
        text: "Your model server refused the token, so I stopped there.",
        remedy: { kind: "action", label: "Check the connection", run: manage },
        offersAskAgain: true,
      };
    case ProviderErrorCode.Unreachable:
      return {
        code,
        text: "Your model server did not give an answer I could use, so I stopped there.",
        remedy: { kind: "action", label: "Check the connection", run: manage },
        offersAskAgain: true,
      };
    case ProviderErrorCode.ContextFull:
      return {
        code,
        text: "This no longer fits the context length your model is loaded with. Start a new conversation, or load the model again with a longer one.",
        remedy: { kind: "action", label: "New conversation", run: startOver },
        offersAskAgain: false,
      };
    default:
      return undefined;
  }
}

/** Why a turn that ran `on` a provider failed as `code`, and what the person can do about it. */
function failureReason(
  code: ProviderErrorCode | "tool-failed",
  on: TurnProvider | undefined,
  remedies: EndingRemedies
): EndingReason {
  const name = on?.listed.displayName ?? "the provider";
  switch (code) {
    case ProviderErrorCode.CredentialRejected:
      if (on?.listed.session) {
        return {
          code,
          text: `${name} needs you to sign in again, so I stopped there.`,
          remedy: { kind: "action", label: "Sign in again", run: remedies.manage },
          offersAskAgain: true,
        };
      }
      return on
        ? {
            code,
            text: `${name} did not accept your key, so I stopped there. It may have expired or been disabled.`,
            remedy: { kind: "action", label: "Change key", run: remedies.manage },
            offersAskAgain: true,
          }
        : {
            code,
            text: "I have no provider to run on, so I could not start.",
            remedy: { kind: "action", label: "Choose a provider", run: remedies.chooseProvider },
            offersAskAgain: true,
          };
    case ProviderErrorCode.ModelUnavailable:
      return {
        code,
        text: `Your ${name} account cannot use the model I run on, so I stopped there. Check the account's settings at ${name}, or use another provider.`,
        remedy: { kind: "action", label: "Choose a provider", run: remedies.chooseProvider },
        offersAskAgain: true,
      };
    case ProviderErrorCode.OutOfCredit: {
      const link = on?.provider && billingLink(on.provider);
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
