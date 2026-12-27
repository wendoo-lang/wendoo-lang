import type { CurrentIdentity } from "@wendoo/identity";
import { createCurrentIdentity } from "@wendoo/identity";
import type { HuggingFaceSession, SignInEnvironment } from "@wendoo/identity/hugging-face";
import { createHuggingFaceSession } from "@wendoo/identity/hugging-face";
import { name as simName } from "../../package.json";
import type { SignInControl } from "./sign-in-control";
import { createSignInControl } from "./sign-in-control";

/** Who is signed in to this app, and what it takes to sign in. */
export interface AppIdentity {
  readonly current: CurrentIdentity;
  /** The person's Hugging Face sign-in, the one way to sign in to this app. */
  readonly huggingFace: HuggingFaceSession;
  readonly signInControl: SignInControl;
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
  const huggingFace = createHuggingFaceSession({
    clientId,
    redirectUri: new URL("/sign-in.html", origin).href,
    scopes: ["openid", "profile", "inference-api"],
    storageKey: `${simName}:sign-in:huggingface`,
    environment: environment(),
  });
  const current = createCurrentIdentity([huggingFace]);
  return { current, huggingFace, signInControl: createSignInControl(current, [huggingFace]) };
}
