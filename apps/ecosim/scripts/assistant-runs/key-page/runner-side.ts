import type { ServerAddress } from "./address-file";
import { readAddress } from "./address-file";
import type { CredentialKind } from "./credentials";
import { credentials } from "./credentials";
import type { AskedCall, PageState } from "./protocol";
import { tokenHeader } from "./protocol";

/** What the page of the server at `at` can do now; `undefined` when no such server answers. */
export async function pageState({ address, token }: ServerAddress): Promise<PageState | undefined> {
  try {
    const answer = await fetch(`${address}/runner/state`, { headers: { [tokenHeader]: token }, redirect: "error" });
    return answer.ok ? ((await answer.json()) as PageState) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A `fetch` whose calls the key page of `resultsDir` makes with the credential of
 * `kind`. It passes on the method, the address and the body, and none of the
 * headers. Throws, in words for the person, when no page holds that credential.
 */
export async function keyPageFetch(resultsDir: string, kind: CredentialKind): Promise<typeof fetch> {
  const { name } = credentials[kind];
  const at = readAddress(resultsDir);
  const state = at && (await pageState(at));
  if (!at || !state) {
    throw new Error(
      `The key page is not running: start \`npm run assistant:key-page\` in another terminal, open the address it prints and paste ${name} there.`
    );
  }
  if (!state.isOpen) {
    throw new Error(
      `The key page is not open: open the address \`npm run assistant:key-page\` printed and paste ${name} there.`
    );
  }
  if (state.holds !== kind) {
    const held = state.holds ? credentials[state.holds].name : "no key";
    throw new Error(`The key page holds ${held}: paste ${name} there, then start again.`);
  }

  return (input, init = {}) => {
    const { body, method = "GET", signal } = init;
    if (body !== undefined && body !== null && typeof body !== "string") throw new Error("only text can be sent");
    const call: AskedCall = { credential: kind, method, url: String(input), ...(body ? { body } : {}) };
    return fetch(`${at.address}/runner/call`, {
      method: "POST",
      headers: { [tokenHeader]: at.token },
      body: JSON.stringify(call),
      redirect: "error",
      ...(signal ? { signal } : {}),
    });
  };
}
