import type { ProviderErrorCode } from "@wendoo/assistant-harness";
import { createTelemetryTracker } from "@wendoo/core/telemetry";
import type { AccessProblem } from "./setup/providers";

/** Why access given in the assistant was not taken: what is wrong with it, or that a sign-in begun there failed. */
export type AccessFailure = Exclude<AccessProblem, "not-a-key" | "not-an-address"> | "sign-in-failed";

/**
 * The usage events of the assistant an app runs in its page, each mapped to the
 * properties it carries. Properties hold machine codes only, never what the
 * person or the assistant said. A provider is named by its id.
 */
export interface AssistantEventProps {
  /** Another provider came into use by what the person did in this tab. */
  "assistant.provider.select": { provider: string };
  /** Access the person gave in the assistant was not taken, or a sign-in begun there failed. */
  "assistant.provider.fail": { provider: string; code: AccessFailure };
  /** A request of the person's went to the provider in use, once per request. A session with a service names none. */
  "assistant.send": { provider: string } | undefined;
  /** A turn failed, once per turn: the provider it ran on, and why. */
  "assistant.turn.fail": { provider: string; code: ProviderErrorCode | "tool-failed" };
}

/** Report the catalog event `name` with its properties through `provider`. */
export const trackAssistantEvent = createTelemetryTracker<AssistantEventProps>();
