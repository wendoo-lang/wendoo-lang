import type { Profile, SignInResult } from "../contract/identity-provider.js";
import type { HuggingFaceSession } from "../hugging-face/hugging-face-session.js";

/** What a sign-in with a fake identity comes to: the person who signs in, how it ends without one, or no answer. */
export type FakeSignIn = Pick<Profile, "userId" | "name" | "pictureUrl"> | "cancelled" | "failed" | "no-answer";

/**
 * A sign-in with no provider behind it, for tests and for trying a screen. Call
 * its extra members to put what uses it in the state it is to be seen in.
 */
export interface FakeIdentity extends HuggingFaceSession {
  /** Decides the sign-in that waits, if one does, and every one from here on. */
  answerWith(answer: FakeSignIn): void;
  /** Leave the window of the sign-in that waits: it is no longer to be shown, and can still be answered. */
  leaveWindow(): void;
  /** Refuse to renew the sign-in: the profile stays, and there is no token. */
  expire(): void;
}

/** Creates a fake identity, signed out, on which sign-ins get no answer until `answerWith` is called. */
export function createFakeIdentity({
  id = "fake",
  displayName = "Fake",
  website = "https://fake.test",
} = {}): FakeIdentity {
  const listeners = new Set<() => void>();
  let answer: FakeSignIn = "no-answer";
  let profile: Profile | undefined;
  let scopes: readonly string[] = [];
  let hasToken = false;
  let stays = false;
  /** Ends the sign-in that waits: with `answer` when it is answered, else as cancelled. */
  let endWait: ((isAnswered: boolean) => void) | undefined;
  let isLeft = false;

  const change = (apply: () => void): void => {
    apply();
    for (const listener of [...listeners]) listener();
  };

  const request = async (asked: readonly string[], signal: AbortSignal): Promise<SignInResult> => {
    endWait?.(false);
    if (signal.aborted) return "cancelled";
    if (answer === "no-answer") {
      isLeft = false;
      const isAnswered = await new Promise<boolean>((resolve) => {
        const end = (isAnswered: boolean): void => {
          if (endWait === end) endWait = undefined;
          resolve(isAnswered);
        };
        endWait = end;
        signal.addEventListener("abort", () => end(false), { once: true });
      });
      if (!isAnswered || answer === "no-answer") return "cancelled";
    }
    if (typeof answer === "string") return answer;
    const person = answer;
    change(() => {
      profile = { providerId: id, ...person };
      scopes = asked;
      hasToken = true;
    });
    return "signed-in";
  };

  return {
    id,
    displayName,
    website,
    profile: () => profile,
    state: () => (profile === undefined ? "signed-out" : hasToken ? "signed-in" : "expired"),
    scopes: () => scopes,
    token: async () =>
      hasToken ? { accessToken: "fake-token", expiresAt: Number.MAX_SAFE_INTEGER, scopes } : undefined,
    signIn: (signal) => request(["openid", "profile"], signal),
    request: (asked, signal) => request([...new Set([...scopes, ...asked])], signal),
    isWaiting: () => endWait !== undefined && !isLeft,
    signOut: async () => {
      endWait?.(false);
      change(() => {
        profile = undefined;
        scopes = [];
        hasToken = false;
      });
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    staySignedIn: {
      isOn: () => stays,
      set: (on) =>
        change(() => {
          stays = on;
        }),
    },
    answerWith: (next) => {
      answer = next;
      if (next !== "no-answer") endWait?.(true);
    },
    leaveWindow: () =>
      change(() => {
        isLeft = true;
      }),
    expire: () =>
      change(() => {
        hasToken = false;
      }),
  };
}
