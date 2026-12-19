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

/** The arguments after the name that reporting `Catalog`'s event `Name` takes: its properties, or none. */
export type TelemetryEventArgs<Catalog, Name extends keyof Catalog> = Catalog[Name] extends undefined
  ? []
  : [Catalog[Name]];

/**
 * Creates the function that reports an event of `Catalog` through a
 * provider. `Catalog` is an interface a package owns, mapping each event name
 * to the properties it carries (`undefined` for none); give it explicitly.
 * The function takes the provider, an event name the catalog holds (inferred
 * at each call), and that event's properties exactly when the catalog gives
 * it some, and hands the name and properties to `provider.track`.
 */
export function createTelemetryTracker<
  Catalog extends { readonly [Name in keyof Catalog]: TelemetryProps | undefined },
>(): <Name extends keyof Catalog & string>(
  provider: TelemetryProvider,
  name: Name,
  ...props: TelemetryEventArgs<Catalog, Name>
) => void {
  return (provider, name, ...props) => {
    provider.track(name, props[0]);
  };
}
