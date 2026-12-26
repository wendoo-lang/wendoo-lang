import type { ProviderErrorCode } from "@wendoo/assistant-harness";
import { createTelemetryTracker } from "@wendoo/core/telemetry";

/** How the person sent an ask: typed in the intent box, asked again, or given as an answer to the assistant. */
export type AssistantAskVia = "typed" | "again" | "answer";

/**
 * The usage events of the assistant an app runs in its page, each mapped to the
 * properties it carries. Properties hold machine codes only, never what the
 * person or the assistant said.
 */
export interface AssistantEventProps {
  /** The person sent an ask, once per ask; an empty intent box sends nothing. */
  "assistant.send": { via: AssistantAskVia };
  /** A turn failed, once per turn: the id of the provider it ran on, and why. */
  "assistant.turn.fail": { provider: string; code: ProviderErrorCode | "tool-failed" };
}

/** Report the catalog event `name` with its properties through `provider`. */
export const trackAssistantEvent = createTelemetryTracker<AssistantEventProps>();
