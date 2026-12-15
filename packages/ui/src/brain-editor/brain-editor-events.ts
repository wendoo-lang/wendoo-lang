import { createTelemetryTracker } from "@wendoo/core/telemetry";

/**
 * The usage events the brain editor reports through the provider its host's
 * `BrainEditorConfig` names as `telemetry`, each mapped to the properties it
 * carries. Properties hold counts only, never brain contents.
 */
export interface BrainEditorEventProps {
  /**
   * A burst of edits ended: a minute passed with no counted change, the page
   * was hidden, or the editor closed. `userEdits` and `toolEdits` count the
   * history entries the user and the assistant's tool calls added (a batch
   * counts once), and `undos` the entries either of them took back.
   */
  "brain.edits": { userEdits: number; toolEdits: number; undos: number };
}

/** Report the catalog event `name` with its properties through `provider`. */
export const trackBrainEditorEvent = createTelemetryTracker<BrainEditorEventProps>();
