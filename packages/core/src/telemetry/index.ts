// ---------------------------------------------------------------------------
// Usage telemetry.
//
// - TelemetryProvider: the injected sink a host reports usage events through
// - createTelemetryTracker: a reporter bound to a package's own event catalog
//
// Typical usage:
//   import type { TelemetryProvider } from "@wendoo/core/telemetry";
// ---------------------------------------------------------------------------

export type { TelemetryEventArgs, TelemetryProps, TelemetryProvider } from "./telemetry-provider";
export { createDefaultTelemetryProvider, createTelemetryTracker } from "./telemetry-provider";
