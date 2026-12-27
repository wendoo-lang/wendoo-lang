import type { AnswerHead, CallFailure, Work } from "./protocol";
import { tokenHeader } from "./protocol";

/** What the page shows. */
export interface HolderState {
  /** Whether the page is still connected to the server that opened it. Once it is not, it never is again. */
  readonly connection: "opening" | "open" | "gone";
  readonly holdsKey: boolean;
  /** Calls sent to OpenAI. */
  readonly made: number;
  readonly underWay: number;
  readonly lastFailure?: string;
}

/** Where the page stands. */
export interface HolderSurroundings {
  /** The origin of the page's server. */
  readonly server: string;
  /** The page's own token. */
  readonly token: string;
  readonly fetch: typeof fetch;
  /** Called whenever the state changes. */
  readonly onChange: (state: HolderState) => void;
}

/** Whether `text` has the form of an OpenAI key that serves models. */
export function looksLikeKey(text: string): boolean {
  return /^sk-(?!admin-|ant-)[\w-]{20,}$/.test(text.trim());
}

/** Whether the page makes this call. It makes no other, whatever its server asks. */
export function isAllowed(method: string, url: string): boolean {
  if (method === "POST") return url === "https://api.openai.com/v1/responses";
  return method === "GET" && /^https:\/\/api\.openai\.com\/v1\/models\/\w[\w.-]*$/.test(url);
}

/**
 * Holds a key in memory and makes the calls its server asks for with it. The key
 * goes to OpenAI and nowhere else: what is sent to the server never holds it.
 */
export class KeyHolder {
  private key: string | undefined;
  private connection: HolderState["connection"] = "opening";
  private made = 0;
  private lastFailure: string | undefined;
  private readonly calls = new Map<string, AbortController>();

  constructor(private readonly around: HolderSurroundings) {}

  /** Make the calls the server asks for, until it is gone. The key goes with it. */
  async serve(): Promise<void> {
    try {
      const work = await this.toServer("work", { method: "GET" });
      this.connection = "open";
      this.changed();
      const reader = work.body!.pipeThrough(new TextDecoderStream()).getReader();
      let rest = "";
      for (let read = await reader.read(); !read.done; read = await reader.read()) {
        const lines = (rest + read.value).split("\n");
        rest = lines.pop()!;
        for (const line of lines) this.take(JSON.parse(line) as Work);
      }
    } catch {
      // The server is gone, which is all there is to know.
    }
    this.connection = "gone";
    this.drop();
  }

  /** Hold `text` as the key. Returns `false`, holding what it held, when it cannot be one. */
  async give(text: string): Promise<boolean> {
    if (this.connection !== "open" || !looksLikeKey(text)) return false;
    this.key = text.trim();
    this.lastFailure = undefined;
    this.changed();
    await this.tell("key", { holds: true });
    return true;
  }

  /** Forget the key and stop every call under way. */
  async forget(): Promise<void> {
    this.drop();
    await this.tell("key", { holds: false });
  }

  private drop(): void {
    this.key = undefined;
    for (const call of this.calls.values()) call.abort();
    this.changed();
  }

  private take(work: Work): void {
    if (work.kind === "abort") this.calls.get(work.id)?.abort();
    else void this.call(work);
  }

  private async call({ body, id, method, url }: Extract<Work, { kind: "call" }>): Promise<void> {
    const stop = new AbortController();
    try {
      if (!isAllowed(method, url)) throw new Error(`The page was asked to call ${method} ${url}, and refused.`);
      const { key } = this;
      if (key === undefined) throw new Error("The page was asked to make a call while it held no key.");
      this.calls.set(id, stop);
      this.made++;
      this.changed();
      const asked = this.around.fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body }),
        signal: stop.signal,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      });
      await this.passOn(id, await orSay("OpenAI could not be reached", asked), key);
    } catch (cause) {
      const words = this.withoutKey(wordsOf(cause));
      if (!stop.signal.aborted) this.failed(words);
      await this.tell(`fail?call=${id}`, { words } satisfies CallFailure);
    } finally {
      stop.abort();
      this.calls.delete(id);
      this.changed();
    }
  }

  /** Hand `answer` to the server, each piece once the one before it has arrived. */
  private async passOn(id: string, answer: Response, key: string): Promise<void> {
    const head: AnswerHead = { status: answer.status, contentType: answer.headers.get("content-type") ?? "" };
    await this.toServer(`head?call=${id}`, { body: JSON.stringify(head) });
    let sent = 0;
    const send = (piece: BodyInit): Promise<Response> =>
      this.toServer(`piece?call=${id}&at=${sent++}`, { body: piece });
    if (!answer.ok) {
      // An error can quote the key it was sent, in whole or in part.
      const words = withoutKey(await orSay("OpenAI's answer broke off", answer.text()), key);
      this.failed(`OpenAI answered ${answer.status}: ${messageIn(words)}`);
      await send(words);
    } else if (answer.body) {
      const reader = answer.body.getReader();
      const next = () => orSay("OpenAI's answer broke off", reader.read());
      for (let read = await next(); !read.done; read = await next()) await send(read.value);
    }
    await this.toServer(`end?call=${id}&pieces=${sent}`);
  }

  /** Post to the server, which may be gone. */
  private async tell(path: string, message?: object): Promise<void> {
    if (this.connection !== "open") return;
    await this.toServer(path, message ? { body: JSON.stringify(message) } : {}).catch(() => {});
  }

  private async toServer(path: string, init: RequestInit = {}): Promise<Response> {
    const { fetch, server, token } = this.around;
    const asked = fetch(`${server}/page/${path}`, {
      method: "POST",
      ...init,
      headers: { [tokenHeader]: token },
      cache: "no-store",
    });
    const answer = await orSay("The page could not reach its server", asked);
    if (!answer.ok) throw new Error("The runner no longer waits for the call.");
    return answer;
  }

  private failed(words: string): void {
    this.lastFailure = this.withoutKey(words);
    this.changed();
  }

  private withoutKey(text: string): string {
    return this.key === undefined ? text : withoutKey(text, this.key);
  }

  private changed(): void {
    this.around.onChange({
      connection: this.connection,
      holdsKey: this.key !== undefined,
      made: this.made,
      underWay: this.calls.size,
      ...(this.lastFailure === undefined ? {} : { lastFailure: this.lastFailure }),
    });
  }
}

function wordsOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** What `asked` resolves with. A browser's own words for a broken connection do not say to where, so `what` goes before them. */
async function orSay<T>(what: string, asked: Promise<T>): Promise<T> {
  try {
    return await asked;
  } catch (cause) {
    throw new Error(`${what}: ${wordsOf(cause)}`);
  }
}

/** `text` without `key`, and without anything shaped like a key, the partly masked form OpenAI quotes included. */
function withoutKey(text: string, key: string): string {
  return text
    .split(key)
    .join("[key]")
    .replace(/\bsk-[\w*-]+/g, "[key]");
}

/** The message of an error in OpenAI's form, or all of `body` when it is in another. */
function messageIn(body: string): string {
  try {
    const message: unknown = JSON.parse(body).error.message;
    return typeof message === "string" ? message : body;
  } catch {
    return body;
  }
}
