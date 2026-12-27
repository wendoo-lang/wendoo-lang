import { neededContextLength, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider, ProviderConnection, ProviderLink, ServedModel } from "@wendoo/assistant-providers";
import type { AccessOwner, AccessProblem, AccessTrouble, ProviderAccess, ProviderStanding } from "./providers";
import type { ContextAdvice } from "./served-models";

/** The address of the provider's own page for `purpose`, where it names one. */
export function providerPage(provider: ModelProvider, purpose: ProviderLink["purpose"]): string | undefined {
  return provider.guide.links.find((link) => link.purpose === purpose)?.url;
}

/** Who pays for what is asked of the provider of `standing`. */
export function costText({ isShared, listed: { cost, displayName } }: ProviderStanding): string {
  if (cost === "none") return "No charge";
  return isShared ? `Billed to the ${displayName} account the key belongs to` : `Billed to your ${displayName} account`;
}

/** What `access` reaches, where that is more than the provider's name says. */
export function accessText({ connection }: ProviderAccess): string | undefined {
  return connection.kind === "server" ? `${connection.model} at ${connection.address}` : undefined;
}

/** What is wrong with access that worked before, in a word or two. */
export function troubleText(trouble: AccessTrouble, { kind }: ProviderConnection): string {
  if (trouble === "expired") return "Your sign-in has expired.";
  if (trouble === "needs-permission") return "The assistant needs a permission you have not given.";
  if (trouble === "unreachable") return "The server did not give a usable answer.";
  if (kind === "session") return "Your sign-in was refused.";
  return kind === "server" ? "The server refused the token." : "The key was refused.";
}

/** What stands in the way of using the provider of `standing` now; `undefined` where nothing is known to. */
export function hindranceText({ access, listed, trouble }: ProviderStanding): string | undefined {
  if (access) return trouble && troubleText(trouble, access.connection);
  return listed.session && "You are signed out.";
}

/** How long a sign-in lasts that `stays` on the device or not. */
export function signInKeptText(stays: boolean): string {
  return stays ? "You stay signed in until you sign out." : "You are signed out when you close this tab.";
}

/** What the button that signs the person in to the provider of `standing` says. */
export function signInActionText({ access, listed, trouble }: ProviderStanding): string {
  if (trouble === "needs-permission") return `Give permission at ${listed.displayName}`;
  return access ? `Sign in to ${listed.displayName} again` : `Sign in with ${listed.displayName}`;
}

/** How a sign-in the person began stands, where there is anything to say. */
export function signInStandingText({ listed, signIn }: ProviderStanding): string | undefined {
  switch (signIn) {
    case "waiting":
      return `Finish in the ${listed.displayName} window that opened.`;
    case "left":
      return "If you closed the window before you were done, sign in again.";
    case "failed":
      return `Could not sign in with ${listed.displayName}. Your browser may have blocked the window. Try again.`;
    default:
      return undefined;
  }
}

/** How long access that is `remembered` or not is kept. */
export function keptText(remembered: boolean): string {
  return remembered ? "Kept in this browser until you remove it." : "Forgotten when you close this tab.";
}

/** Marks a provider whose access is shared. */
export const sharedLabel = "Shared on this computer";

/** Who can use `what` that stands, given that it is `owner`'s and `remembered` or not. */
export function standingOwnerText(owner: AccessOwner, remembered: boolean, what: "key" | "connection"): string {
  if (owner === "person") return `This ${what} is yours. It is used only while you are signed in.`;
  const users = remembered ? "Everyone who uses this browser" : "Everyone who uses this tab";
  return `This ${what} is shared. ${users} can use it, and removing it removes it for everyone.`;
}

/** Who will be able to use `what` given now, given that it will be `owner`'s and `remembered` or not. */
export function newOwnerText(owner: AccessOwner, remembered: boolean, what: "key" | "connection"): string {
  if (owner === "person") return `This ${what} will be yours, used only while you are signed in.`;
  const users = remembered ? "Anyone who uses this browser" : "Anyone who uses this tab";
  return `${users} can use this ${what}. To keep it to yourself, sign in to the app first.`;
}

/** Said to a person who cannot see it, once `name` can be used. */
export function connectedText(name: string): string {
  return `${name} is connected.`;
}

/** Said to a person who cannot see it, once their access to `name` is gone, and shared access `isLeft` or not. */
export function removedText(name: string, isLeft: boolean): string {
  return isLeft ? `Your access to ${name} is removed. The shared one is ready.` : `${name} is removed.`;
}

/** Said to a person who cannot see it, once the assistant no longer runs on `name`. */
export function stoppedText(name: string): string {
  return `The assistant no longer uses ${name}.`;
}

/** Said to a person who cannot see it, once they have signed out of `name`. */
export function signedOutText(name: string): string {
  return `You are signed out of ${name}.`;
}

/** Why `provider` would not take a key, as the person reads it beside the field. */
export function keyProblemText(problem: AccessProblem, provider: ModelProvider): string {
  const name = provider.displayName;
  switch (problem) {
    case "not-a-key":
      return `That does not look like a key from ${name}. Check that you copied all of it.`;
    case ProviderErrorCode.CredentialRejected:
      return `${name} did not accept this key. It may be incomplete, expired or disabled.`;
    default:
      return `The key could not be checked with ${name}. Check your connection, then try again.`;
  }
}

/** Why the person's server cannot be used, as they read it beside its address. `hasToken` says whether it was sent one. */
export function serverProblemText(problem: AccessProblem, hasToken: boolean): string {
  switch (problem) {
    case "not-an-address":
      return "That is not the address of a server. One looks like http://192.168.1.20:1234.";
    case "permission-denied":
      return "Your browser is set not to let this page reach the server. Allow it in the browser's settings for this site, then try again.";
    case "not-a-model-server":
      return "Something answered at this address, but it is not a model server. Check the address and the port.";
    case "model-missing":
      return "The server does not have this model any more. Find its models again and choose another.";
    case ProviderErrorCode.CredentialRejected:
      return hasToken ? "The server did not accept the token." : "The server requires a token.";
    case ProviderErrorCode.RateLimited:
    case ProviderErrorCode.Overloaded:
      return "The server is busy. Try again in a minute.";
    case ProviderErrorCode.ContextFull:
      return "The model is loaded with too short a context length. Load it again with a longer one.";
    case ProviderErrorCode.Unreachable:
      return "The server could not be used. These are the things to check:";
    default:
      return "The server could not run this model. It may need more memory than there is. Look at what the server says, or choose another model.";
  }
}

/** What the person should know of the context of `model` before they connect to it. */
export function contextAdviceText(advice: ContextAdvice, model: ServedModel): string {
  const needed = neededContextLength.toLocaleString("en-US");
  switch (advice) {
    case "never-enough":
      return `This model takes a context length of ${model.maxContextLength?.toLocaleString("en-US")} at most, and the assistant needs ${needed}. Requests will fail. Choose another model if you can.`;
    case "too-short":
      return `This model is loaded with a context length of ${model.contextLength?.toLocaleString("en-US")}, and the assistant needs ${needed}. Load it again with a longer one, as the guide says.`;
    case "unknown":
      return `The server does not say that this model is loaded. Before you use it, make sure that it loads with a context length of ${needed} or more, as the guide says.`;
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
