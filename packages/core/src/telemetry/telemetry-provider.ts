/** Properties an event carries: machine values keyed by property name. */
export type TelemetryProps = Readonly<Record<string, string | number | boolean>>;

/**
 * The host's sink for usage events. `track` reports the event `event` with
 * optional `props`; an implementation must not throw into its caller. Hand
 * one to `createWendooEnvironment` as `telemetry`.
 */
export interface TelemetryProvider {
  track(event: string, props?: TelemetryProps): void;
}

/** Creates the {@link TelemetryProvider} an environment falls back to: one that reports nothing. */
export function createDefaultTelemetryProvider(): TelemetryProvider {
  return {
    track(): void {},
  };
}
