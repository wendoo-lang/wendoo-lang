/**
 * Pins how the edit batcher turns a command history's changes into
 * `brain.edits` bursts: what counts, what ends a burst, and what dispose
 * leaves behind.
 *
 * Exercised against a real command history, with node:test's mock timers
 * standing in for the idle timer and a fake page standing in for the document.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import type { BrainCommand } from "@wendoo/core/brain/model";
import { BrainCommandHistory, BrainEditOrigin } from "@wendoo/core/brain/model";
import type { TelemetryProps, TelemetryProvider } from "@wendoo/core/telemetry";
import { createEditTelemetryBatcher, kEditBurstIdleMs, type PageHideSource } from "./edit-telemetry";

/** The smallest command: it changes nothing it is run against. */
function command(): BrainCommand {
  return { execute() {}, undo() {}, getDescription: () => "edit" };
}

/** A provider recording every event it is handed. */
function recordingProvider(): TelemetryProvider & { events: { event: string; props?: TelemetryProps }[] } {
  const events: { event: string; props?: TelemetryProps }[] = [];
  return {
    events,
    track(event, props) {
      events.push({ event, props });
    },
  };
}

/** A page the test hides at will, counting the listeners standing on it. */
function fakePage(): PageHideSource & { hide(): void; listening(): number } {
  const listeners = new Set<() => void>();
  return {
    onHidden(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hide() {
      for (const listener of listeners) listener();
    },
    listening: () => listeners.size,
  };
}

/** The `brain.edits` event carrying the counts given. */
function burst(userEdits: number, toolEdits: number, undos: number) {
  return { event: "brain.edits", props: { userEdits, toolEdits, undos } };
}

describe("the edit telemetry batcher", () => {
  let history: BrainCommandHistory;
  let provider: ReturnType<typeof recordingProvider>;
  let page: ReturnType<typeof fakePage>;

  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout"] });
    history = new BrainCommandHistory();
    provider = recordingProvider();
    page = fakePage();
  });

  afterEach(() => {
    mock.timers.reset();
  });

  test("reports the user's and the tools' edits as one event once the burst goes idle", () => {
    createEditTelemetryBatcher(history, provider, { page });

    history.executeCommand(command());
    history.runAs(BrainEditOrigin.Tool, () => history.executeCommand(command()));
    history.executeCommand(command());
    mock.timers.tick(kEditBurstIdleMs - 1);
    assert.deepEqual(provider.events, []);

    mock.timers.tick(1);
    assert.deepEqual(provider.events, [burst(2, 1, 0)]);
  });

  test("counts nothing the editor itself does", () => {
    const dispose = createEditTelemetryBatcher(history, provider, { page });

    history.runAs(BrainEditOrigin.Editor, () => {
      history.executeCommand(command());
      history.undo();
      history.clear();
    });
    mock.timers.tick(kEditBurstIdleMs);
    dispose();

    assert.deepEqual(provider.events, []);
  });

  test("counts an undo by the user or a tool", () => {
    createEditTelemetryBatcher(history, provider, { page });

    history.executeCommand(command());
    history.executeCommand(command());
    history.undo();
    history.runAs(BrainEditOrigin.Tool, () => history.undo());
    mock.timers.tick(kEditBurstIdleMs);

    assert.deepEqual(provider.events, [burst(2, 0, 2)]);
  });

  test("counts nothing for a redo or a clear, which neither start nor extend a burst", () => {
    createEditTelemetryBatcher(history, provider, { page });
    history.executeCommand(command());
    history.undo();
    mock.timers.tick(kEditBurstIdleMs - 1);

    history.redo();
    history.clear();
    mock.timers.tick(1);
    assert.deepEqual(provider.events, [burst(1, 0, 1)]);

    history.executeCommand(command());
    history.undo();
    mock.timers.tick(kEditBurstIdleMs);
    history.redo();
    history.clear();
    mock.timers.tick(kEditBurstIdleMs);
    assert.deepEqual(provider.events, [burst(1, 0, 1), burst(1, 0, 1)]);
  });

  test("counts a batch once as it closes, and a discarded batch not at all", () => {
    createEditTelemetryBatcher(history, provider, { page });

    history.runAs(BrainEditOrigin.Tool, () => {
      history.beginBatch("proposal");
      history.executeCommand(command());
      history.executeCommand(command());
      history.endBatch();
    });
    history.beginBatch("discarded");
    history.executeCommand(command());
    history.abortBatch();
    mock.timers.tick(kEditBurstIdleMs);

    assert.deepEqual(provider.events, [burst(0, 1, 0)]);
  });

  test("reports the burst early when the page is hidden", () => {
    createEditTelemetryBatcher(history, provider, { page });
    history.executeCommand(command());

    page.hide();
    assert.deepEqual(provider.events, [burst(1, 0, 0)]);

    mock.timers.tick(kEditBurstIdleMs);
    page.hide();
    assert.deepEqual(provider.events, [burst(1, 0, 0)], "the burst reported early leaves nothing to report");
  });

  test("dispose reports the burst standing, then hears nothing more", () => {
    const dispose = createEditTelemetryBatcher(history, provider, { page });
    history.executeCommand(command());

    dispose();
    assert.deepEqual(provider.events, [burst(1, 0, 0)]);
    assert.equal(page.listening(), 0);

    history.executeCommand(command());
    history.undo();
    mock.timers.tick(kEditBurstIdleMs);
    assert.deepEqual(provider.events, [burst(1, 0, 0)]);
  });

  test("reports two bursts separated by an idle stretch as two events", () => {
    createEditTelemetryBatcher(history, provider, { page });

    history.executeCommand(command());
    mock.timers.tick(kEditBurstIdleMs);
    history.runAs(BrainEditOrigin.Tool, () => history.executeCommand(command()));
    mock.timers.tick(kEditBurstIdleMs);

    assert.deepEqual(provider.events, [burst(1, 0, 0), burst(0, 1, 0)]);
  });

  test("keeps a burst that keeps getting edits inside the idle stretch as one", () => {
    createEditTelemetryBatcher(history, provider, { page });

    history.executeCommand(command());
    mock.timers.tick(kEditBurstIdleMs - 1);
    history.executeCommand(command());
    mock.timers.tick(kEditBurstIdleMs - 1);
    history.executeCommand(command());
    mock.timers.tick(kEditBurstIdleMs - 1);
    assert.deepEqual(provider.events, []);

    mock.timers.tick(1);
    assert.deepEqual(provider.events, [burst(3, 0, 0)]);
  });

  test("runs where there is no document, hearing no page", () => {
    const dispose = createEditTelemetryBatcher(history, provider);
    history.executeCommand(command());

    dispose();
    assert.deepEqual(provider.events, [burst(1, 0, 0)]);
  });
});
