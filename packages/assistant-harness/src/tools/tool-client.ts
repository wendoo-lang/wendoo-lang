import type { CatalogView, ProjectView, ToolCallOutcome } from "@wendoo/assistant-bridge";
import type { ToolCall } from "../transport/model-transport.js";

/**
 * How the harness reaches the brain being edited. Every method rejects when the
 * brain cannot be reached, for example because its editor has closed, which
 * ends the turn as `tool-failed`.
 */
export interface ToolClient {
  /** The brain as it stands, as `read_project` reports it. */
  project(signal: AbortSignal): Promise<ProjectView>;
  /** Every tile the brain can be built from, as `read_catalog` reports them. */
  catalog(signal: AbortSignal): Promise<CatalogView>;
  /**
   * Serve one call. A tool that refuses a call says so in the payload. An edit
   * that has begun when `signal` aborts lands whole or not at all, and the
   * answer says which.
   */
  call(call: ToolCall, signal: AbortSignal): Promise<ToolCallOutcome>;
}
