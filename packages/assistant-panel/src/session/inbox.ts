import type { RelayDownstreamMessage } from "@wendoo/assistant-relay";

/** Raised by {@link Inbox.next} once the session the inbox reads for has closed. */
export class AssistantSessionClosed extends Error {
  constructor() {
    super("the assistant session is closed");
    this.name = "AssistantSessionClosed";
  }
}

/** Downstream messages delivered but not yet read, and the reader waiting on them. */
export class Inbox {
  private readonly delivered: RelayDownstreamMessage[] = [];
  private readonly waiting: ((message: RelayDownstreamMessage) => void)[] = [];
  private readonly failing: ((reason: unknown) => void)[] = [];
  private closed = false;

  deliver(message: RelayDownstreamMessage): void {
    const waiter = this.waiting.shift();
    this.failing.shift();
    if (waiter) waiter(message);
    else this.delivered.push(message);
  }

  /** The next message, in the order it arrived. Rejects once the inbox is closed and drained. */
  next(): Promise<RelayDownstreamMessage> {
    const held = this.delivered.shift();
    if (held) return Promise.resolve(held);
    if (this.closed) return Promise.reject(new AssistantSessionClosed());
    return new Promise<RelayDownstreamMessage>((resolve, reject) => {
      this.waiting.push(resolve);
      this.failing.push(reject);
    });
  }

  close(): void {
    this.closed = true;
    this.waiting.length = 0;
    for (const reject of this.failing.splice(0)) reject(new AssistantSessionClosed());
  }
}
