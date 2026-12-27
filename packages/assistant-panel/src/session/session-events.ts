import type { ConversationTurnFailureCode, RelayRefusalCode } from "@wendoo/assistant-relay";
import { createTelemetryTracker } from "@wendoo/core/telemetry";

/**
 * What a brain's session failing carries as its code: the failure the turn it
 * failed in was cut short by (`disconnected` for a turn that ended normally
 * with its session gone), the code the service refused the session with, or
 * `unavailable` for an open that reached no service or heard no answer in time.
 */
export type AssistantSessionFailCode = ConversationTurnFailureCode | RelayRefusalCode | "unavailable";

/** The usage events a session with a service reports, each mapped to the properties it carries. */
export interface AssistantSessionEventProps {
  /** A brain's session stood failed, once each time it comes to stand there. */
  "assistant.session.fail": { code: AssistantSessionFailCode };
}

/** Report the catalog event `name` with its properties through `provider`. */
export const trackSessionEvent = createTelemetryTracker<AssistantSessionEventProps>();
