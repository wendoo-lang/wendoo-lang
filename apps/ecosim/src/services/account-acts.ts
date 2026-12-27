import type { SignInResult } from "@wendoo/identity";
import type { HuggingFaceSession } from "@wendoo/identity/hugging-face";

/** What a person did about their account in this tab: they signed in to the app, or out of it. */
export type AccountAct = "sign-in" | "sign-out";

/** A session that tells what is done through it. */
export interface WatchedSession {
  /** The session. What a person does about their account has to be done through this object, not the one it was made of. */
  readonly session: HuggingFaceSession;
  /** Calls `listener` after each {@link AccountAct}. Returns the function that ends the calls. */
  onAccountAct(listener: (act: AccountAct) => void): () => void;
}

/**
 * Watches what is asked of `session`. A sign-in is told where the person was not
 * signed in, or somebody else was; one that only adds a permission is not. What
 * the session does by itself, or follows from another tab, is not asked of it and
 * is not told.
 */
export function watchAccountActs(session: HuggingFaceSession): WatchedSession {
  const listeners = new Set<(act: AccountAct) => void>();
  const tell = (act: AccountAct): void => {
    for (const listener of [...listeners]) listener(act);
  };
  const signingIn = async (begin: () => Promise<SignInResult>): Promise<SignInResult> => {
    const before = session.state() === "signed-in" ? session.profile()?.userId : undefined;
    const result = await begin();
    if (result === "signed-in" && session.profile()?.userId !== before) tell("sign-in");
    return result;
  };
  return {
    session: {
      ...session,
      signIn: (signal) => signingIn(() => session.signIn(signal)),
      request: (scopes, signal) => signingIn(() => session.request(scopes, signal)),
      signOut: async () => {
        const wasSignedIn = session.profile() !== undefined;
        await session.signOut();
        if (wasSignedIn) tell("sign-out");
      },
    },
    onAccountAct: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
