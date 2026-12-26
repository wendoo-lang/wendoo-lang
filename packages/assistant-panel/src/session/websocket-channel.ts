import type { RelayDownstreamMessage } from "@wendoo/assistant-relay";
import { relayDownstreamMessageSchema } from "@wendoo/assistant-relay";
import type { AssistantChannel, AssistantConnect } from "./channel";
import { AssistantSessionClosed, Inbox } from "./inbox";

/** One frame's JSON, or `undefined` when the frame carries none. */
function readFrame(data: unknown): unknown {
  if (typeof data !== "string") return undefined;
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

/**
 * Open relay sessions over browser WebSockets to `url`, the service's session
 * endpoint as the app's own configuration spells it.
 *
 * Each call opens one socket and resolves once that socket is open. It rejects
 * when the socket faults or closes before opening. A frame the relay wire does
 * not admit closes the session, and every `next` still waiting rejects.
 */
export function createWebSocketConnect(url: string): AssistantConnect {
  return () =>
    new Promise<AssistantChannel>((resolve, reject) => {
      const socket = new WebSocket(url);
      const inbox = new Inbox();
      let opened = false;
      let settleClosed: () => void = () => {};
      const closed = new Promise<void>((settle) => {
        settleClosed = settle;
      });

      const channel: AssistantChannel = {
        send: (message) => socket.send(JSON.stringify(message)),
        next: () => inbox.next(),
        close: () => socket.close(),
        closed,
      };

      socket.addEventListener("open", () => {
        opened = true;
        resolve(channel);
      });
      socket.addEventListener("message", (event: MessageEvent) => {
        const parsed = relayDownstreamMessageSchema.safeParse(readFrame(event.data));
        if (!parsed.success) {
          socket.close();
          return;
        }
        inbox.deliver(parsed.data as RelayDownstreamMessage);
      });
      socket.addEventListener("close", () => {
        inbox.close();
        settleClosed();
        if (!opened) reject(new AssistantSessionClosed());
      });
      socket.addEventListener("error", () => {
        inbox.close();
        settleClosed();
        if (!opened) reject(new AssistantSessionClosed());
      });
    });
}
