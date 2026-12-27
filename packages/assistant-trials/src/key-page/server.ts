import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer, text } from "node:stream/consumers";
import ts from "typescript";
import { readAddress, removeAddress, writeAddress } from "./address-file";
import type { CredentialKind } from "./credentials";
import type { AnswerHead, AskedCall, CallFailure, HeldNote, PageState, Work } from "./protocol";
import { tokenHeader } from "./protocol";
import { pageState } from "./runner-side";

/** A key page being served. */
export interface KeyPageServer {
  /** What the person opens. It carries the page's token, in the part a browser sends to no server. */
  readonly pageAddress: string;
  /** Break off every call, take the address file away and stop. */
  stop(): Promise<void>;
}

const securityHeaders = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.anthropic.com/v1/messages " +
    "https://api.anthropic.com/v1/models/ https://api.openai.com https://router.huggingface.co/v1/chat/completions; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
} as const;

const sourceOf = (file: string): string => readFileSync(new URL(file, import.meta.url), "utf8");

/** A module of the page as a browser runs it. */
function script(file: string): { readonly type: string; readonly content: string } {
  const compilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext };
  return {
    type: "text/javascript; charset=utf-8",
    content: ts.transpileModule(sourceOf(file), { compilerOptions }).outputText,
  };
}

/** What anyone who reaches the server may read, by path. A module stands at the path the others import it by. */
function assetsOfThePage(): ReadonlyMap<string, { readonly type: string; readonly content: string }> {
  return new Map([
    ["/", { type: "text/html; charset=utf-8", content: sourceOf("page.html") }],
    ["/page.css", { type: "text/css; charset=utf-8", content: sourceOf("page.css") }],
    ["/page", script("page.ts")],
    ["/key-holder", script("key-holder.ts")],
    ["/credentials", script("credentials.ts")],
    ["/protocol", script("protocol.ts")],
  ]);
}

function isToken(given: string | string[] | undefined, token: string): boolean {
  const [a, b] = [Buffer.from(String(given)), Buffer.from(token)];
  return a.length === b.length && timingSafeEqual(a, b);
}

function finish(response: ServerResponse, status: number, body?: object): void {
  response.writeHead(status, body ? { "content-type": "application/json" } : {});
  response.end(body && JSON.stringify(body));
}

/** Hands the runner's calls to the page and the page's answers to the runner. One page at a time serves, the one opened last. */
class Relay {
  private page?: ServerResponse;
  private holds?: CredentialKind;
  /** The runner's requests that wait for an answer, each with the number of pieces it got. */
  private readonly calls = new Map<string, { readonly answer: ServerResponse; pieces: number }>();

  get state(): PageState {
    return { isOpen: this.page !== undefined, ...(this.holds ? { holds: this.holds } : {}) };
  }

  /** Take `response` as the way to the page, until it closes. */
  open(response: ServerResponse): void {
    const before = this.page;
    this.breakOff();
    this.page = response;
    this.holds = undefined;
    before?.destroy();
    response.on("close", () => {
      if (this.page !== response) return;
      this.page = undefined;
      this.holds = undefined;
      this.breakOff();
    });
    response.writeHead(200, { "content-type": "application/x-ndjson" });
    response.flushHeaders();
  }

  /** Note whose credential the page holds. Without one no call can go on. */
  noteKey({ holds }: HeldNote): void {
    this.holds = holds;
    if (!holds) this.breakOff();
  }

  /** Have the page make `call` and `answer` the runner. */
  ask({ credential, ...call }: AskedCall, answer: ServerResponse): void {
    if (answer.destroyed) return;
    if (this.holds !== credential) {
      // In the vendors' own form, so that the runner reads it as the refusal it is: no call was made.
      const message = "The key page does not hold the key this call needs.";
      finish(answer, 401, { error: { message, code: "no_key_held" } });
      return;
    }
    const id = randomUUID();
    this.calls.set(id, { answer, pieces: 0 });
    answer.on("close", () => {
      if (this.calls.delete(id)) this.tell({ kind: "abort", id });
    });
    this.tell({ kind: "call", id, ...call });
  }

  begin(id: string, { contentType, status }: AnswerHead): boolean {
    const call = this.calls.get(id);
    call?.answer.writeHead(status, { "content-type": contentType });
    call?.answer.flushHeaders();
    return call !== undefined;
  }

  /** Pass on piece number `at`. An answer with a piece missing is broken off. */
  pass(id: string, at: number, piece: Uint8Array): boolean {
    const call = this.calls.get(id);
    if (!call) return false;
    if (at !== call.pieces) {
      this.fail(id);
      return false;
    }
    call.pieces++;
    call.answer.write(piece);
    return true;
  }

