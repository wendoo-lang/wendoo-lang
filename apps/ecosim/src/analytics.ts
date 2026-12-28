import { TELEMETRY_DISABLED_GLOBAL } from "@wendoo/bridge-app";
import {
  createDefaultTelemetryProvider,
  createTelemetryTracker,
  type TelemetryEventArgs,
  type TelemetryProps,
  type TelemetryProvider,
} from "@wendoo/core/telemetry";
import type { Archetype } from "./brain/actor";
import type { AppIdentity } from "./services/identity";

/**
 * The analytics events this app reports, each mapped to the properties it
 * carries (`undefined` for an event with none). Properties hold machine
 * values only -- archetype and example ids, numbers, booleans -- never names, paths,
 * brain contents, or join codes. The catalog with when each event fires is
 * in `.github/instructions/ecosim.instructions.md` ("Analytics
 * Events").
 */
export interface EcosimEventProps {
  "session.interact": undefined;
  "account.sign-in": undefined;
  "account.sign-out": undefined;
  "sim.play": undefined;
  "sim.pause": undefined;
  "project.select": undefined;
  "project.delete": undefined;
  "project.new": undefined;
  "project.example": { example: string };
  "project.import": undefined;
  "project.export": undefined;
  "debug.toggle": { enabled: boolean };
  "brain.edit": { archetype: Archetype };
  "brain.submit": { archetype: Archetype };
  "assistant.open": undefined;
  "vscode-bridge.enabled": undefined;
  "vscode-bridge.disabled": undefined;
}

/** The name of an event in the {@link EcosimEventProps} catalog. */
export type EcosimEventName = keyof EcosimEventProps;

/** The arguments after the name that reporting the event `N` takes: its properties, or none. */
export type EcosimEventArgs<N extends EcosimEventName> = TelemetryEventArgs<EcosimEventProps, N>;

/** Report the catalog event `name` with its properties through `provider`. */
export const trackEcosimEvent = createTelemetryTracker<EcosimEventProps>();

/** Report each sign-in and sign-out of the person in this tab through `telemetry`. Call once during startup. */
export function trackAccountActs(
  telemetry: TelemetryProvider,
  { onAccountAct }: Pick<AppIdentity, "onAccountAct">
): void {
  onAccountAct((act) => trackEcosimEvent(telemetry, `account.${act}`));
}

/** The tracker the Umami script installs on `window` once it has loaded. */
interface UmamiTracker {
  track(eventName: string, data?: Record<string, string | number | boolean>): void;
}

/** Most events the Umami provider holds while the tracker is absent; later ones are dropped. */
const kMaxQueuedUmamiEvents = 50;

/** The Umami tracker on the page, or `undefined` while it has not loaded. */
function loadedUmami(): UmamiTracker | undefined {
  return (window as Window & { umami?: UmamiTracker }).umami;
}

/** Hostnames of a page served from this machine, which reports no analytics. */
const kLocalHostnames: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0", ""]);

/**
 * Whether the page reports analytics: its host is not local (localhost, a
 * name ending in `.localhost`, 127.0.0.1, [::1], 0.0.0.0, or empty), and the
 * host has not set the telemetry-disabled global.
 */
function isReportingPage(): boolean {
  const hostname = window.location.hostname;
  if (kLocalHostnames.has(hostname) || hostname.endsWith(".localhost")) return false;
  return (globalThis as Record<string, unknown>)[TELEMETRY_DISABLED_GLOBAL] !== true;
}

/**
 * Creates the telemetry provider that reports to Umami. On a reporting page
 * (a host that is not local -- localhost, a `.localhost` name, 127.0.0.1,
 * [::1], 0.0.0.0, or empty -- with the host's telemetry-disabled global unset)
 * it injects the Umami tracker script; elsewhere it injects nothing and reports
 * nothing. Each event goes out with exactly the properties it was given. While
 * the tracker is absent the provider holds up to 50 events and delivers them in
 * order when the script loads or at the next event that finds the tracker
 * present; a held event stays held until the tracker accepts it. It never
 * throws. Call once per page.
 */
export function createUmamiTelemetryProvider(): TelemetryProvider {
  if (!isReportingPage()) {
    return createDefaultTelemetryProvider();
  }
  const queued: { event: string; props: TelemetryProps | undefined }[] = [];
  const deliverQueued = (umami: UmamiTracker): void => {
    for (let next = queued[0]; next !== undefined; next = queued[0]) {
      umami.track(next.event, next.props);
      queued.shift();
    }
  };
  const script = document.createElement("script");
  script.src = "https://cloud.umami.is/script.js";
  script.dataset.websiteId = "39403070-285f-4514-a874-4808d684adbf";
  script.addEventListener("load", () => {
    try {
      const umami = loadedUmami();
      if (umami !== undefined) deliverQueued(umami);
    } catch {
      // A blocked or failing tracker leaves the app untouched.
    }
  });
  document.head.appendChild(script);
  return {
    track(event: string, props?: TelemetryProps): void {
      try {
        const umami = loadedUmami();
        if (umami !== undefined && queued.length === 0) {
          umami.track(event, props);
          return;
        }
        if (queued.length < kMaxQueuedUmamiEvents) queued.push({ event, props });
        if (umami !== undefined) deliverQueued(umami);
      } catch {
        // A blocked or failing tracker leaves the app untouched.
      }
    },
  };
}

/**
 * Report `session.interact` through `telemetry` on the page's first pointer
 * press or key press, once; both listeners are removed when it fires. Call
 * once during startup.
 */
export function trackFirstInteraction(telemetry: TelemetryProvider): void {
  const capture = { capture: true };
  const onFirstInteraction = (): void => {
    window.removeEventListener("pointerdown", onFirstInteraction, capture);
    window.removeEventListener("keydown", onFirstInteraction, capture);
    trackEcosimEvent(telemetry, "session.interact");
  };
  window.addEventListener("pointerdown", onFirstInteraction, capture);
  window.addEventListener("keydown", onFirstInteraction, capture);
}
