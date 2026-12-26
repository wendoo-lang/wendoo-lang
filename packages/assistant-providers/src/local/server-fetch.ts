import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import { ServerError } from "../contract/model-provider.js";
import { isNetworkName, isThisComputer } from "./address.js";

/** The part of the browser's `navigator.permissions` that is read. */
export interface PermissionReader {
  query(descriptor: { readonly name: string }): Promise<{ readonly state: string }>;
}

/** The page a server is asked from. */
export interface ServerSurroundings {
  /** Sends every request. Defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
  /** Where the browser says what the person decided. Absent outside a page. */
  readonly permissions?: PermissionReader | undefined;
  /** The page's own origin, for example `https://example.com`. */
  readonly origin: string;
}

/** The headers a server is sent beside its token. Ollama answers a page that sends any other with a refusal. */
const passedHeaders = ["accept", "content-type"] as const;

/**
 * A `fetch` for the server at `base`. It sends `token` as the only credential,
 * whatever headers it is given, and follows no redirect.
 */
export function serverFetch(base: string, token: string | undefined, around: ServerSurroundings): typeof fetch {
  const send = around.fetch ?? fetch;
  // An https page may call such a name over http only once it says where the name leads.
  const isUpgrade = around.origin.startsWith("https:") && base.startsWith("http:") && isNetworkName(base);
  const target = isUpgrade ? { targetAddressSpace: "local" } : {};
  return (input, init) => {
    const given = new Headers(init?.headers);
    const headers = new Headers(token ? { authorization: `Bearer ${token}` } : {});
    for (const name of passedHeaders) {
      const value = given.get(name);
      if (value !== null) headers.set(name, value);
    }
    return send(input, { ...init, ...target, headers, redirect: "error" });
  };
}

/** Whether the person told the browser not to let the page reach the server at `base`. */
async function isDenied(base: string, permissions: PermissionReader | undefined): Promise<boolean> {
  try {
    const answer = await permissions?.query({ name: isThisComputer(base) ? "loopback-network" : "local-network" });
    return answer?.state === "denied";
  } catch {
    // A browser that asks no such permission does not know the name.
    return false;
  }
}

/** Why nothing answered at `base`, as closely as the browser tells. */
export async function noAnswer(base: string, { permissions }: ServerSurroundings): Promise<ProviderError> {
  if (await isDenied(base, permissions)) return new ServerError("permission-denied");
  return new ProviderError(ProviderErrorCode.Unreachable, { detail: "nothing answered" });
}
