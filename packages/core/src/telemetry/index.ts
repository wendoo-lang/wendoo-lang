// ---------------------------------------------------------------------------
// Usage telemetry.
//
// - TelemetryProvider: the injected sink a host reports usage events through
//
// Typical usage:
//   import type { TelemetryProvider } from "@wendoo/core/telemetry";
// ---------------------------------------------------------------------------

export type { TelemetryProps, TelemetryProvider } from "./telemetry-provider";
export { createDefaultTelemetryProvider } from "./telemetry-provider";
