import { openSignInChannel } from "./channel.js";
import type { SignInAnswer } from "./messages.js";

/** The answer in the query of the address a sign-in window came back to, or `undefined` when it holds none. */
export function signInAnswerIn(query: string): SignInAnswer | undefined {
  const fields = new URLSearchParams(query);
  const state = fields.get("state");
  const code = fields.get("code") ?? undefined;
  const error = fields.get("error") ?? undefined;
  if (state === null || (code === undefined && error === undefined)) return undefined;
  return { kind: "answer", state, code, error };
}

/**
 * Hands the answer a sign-in window came back with to the tab that waits for it,
 * and closes the window. Call it from the page at the session's `redirectUri`.
 *
 * @returns Whether the address held an answer. When it did, the window stays
 *   open only where the browser does not let the page close it.
 */
export function returnFromSignIn(): boolean {
  const answer = signInAnswerIn(window.location.search);
  if (!answer) return false;
  openSignInChannel().postMessage(answer);
  window.close();
  return true;
}
