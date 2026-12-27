/**
 * The key page over its real server and its real script, with written answers in
 * the vendors' place. The script's `fetch` keeps what goes to the server and
 * hands what goes to a vendor to the test, so nothing leaves this computer.
 */

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { resultsFolder } from "../test-only-results-folder";
import type { HolderState } from "./key-holder";
import { KeyHolder } from "./key-holder";
import { startKeyPage } from "./server";

/** Answers a call the page makes to a vendor. */
export type Outside = (url: string, init: RequestInit) => Response | Promise<Response>;

/** Resolves once `isSo`. */
export const until = async (isSo: () => boolean): Promise<void> => {
  while (!isSo()) await new Promise((resolve) => setTimeout(resolve, 1));
};

/** A server, and what opens pages on it that reach `outside` in place of the vendors. */
export async function stand(context: TestContext, outside: Outside = () => assert.fail("a vendor was called")) {
  const resultsDir = resultsFolder(context);
  const server = await startKeyPage(resultsDir);
  context.after(() => server.stop());
  const { hash, origin } = new URL(server.pageAddress);

  /** Everything the page sent to the server: addresses, headers and bodies. */
  const toServer: string[] = [];
  const toOutside: { readonly url: string; readonly init: RequestInit }[] = [];
  const openPage = async () => {
    const leaving = new AbortController();
    let state: HolderState | undefined;
    const holder = new KeyHolder({
      server: origin,
      token: hash.slice(1),
      onChange: (next) => {
        state = next;
      },
      fetch: async (input, init = {}) => {
        const url = String(input);
        if (url.startsWith("https:")) {
          toOutside.push({ url, init });
          return outside(url, init);
        }
        const body = init.body instanceof Uint8Array ? Buffer.from(init.body).toString() : String(init.body);
        toServer.push([url, JSON.stringify(init.headers), body].join("\n"));
        return fetch(url, { ...init, signal: leaving.signal });
      },
    });
    const served = holder.serve();
    await until(() => state?.connection === "open");
    return { holder, served, state: () => state!, close: () => leaving.abort() };
  };
  return { origin, pageToken: hash.slice(1), resultsDir, server, toOutside, toServer, openPage };
}

/** An answer that never comes, though its call can be aborted. */
export const never = (init: RequestInit): Promise<never> =>
  new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))));

/** An answer that streams `pieces`, and then stays open until its call is aborted unless `ends`. */
export function streamed(pieces: readonly Uint8Array[], init: RequestInit, ends: boolean): Response {
  return new Response(
    new ReadableStream({
      start: (controller) => {
        for (const piece of pieces) controller.enqueue(piece);
        if (ends) controller.close();
        else init.signal!.addEventListener("abort", () => controller.error(new Error("aborted")));
      },
    }),
    { headers: { "content-type": "text/event-stream" } }
  );
}
