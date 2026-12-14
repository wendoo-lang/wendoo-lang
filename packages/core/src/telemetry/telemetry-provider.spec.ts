import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createWendooEnvironment } from "@wendoo/core";
import {
  createDefaultTelemetryProvider,
  createTelemetryTracker,
  type TelemetryProps,
  type TelemetryProvider,
} from "@wendoo/core/telemetry";

/** A provider that records every event it is handed, in order. */
function recordingProvider(): { provider: TelemetryProvider; events: { event: string; props?: TelemetryProps }[] } {
  const events: { event: string; props?: TelemetryProps }[] = [];
  return { provider: { track: (event, props) => events.push({ event, props }) }, events };
}

describe("the default telemetry provider", () => {
  test("accepts an event with and without properties and returns nothing", () => {
    const provider = createDefaultTelemetryProvider();

    assert.equal(provider.track("sim.play"), undefined);
    assert.equal(provider.track("sim.speed", { speed: 1.5, paused: false, enabled: true }), undefined);
  });
});

describe("the environment's telemetry", () => {
  test("is a provider when the host gives none", () => {
    const environment = createWendooEnvironment();

    assert.equal(typeof environment.telemetry.track, "function");
    assert.doesNotThrow(() => environment.telemetry.track("sim.play"));
  });

  test("is the provider the host injected", () => {
    const { provider, events } = recordingProvider();

    const environment = createWendooEnvironment({ telemetry: provider });
    environment.telemetry.track("brain.edit", { archetype: "plant" });

    assert.equal(environment.telemetry, provider);
    assert.deepEqual(events, [{ event: "brain.edit", props: { archetype: "plant" } }]);
  });
});

/** A catalog of the kind a package owns: one event with properties, one without. */
interface SampleEventProps {
  "sample.count": { count: number; label: string };
  "sample.ping": undefined;
}

describe("a tracker bound to a catalog", () => {
  test("hands each event's name and properties to the provider it is given", () => {
    const { provider, events } = recordingProvider();
    const trackSample = createTelemetryTracker<SampleEventProps>();

    trackSample(provider, "sample.count", { count: 3, label: "plant" });
    trackSample(provider, "sample.ping");

    assert.deepEqual(events, [
      { event: "sample.count", props: { count: 3, label: "plant" } },
      { event: "sample.ping", props: undefined },
    ]);
  });
});
