import type { BridgeSessionErrorCode } from "@wendoo/bridge-protocol";
import { createTelemetryTracker } from "@wendoo/core/telemetry";

/**
 * Where a project extensions-map entry comes from: `embedded` for an
 * `embedded:` reference, `catalog` for a `gh:` reference whose coordinate the
 * host's approved catalog lists, `reference` for any other entry.
 */
export type ExtensionEventSource = "embedded" | "catalog" | "reference";

/** Who started an extensions-map change: the person in the app, or a sync from outside it. */
export type ExtensionEventTrigger = "user" | "sync";

/** The properties every extension event carries. */
export type ExtensionEventProps = {
  /** The entry's `<owner>/<repo>` coordinate in the project's extensions map. */
  readonly id: string;
  readonly source: ExtensionEventSource;
  readonly trigger: ExtensionEventTrigger;
};

/**
 * The usage events `AppEnvironmentHost` reports through the provider its
 * `telemetry` option names, each mapped to the properties it carries.
 * Properties hold coordinates and stable codes only.
 */
export interface HostEventProps {
  /** A committed change added a coordinate to the project's extensions map. */
  "extension.install": ExtensionEventProps;
  /** A committed change removed a coordinate from the project's extensions map. */
  "extension.uninstall": ExtensionEventProps;
  /** A committed change gave a coordinate in the project's extensions map a different reference. */
  "extension.update": ExtensionEventProps;
  /** The host's bridge became paired with its counterpart for the first time, once per host. */
  "bridge.paired": undefined;
  /** A failure came to hold the host's bridge down, once per failure. */
  "bridge.fail": { code: BridgeSessionErrorCode };
}

/** Report the catalog event `name` with its properties through `provider`. */
export const trackHostEvent = createTelemetryTracker<HostEventProps>();