  end(id: string, pieces: number): boolean {
    const call = this.calls.get(id);
    if (!call) return false;
    if (pieces !== call.pieces) {
      this.fail(id);
      return false;
    }
    this.calls.delete(id);
    call.answer.end();
    return true;
  }

  /**
   * Fail call `id`: with the page's `words` while its answer has not begun, and
   * otherwise by breaking the runner's connection, as a lost network would. The
   * call may have reached the model, so the status is one that no vendor turns a
   * call away with.
   */
  fail(id: string, words?: string): boolean {
    const call = this.calls.get(id);
    this.calls.delete(id);
    if (call && words !== undefined && !call.answer.headersSent) {
      finish(call.answer, 500, { error: { message: words, code: "page_call_failed" } });
    } else {
      call?.answer.destroy();
    }
    return call !== undefined;
  }

  /** Break off every call. */
  breakOff(): void {
    for (const id of [...this.calls.keys()]) this.fail(id);
  }

  private tell(work: Work): void {
    this.page?.write(`${JSON.stringify(work)}\n`);
  }
}

/**
 * Serve the key page on this computer alone, and leave its address in
 * `resultsDir` for the runner. Throws when another server left its own there and
 * still answers.
 */
export async function startKeyPage(resultsDir: string, port = 0): Promise<KeyPageServer> {
  const standing = readAddress(resultsDir);
  if (standing && (await pageState(standing))) {
    throw new Error("A key page is being served already. Use that one, or stop it with Ctrl-C first.");
  }
  removeAddress(resultsDir);

  const assets = assetsOfThePage();
  const pageToken = randomBytes(32).toString("base64url");
  const runnerToken = randomBytes(32).toString("base64url");
  const relay = new Relay();

  const servePage = async (
    what: string,
    query: URLSearchParams,
    request: IncomingMessage,
    response: ServerResponse
  ) => {
    const id = query.get("call") ?? "";
    const body = await buffer(request);
    const told = (): unknown => JSON.parse(body.toString("utf8"));
    const isKnown = (known: boolean): void => finish(response, known ? 204 : 410);
    switch (`${request.method} ${what}`) {
      case "GET work":
        return relay.open(response);
      case "POST key":
        relay.noteKey(told() as HeldNote);
        return finish(response, 204);
      case "POST head":
        return isKnown(relay.begin(id, told() as AnswerHead));
      case "POST piece":
        return isKnown(relay.pass(id, Number(query.get("at")), body));
      case "POST end":
        return isKnown(relay.end(id, Number(query.get("pieces"))));
      case "POST fail":
        return isKnown(relay.fail(id, (told() as CallFailure).words));
      default:
        return finish(response, 404);
    }
  };

  const serveRunner = async (what: string, request: IncomingMessage, response: ServerResponse) => {
    if (request.method === "GET" && what === "state") return finish(response, 200, relay.state);
    if (request.method === "POST" && what === "call") {
      return relay.ask(JSON.parse(await text(request)) as AskedCall, response);
    }
    return finish(response, 404);
  };

  let host = "";
  const serve = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    for (const [name, value] of Object.entries(securityHeaders)) response.setHeader(name, value);
    // A page of another site whose name leads here sends its own name.
    if (request.headers.host !== host) return finish(response, 403);
    const { pathname, searchParams } = new URL(request.url ?? "/", `http://${host}`);
    const asset = request.method === "GET" ? assets.get(pathname) : undefined;
    if (asset) {
      response.writeHead(200, { "content-type": asset.type });
      response.end(asset.content);
      return;
    }
    const [, who, what = ""] = pathname.split("/");
    const given = request.headers[tokenHeader];
    if (who === "page" && isToken(given, pageToken)) return servePage(what, searchParams, request, response);
    if (who === "runner" && isToken(given, runnerToken)) return serveRunner(what, request, response);
    return finish(response, 403);
  };

  const server = createServer((request, response) => {
    // A request that cannot be read, or whose sender left, gets no answer.
    serve(request, response).catch(() => response.destroy());
  });
  // Its clients keep their connections as long as they like, so none is closed as one of them reuses it.
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const close = async (): Promise<void> => {
    relay.breakOff();
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  };
  try {
    writeAddress(resultsDir, { address: `http://${host}`, token: runnerToken });
  } catch (cause) {
    await close();
    throw cause;
  }
  return {
    pageAddress: `http://${host}/#${pageToken}`,
    stop: () => {
      removeAddress(resultsDir);
      return close();
    },
  };
}
