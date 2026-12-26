import { ServerError } from "../contract/model-provider.js";

/**
 * The base of the server a person wrote as `address`, with no slash at its end,
 * for example `http://localhost:1234`. A missing scheme reads as `http`, and the
 * path of the server's API is taken off. Throws a {@link ServerError} for text
 * that names no server.
 */
export function serverBase(address: string): string {
  const written = address.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(written) ? written : `http://${written}`);
  } catch {
    throw new ServerError("not-an-address");
  }
  if (!/^https?:$/.test(url.protocol) || url.username !== "" || url.password !== "") {
    throw new ServerError("not-an-address");
  }
  const path = url.pathname.replace(/\/(api\/)?v1(\/.*)?$/, "").replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

/** Whether the server at `base` is on the computer the page runs on. */
export function isThisComputer(base: string): boolean {
  const { hostname } = new URL(base);
  return /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/.test(hostname);
}

/** Whether the server at `base` is named by a word that only the person's own network knows. */
export function isNetworkName(base: string): boolean {
  return /^[^.:[\]]+$/.test(new URL(base).hostname) && !isThisComputer(base);
}
