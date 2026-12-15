import type { ConversationTurnFailureCode, RelayRefusalCode } from "@wendoo/assistant-relay";
import { createTelemetryTracker } from "@wendoo/core/telemetry";

/** How the person sent an ask: typed in the intent box, asked again, or given as an answer to the assistant. */
export type AssistantAskVia = "typed" | "again" | "answer";

/**
 * What a brain's session failing carries as its code: the failure the turn it
 * failed in was cut short by (`disconnected` for a turn that ended normally
 * with its session gone), the code the service refused the session with, or
 * `unavailable` for an open that reached no service or heard no answer in time.
 */
export type AssistantSessionFailCode = ConversationTurnFailureCode | RelayRefusalCode | "unavailable";

/**
 * The usage events this package reports through the provider its host hands
 * the `AssistantProvider`, each mapped to the properties it carries.
 * Properties hold machine codes only, never what the person or the assistant
 * said.
 */
export interface AssistantEventProps {
  /** The person sent an ask, once per ask; an empty intent box sends nothing. */
  "assistant.send": { via: AssistantAskVia };
  /** A brain's session stood failed, once each time it comes to stand there. */
  "assistant.session.fail": { code: AssistantSessionFailCode };
}

/** Report the catalog event `name` with its properties through `provider`. */
export const trackAssistantEvent = createTelemetryTracker<AssistantEventProps>();
