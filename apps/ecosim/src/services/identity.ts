import type { StorageSignIn } from "@wendoo/assistant-panel";
import type { CurrentIdentity, Profile } from "@wendoo/identity";
import { createCurrentIdentity } from "@wendoo/identity";
import type { HuggingFaceSession, SignInEnvironment } from "@wendoo/identity/hugging-face";
import { createHuggingFaceSession } from "@wendoo/identity/hugging-face";
import { name as simName } from "../../package.json";
import type { WatchedSession } from "./account-acts";
import { watchAccountActs } from "./account-acts";
import type { SignInControl } from "./sign-in-control";
import { createSignInControl } from "./sign-in-control";

/** Who is signed in to this app, and what it takes to sign in. */
export interface AppIdentity {
  readonly current: CurrentIdentity;
  /** The person's Hugging Face sign-in, the one way to sign in to this app. */
  readonly huggingFace: HuggingFaceSession;
  readonly signInControl: SignInControl;
  /** Calls the listener each time the person signs in or out in this tab, from wherever in the app. */
  readonly onAccountAct: WatchedSession["onAccountAct"];
}

/** Names a person by their provider and their id there, the same for as long as it is the same person. */
export function personOf(profile: Profile | undefined): string | undefined {
  return profile && `${profile.providerId}:${profile.userId}`;
}

/**
 * The app's sign-in as the assistant's storage reads it: the person who is the identity `current`, named
 * by their provider and their id there.
 */
export function storageSignIn(current: Pick<CurrentIdentity, "profile" | "subscribe">): StorageSignIn {
  return { person: () => personOf(current.profile()), subscribe: (listener) => current.subscribe(listener) };
}

/**
 * Calls `onLeave`, with the person who left, each time the person who is the identity `current` is so no
 * more: they signed out, or somebody else signed in. Returns the function that
 * ends the watch.
 */
export function watchForLeaving(current: CurrentIdentity, onLeave: (left: Profile) => void): () => void {
  let profile = current.profile();
  return current.subscribe(() => {
    const before = profile;
    profile = current.profile();
    if (before && personOf(before) !== personOf(profile)) onLeave(before);
  });
}

/**
 * Creates the app's identity, or `undefined` without a `clientId`, when the app
 * offers no sign-in. `origin` is the address the app is served from.
 */
export function createAppIdentity(
  clientId: string | undefined,
  origin: string,
  environment: () => SignInEnvironment
): AppIdentity | undefined {
  if (clientId === undefined) return undefined;
  const { session: huggingFace, onAccountAct } = watchAccountActs(
    createHuggingFaceSession({
      clientId,
      redirectUri: new URL("/sign-in.html", origin).href,
      scopes: ["openid", "profile", "inference-api"],
      storageKey: `${simName}:sign-in:huggingface`,
      environment: environment(),
    })
  );
  const current = createCurrentIdentity([huggingFace]);
  return { current, huggingFace, signInControl: createSignInControl(current, [huggingFace]), onAccountAct };
}
