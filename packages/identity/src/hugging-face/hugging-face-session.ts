import type { IdentityProvider, Profile, SignInResult, StaySignedIn } from "../contract/identity-provider.js";
import type { SignInEnvironment } from "./environment.js";
import type { SignIn } from "./kept-sign-in.js";
import { signInEntry } from "./kept-sign-in.js";
import type { SignedOut, SignInAnswer } from "./messages.js";
import type { Grant, IdClaims, OneTimeValues, Tokens } from "./oauth.js";
import { createOAuthClient, huggingFaceWebsite } from "./oauth.js";

const providerId = "huggingface";

/** A token with less time left than this is renewed before it is handed out. */
const renewWithinMs = 10 * 60_000;

/**
 * How long after the page gets the focus back an answer may still come before the
 * window counts as left. An answer and the focus arrive together, in either order.
 */
const answerGraceMs = 1_500;

/** A credential to call Hugging Face with, for the person who signed in. */
export interface HuggingFaceToken {
  readonly accessToken: string;
  /** Milliseconds since the Unix epoch. */
  readonly expiresAt: number;
  readonly scopes: readonly string[];
}

/** A person's sign-in with Hugging Face, which an app creates once and shares between all that use it. */
export interface HuggingFaceSession extends IdentityProvider {
  /** Whether a token can be had without the person. */
  state(): "signed-out" | "signed-in" | "expired";
  /** Scopes the sign-in was granted. */
  scopes(): readonly string[];
  /**
   * A token that is good for a while yet, renewed first when it is not. `undefined`
   * when signed out or expired. Rejects when Hugging Face cannot be reached.
   */
  token(): Promise<HuggingFaceToken | undefined>;
  /** Ask for scopes the current sign-in lacks, or sign in with them. Call it directly from a click. */
  request(scopes: readonly string[], signal: AbortSignal): Promise<SignInResult>;
  readonly staySignedIn: StaySignedIn;
}

export interface HuggingFaceSessionOptions {
  /** The app's public client id at Hugging Face. */
  readonly clientId: string;
  /** The full address of the app's own page that calls `returnFromSignIn`, as registered for the client id. */
  readonly redirectUri: string;
  /** What `signIn` asks for. Has to include `openid` and `profile`, which say who signed in. */
  readonly scopes: readonly string[];
  /** The name of the storage entry the sign-in is kept under. */
  readonly storageKey: string;
  /** What "stay signed in" is until the person changes it, and again after a sign-out. Off when omitted. */
  readonly staySignedIn?: boolean;
  readonly environment: SignInEnvironment;
}

/** The sign-in this tab holds. */
interface Held {
  readonly signIn: SignIn;
  /** The text the store keeps it as; absent when the store took none. */
  kept: string | undefined;
}

/** A sign-in whose window is open or whose code is being traded. */
interface Attempt extends OneTimeValues {
  readonly scopes: readonly string[];
  isAnswered: boolean;
  /** Whether the person seems to have left the window without an answer. */
  isLeft: boolean;
  /** Settles the attempt, unless it is over already. */
  end(result: SignInResult): void;
}

function profileOf({ sub, name, preferred_username, picture }: IdClaims): Profile {
  return { providerId, userId: sub, name: name || preferred_username || sub, pictureUrl: picture || undefined };
}

/**
 * Creates the session. It starts with the sign-in the tab or the device kept.
 * How tabs share, renew and end a sign-in is described in the package's README.
 */
