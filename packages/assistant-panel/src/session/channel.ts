import type { RelayDownstreamMessage, RelayUpstreamMessage } from "@wendoo/assistant-relay";

/**
 * One open relay session, as the machine speaks to it.
 *
 * `next` resolves with the service's messages in the order the service sent
 * them, and rejects once the session has closed.
 */
export interface AssistantChannel {
  send(message: RelayUpstreamMessage): void;
  next(): Promise<RelayDownstreamMessage>;
  close(): void;
  /** Resolves once the session has closed, whether the service dropped it or `close` ended it. Never rejects. */
  readonly closed: Promise<void>;
}

/**
 * Opens a relay session for the brain `brainId` names. The machine holds the
 * channel it resolves with until that channel closes. Rejecting leaves the
 * brain with no session.
 */
export type AssistantConnect = (brainId: string) => Promise<AssistantChannel>;
