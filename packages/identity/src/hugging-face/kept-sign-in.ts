import type { Profile } from "../contract/identity-provider.js";
import type { SignInEnvironment, SignInStore } from "./environment.js";
import type { Tokens } from "./oauth.js";

/** A sign-in as the session holds it and a store keeps it. */
export interface SignIn {
  readonly profile: Profile;
  readonly scopes: readonly string[];
  /** Absent once Hugging Face has refused to renew the sign-in. */
  readonly tokens?: Tokens;
}

/** Where a sign-in is kept: for every tab until sign-out, or for this tab until it closes. */
export type Place = "device" | "tab";

/** A sign-in with the text a store keeps it as. Equal texts are the same sign-in. */
export interface KeptSignIn {
  readonly signIn: SignIn;
  readonly text: string;
}

/**
 * The entry a sign-in is kept under in each store. A store the browser refuses,
 * or one holding anything but a sign-in, reads as empty.
 */
export interface SignInEntry {
  read(place: Place): KeptSignIn | undefined;
  /** Returns the text now kept, or `undefined` when the store took none. */
  write(place: Place, signIn: SignIn): string | undefined;
  remove(place: Place): void;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** The sign-in `text` holds. Throws, or returns `undefined`, when it holds none. */
function signInOf(text: string): SignIn | undefined {
  const { profile, scopes, tokens } = JSON.parse(text);
  const isProfile = isText(profile.providerId) && isText(profile.userId) && isText(profile.name);
  const isPicture = profile.pictureUrl === undefined || isText(profile.pictureUrl);
  const areScopes = Array.isArray(scopes) && scopes.every(isText);
  const areTokens =
    tokens === undefined ||
    (isText(tokens.accessToken) && isText(tokens.refreshToken) && typeof tokens.expiresAt === "number");
  return isProfile && isPicture && areScopes && areTokens ? { profile, scopes, tokens } : undefined;
}

/** Creates the access to the entry `key` of both stores. */
export function signInEntry(
  key: string,
  { deviceStore, tabStore }: Pick<SignInEnvironment, "deviceStore" | "tabStore">
): SignInEntry {
  const inStore = <T>(place: Place, use: (store: SignInStore) => T): T | undefined => {
    try {
      return use(place === "device" ? deviceStore() : tabStore());
    } catch {
      return undefined;
    }
  };
  return {
    read: (place) =>
      inStore(place, (store) => {
        const text = store.getItem(key);
        const signIn = text === null ? undefined : signInOf(text);
        return text !== null && signIn ? { signIn, text } : undefined;
      }),
    write: (place, signIn) =>
      inStore(place, (store) => {
        const text = JSON.stringify(signIn);
        store.setItem(key, text);
        return text;
      }),
    remove: (place) => inStore(place, (store) => store.removeItem(key)),
  };
}