export function createHuggingFaceSession(options: HuggingFaceSessionOptions): HuggingFaceSession {
  const { environment, storageKey, scopes: signInScopes, staySignedIn: staysAtFirst = false } = options;
  const client = createOAuthClient(options);
  const entry = signInEntry(storageKey, environment);
  const listeners = new Set<() => void>();

  let held: Held | undefined;
  /** The setting, and so the store a held sign-in is kept in. */
  let stays = staysAtFirst;
  /** The one attempt whose answer still counts. */
  let attempt: Attempt | undefined;
  let renewal: Promise<void> | undefined;

  const ofTab = entry.read("tab");
  const atStart = ofTab ?? entry.read("device");
  if (atStart) {
    held = { signIn: atStart.signIn, kept: atStart.text };
    stays = ofTab === undefined;
  }

  const tellOfChange = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const revoke = (tokens: Tokens | undefined): void => {
    if (tokens) client.revoke(tokens);
  };

  /** Keeps `signIn` where `isForDevice` says, and ends another person's sign-in it takes the place of. */
  const keep = (signIn: SignIn, isForDevice: boolean): string | undefined => {
    const inTheWay = isForDevice ? entry.read("device")?.signIn : undefined;
    const kept = entry.write(isForDevice ? "device" : "tab", signIn);
    if (kept !== undefined && inTheWay?.profile.userId !== signIn.profile.userId) revoke(inTheWay?.tokens);
    return kept;
  };

  const hold = (signIn: SignIn): void => {
    held = { signIn, kept: keep(signIn, stays) };
  };

  const letGo = (): void => {
    held = undefined;
    stays = staysAtFirst;
  };

  /**
   * Takes over what another tab did to a sign-in kept on the device: renewed it,
   * or ended it. Someone else's sign-in there ends this tab's, and is not taken.
   */
  const followDevice = (): void => {
    if (!held || !stays || held.kept === undefined) return;
    const found = entry.read("device");
    if (found?.text === held.kept) return;
    if (found?.signIn.profile.userId === held.signIn.profile.userId) held = { signIn: found.signIn, kept: found.text };
    else letGo();
    tellOfChange();
  };

  /** Forgets the person held here, in both stores, and tells their other tabs. */
  const signPersonOut = ({ signIn }: Held): void => {
    const { userId } = signIn.profile;
    const onDevice = entry.read("device")?.signIn;
    entry.remove("tab");
    revoke(signIn.tokens);
    if (onDevice?.profile.userId === userId) {
      entry.remove("device");
      if (onDevice.tokens?.accessToken !== signIn.tokens?.accessToken) revoke(onDevice.tokens);
    }
    environment.post({ kind: "signed-out", providerId, userId });
  };

  /** Holds what Hugging Face granted. A person it finds in place of another signs that one out. */
  const accept = (grant: Grant, profile: Profile, scopes: readonly string[]): void => {
    if (held && held.signIn.profile.userId !== profile.userId) signPersonOut(held);
    hold({ profile, scopes: grant.scopes ?? scopes, tokens: grant.tokens });
  };

  const takeAnswer = async ({ state, code, error }: SignInAnswer): Promise<void> => {
    const answered = attempt;
    if (!answered || answered.state !== state || answered.isAnswered) return;
    answered.isAnswered = true;
    if (code === undefined) {
      answered.end(error === "access_denied" ? "cancelled" : "failed");
      return;
    }
    const grant = await client.exchange(code, answered.verifier).catch(() => "refused" as const);
    if (grant === "refused") {
      answered.end("failed");
      return;
    }
    if (attempt !== answered || grant.claims?.nonce !== answered.nonce) {
      revoke(grant.tokens);
      answered.end("failed");
      return;
    }
    accept(grant, profileOf(grant.claims), answered.scopes);
    answered.end("signed-in");
    tellOfChange();
  };

  const hearSignOut = (message: SignedOut): void => {
    if (message.providerId !== providerId || held?.signIn.profile.userId !== message.userId) return;
    if (stays && held.kept !== undefined) {
      // The tab that signed out has already emptied the device's entry. One that
      // is full again holds a later sign-in, which this message does not mean.
      followDevice();
      return;
    }
    revoke(held.signIn.tokens);
    entry.remove("tab");
    letGo();
    tellOfChange();
  };

  /** Marks `watched` as left when the focus returns and no answer follows. Returns the function that ends the watch. */
  const watchForLeaving = (watched: Attempt): (() => void) => {
    let callOff = environment.onFocusReturn(() => {
      callOff();
      callOff = environment.after(answerGraceMs, () => {
        if (watched.isAnswered) return;
        watched.isLeft = true;
        tellOfChange();
      });
    });
    return () => callOff();
  };

  const state = (): ReturnType<HuggingFaceSession["state"]> => {
    if (!held) return "signed-out";
    return held.signIn.tokens ? "signed-in" : "expired";
  };

  const request = (scopes: readonly string[], signal: AbortSignal): Promise<SignInResult> => {
    attempt?.end("cancelled");
    if (signal.aborted) return Promise.resolve("cancelled");
    const popup = environment.openPopup();
    if (!popup) return Promise.resolve("failed");
    followDevice();
    // The app still shows whose an expired sign-in is, so only that person comes back unasked.
    const asksForApproval = state() !== "expired";
    return new Promise((resolve) => {
      const cancel = (): void => started.end("cancelled");
      const started: Attempt = {
        ...client.oneTimeValues(),
        scopes,
        isAnswered: false,
        isLeft: false,
        end: (result) => {
          if (attempt !== started) return;
          attempt = undefined;
          signal.removeEventListener("abort", cancel);
          endWatch();
          popup.close();
          resolve(result);
        },
      };
      attempt = started;
      signal.addEventListener("abort", cancel);
      const endWatch = watchForLeaving(started);
      client.authorizeUrl(started, scopes, asksForApproval).then(
        (address) => {
          if (attempt === started) popup.go(address);
        },
        () => started.end("failed")
      );
    });
  };

  const isGoodForAWhile = ({ expiresAt }: Tokens): boolean => expiresAt - environment.now() > renewWithinMs;

  /** Renews the held sign-in, one tab at a time. What came of it counts only if that sign-in still stands. */
  const renew = (): Promise<void> =>
    environment.withLock(storageKey, async () => {
      followDevice();
      const renewed = held;
      const tokens = renewed?.signIn.tokens;
      if (!renewed || !tokens || isGoodForAWhile(tokens)) return;
      const grant = await client.renew(tokens.refreshToken);
      followDevice();
      if (held !== renewed) {
        if (grant !== "refused") revoke(grant.tokens);
        return;
      }
      const { profile, scopes } = renewed.signIn;
      if (grant === "refused") hold({ profile, scopes });
      else accept(grant, grant.claims ? profileOf(grant.claims) : profile, scopes);
      tellOfChange();
    });

  const tokenHeld = (): HuggingFaceToken | undefined => {
    if (!held?.signIn.tokens) return undefined;
    const { accessToken, expiresAt } = held.signIn.tokens;
    return { accessToken, expiresAt, scopes: held.signIn.scopes };
  };

  environment.onMessage((message) => {
    if (message.kind === "answer") void takeAnswer(message);
    else if (message.kind === "signed-out") hearSignOut(message);
  });
  environment.onDeviceStoreChange(storageKey, followDevice);

  return {
    id: providerId,
    displayName: "Hugging Face",
    website: huggingFaceWebsite,
    profile: () => held?.signIn.profile,
    state,
    isWaiting: () => attempt !== undefined && !attempt.isLeft,
    scopes: () => held?.signIn.scopes ?? [],
    token: async () => {
      followDevice();
      if (!held?.signIn.tokens || isGoodForAWhile(held.signIn.tokens)) return tokenHeld();
      const { userId } = held.signIn.profile;
      renewal ??= renew().finally(() => {
        renewal = undefined;
      });
      await renewal;
      // Whoever asked is served as the person they asked for, or not at all.
      return held?.signIn.profile.userId === userId ? tokenHeld() : undefined;
    },
    signIn: (signal) => request(signInScopes, signal),
    request: (scopes, signal) =>
      request([...new Set([...signInScopes, ...(held?.signIn.scopes ?? []), ...scopes])], signal),
    signOut: async () => {
      attempt?.end("cancelled");
      followDevice();
      if (!held) return;
      signPersonOut(held);
      letGo();
      tellOfChange();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    staySignedIn: {
      isOn: () => stays,
      set: (on) => {
        followDevice();
        if (on === stays) return;
        if (held) {
          const kept = keep(held.signIn, on);
          if (kept === undefined) return;
          entry.remove(on ? "tab" : "device");
          held.kept = kept;
        }
        stays = on;
        tellOfChange();
      },
    },
  };
}
