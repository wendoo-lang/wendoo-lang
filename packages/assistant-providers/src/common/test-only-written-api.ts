/** A vendor's streaming API with written answers, for driving the vendor's real SDK. */

/** One server-sent event, as the data it carries. One with a `type` is named for it on the wire. */
export type StreamEvent = { readonly type?: string } & Readonly<Record<string, unknown>>;

/** Answers one request. */
export type Answer = (signal: AbortSignal | null | undefined) => Response | Promise<Response>;

/** A request the API was sent. */
export interface SentRequest {
  readonly url: string;
  readonly headers: Headers;
  /** The body as it went over the wire. */
  readonly body: string;
}

/** A vendor's API as a `fetch`: it answers each request with the next written answer and keeps what was sent. */
export class WrittenApi {
  readonly sent: SentRequest[] = [];
  private readonly answers: Answer[];

  constructor(...answers: readonly Answer[]) {
    this.answers = [...answers];
  }

  readonly fetch: typeof fetch = async (input, init) => {
    this.sent.push({ url: String(input), headers: new Headers(init?.headers), body: String(init?.body) });
    const answer = this.answers.shift();
    if (!answer) throw new Error("a request was made past the last written answer");
    return answer(init?.signal);
  };

  /** The body of request `index`, parsed. */
  body(index: number) {
    return JSON.parse(this.sent[index]!.body);
  }
}

function sse(events: readonly StreamEvent[]): Uint8Array {
  const text = events
    .map((event) => `${event.type === undefined ? "" : `event: ${event.type}\n`}data: ${JSON.stringify(event)}\n\n`)
    .join("");
  return new TextEncoder().encode(text);
}

const streamHeaders = { "content-type": "text/event-stream" };

/** Streams `events` and closes. */
export function streaming(...events: readonly StreamEvent[]): Answer {
  return () => new Response(sse(events), { headers: streamHeaders });
}

/** Streams `events`, then nothing more until the request is aborted, which fails the body as a browser does. */
export function hangingAfter(...events: readonly StreamEvent[]): Answer {
  return (signal) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(sse(events));
          signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
        },
      }),
      { headers: streamHeaders }
    );
}
