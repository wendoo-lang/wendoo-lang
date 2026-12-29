import { BrainChangeKind, type BrainCommandHistory, BrainEditOrigin } from "@wendoo/core/brain/model";
import type { TelemetryProvider } from "@wendoo/core/telemetry";
import { trackBrainEditorEvent } from "./brain-editor-events";

/** How long, in milliseconds, a burst of edits stays open with no counted change before it is reported. */
export const kEditBurstIdleMs = 60_000;

/** Where the edit batcher hears that the page is going out of view. */
export interface PageHideSource {
  /** Call `listener` each time the page is hidden or unloaded. Returns the unsubscribe. */
  onHidden(listener: () => void): () => void;
}

/** Options for {@link createEditTelemetryBatcher}. */
export interface EditTelemetryBatcherOptions {
  /** Where the page going out of view is heard from; the document and the window when absent. */
  readonly page?: PageHideSource;
}

/**
 * The page going out of view as the document's `visibilitychange` to hidden
 * and the window's `pagehide` report it. A host holding neither never reports.
 */
function documentPageHideSource(): PageHideSource {
  const doc = typeof document === "undefined" ? undefined : document;
  const win = typeof window === "undefined" ? undefined : window;
  return {
    onHidden(listener) {
      const onVisibilityChange = (): void => {
        if (doc?.visibilityState === "hidden") listener();
      };
      doc?.addEventListener("visibilitychange", onVisibilityChange);
      win?.addEventListener("pagehide", listener);
      return () => {
        doc?.removeEventListener("visibilitychange", onVisibilityChange);
        win?.removeEventListener("pagehide", listener);
      };
    },
  };
}

/**
 * Count the edits made through `history` in bursts and report each burst as
 * one `brain.edits` event through `telemetry`. A burst counts each command the
 * user or a tool call runs (a batch once, as it closes) and each undo either of
 * them runs; editor-origin changes, redos, clears and discarded batches count
 * nothing. It is reported when {@link kEditBurstIdleMs} pass with no counted
 * change, when the page is hidden, or on dispose; one counting nothing is not.
 *
 * @returns The dispose, which reports the burst standing and stops listening.
 */
export function createEditTelemetryBatcher(
  history: BrainCommandHistory,
  telemetry: TelemetryProvider,
  options: EditTelemetryBatcherOptions = {}
): () => void {
  let userEdits = 0;
  let toolEdits = 0;
  let undos = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const flush = (): void => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = undefined;
    if (userEdits === 0 && toolEdits === 0 && undos === 0) return;
    const props = { userEdits, toolEdits, undos };
    userEdits = 0;
    toolEdits = 0;
    undos = 0;
    trackBrainEditorEvent(telemetry, "brain.edits", props);
  };

  const stopListening = history.onChange((origin, kind) => {
    if (origin === BrainEditOrigin.Editor || history.isBatchOpen()) return;
    if (kind === BrainChangeKind.Execute) {
      if (origin === BrainEditOrigin.Person) userEdits++;
      else toolEdits++;
    } else if (kind === BrainChangeKind.Undo) {
      undos++;
    } else {
      return;
    }
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = setTimeout(flush, kEditBurstIdleMs);
  });
  const stopHearingPage = (options.page ?? documentPageHideSource()).onHidden(flush);

  return () => {
    stopListening();
    stopHearingPage();
    flush();
  };
}
