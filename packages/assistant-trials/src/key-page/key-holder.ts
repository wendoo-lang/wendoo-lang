import type { CredentialKind } from "./credentials";
import { credentials, kindOf, withoutCredential } from "./credentials";
import type { AnswerHead, CallFailure, HeldNote, Work } from "./protocol";
import { tokenHeader } from "./protocol";

/** What the page shows. */
export interface HolderState {
  /** Whether the page is still connected to the server that opened it. Once it is not, it never is again. */
  readonly connection: "opening" | "open" | "gone";
  /** Whose credential the page holds. Absent when it holds none. */
  readonly holds?: CredentialKind;
  /** Calls sent with it. */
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

/** A credential and whose it is, which decides where it may go. */
interface Held {
  readonly kind: CredentialKind;
  readonly key: string;
}

/**
 * Holds one credential in memory and makes the calls its server asks for with
 * it. It goes to the addresses {@link credentials} allows its kind and nowhere
 * else, whatever the server asks: what is sent to the server never holds it.
 */
export class KeyHolder {
  private held: Held | undefined;
  private connection: HolderState["connection"] = "opening";
  private made = 0;
  private lastFailure: string | undefined;
  private readonly calls = new Map<string, AbortController>();

  constructor(private readonly around: HolderSurroundings) {}

  /** Make the calls the server asks for, until it is gone. The credential goes with it. */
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

  /** Hold `text` in place of what is held. Returns `false`, changing nothing, when it is no credential of a known kind. */
  async give(text: string): Promise<boolean> {
    const kind = kindOf(text);
    if (this.connection !== "open" || !kind) return false;
    this.held = { kind, key: text.trim() };
    this.lastFailure = undefined;
    this.changed();
    await this.tell("key", { holds: kind } satisfies HeldNote);
    return true;
  }

  /** Forget the credential and stop every call under way. */
  async forget(): Promise<void> {
    this.drop();
    await this.tell("key", {} satisfies HeldNote);
  }

  private drop(): void {
    this.held = undefined;
    for (const call of this.calls.values()) call.abort();
    this.changed();
  }

  private take(work: Work): void {
    if (work.kind === "abort") this.calls.get(work.id)?.abort();
    else void this.call(work);
  }

  private async call({ body, id, method, url }: Extract<Work, { kind: "call" }>): Promise<void> {
    const stop = new AbortController();
    const { held } = this;
    try {
      if (!held) throw new Error("The page was asked to make a call while it held no key.");
      const { allows, headers, name, vendor } = credentials[held.kind];
      if (!allows(method, url)) {
        throw new Error(`The page was asked to call ${method} ${url} with ${name}, and refused.`);
      }
      this.calls.set(id, stop);
      this.made++;
      this.changed();
      const asked = this.around.fetch(url, {
        method,
        headers: {
          ...headers,
          authorization: `Bearer ${held.key}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body }),
        signal: stop.signal,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      });
      await this.passOn(id, await orSay(`${vendor} could not be reached`, asked), held);
    } catch (cause) {
      const words = withoutCredential(wordsOf(cause), held?.key);
      if (!stop.signal.aborted) this.failed(words);
      await this.tell(`fail?call=${id}`, { words } satisfies CallFailure);
    } finally {
      stop.abort();
      this.calls.delete(id);
      this.changed();
    }
  }

  /** Hand `answer` to the server line by line, each piece once the one before it has arrived. */
  private async passOn(id: string, answer: Response, { key, kind }: Held): Promise<void> {
    const { vendor } = credentials[kind];
    const head: AnswerHead = { status: answer.status, contentType: answer.headers.get("content-type") ?? "" };
    await this.toServer(`head?call=${id}`, { body: JSON.stringify(head) });
    let sent = 0;
    const send = (piece: BodyInit): Promise<Response> =>
      this.toServer(`piece?call=${id}&at=${sent++}`, { body: piece });
    if (!answer.ok) {
      // An error can quote the key it was sent, in whole or in part.
      const words = withoutCredential(await orSay(`${vendor}'s answer broke off`, answer.text()), key);
      this.failed(`${vendor} answered ${answer.status}: ${messageIn(words)}`);
      await send(words);
    } else if (answer.body) {
      const reader = answer.body.pipeThrough(new TextDecoderStream("utf-8", { ignoreBOM: true })).getReader();
      const next = () => orSay(`${vendor}'s answer broke off`, reader.read());
      let rest = "";
      for (let read = await next(); !read.done; read = await next()) {
        // Only in a whole line is a quoted key sure to be found.
        const text = rest + read.value;
        const end = text.lastIndexOf("\n") + 1;
        rest = text.slice(end);
        if (end > 0) await send(text.slice(0, end).split(key).join("[key]"));
      }
      if (rest) await send(rest.split(key).join("[key]"));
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
    this.lastFailure = words;
    this.changed();
  }

  private changed(): void {
    this.around.onChange({
      connection: this.connection,
      ...(this.held ? { holds: this.held.kind } : {}),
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

/** The message of an error, which Hugging Face may give as a plain string, or all of `body` when it is in no known form. */
function messageIn(body: string): string {
  try {
    const { error } = JSON.parse(body);
    const message: unknown = typeof error === "string" ? error : error.message;
    return typeof message === "string" ? message : body;
  } catch {
    return body;
  }
}
