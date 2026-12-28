/**
 * Pins the app's analytics against a stood-in page: `window` (an event target
 * carrying `location` and, when the tracker has loaded, `umami`) and
 * `document` (script injection) are installed on `globalThis` for each test
 * that needs a page, and a test of a host that turned telemetry off also sets
 * the telemetry-disabled global there; all three are removed after each test.
 * The code under test reads them at call time, so a test changes the page by
 * changing these globals. The startup helper reports through a recording
 * provider handed to it, the way the app hands it the Umami provider.
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { TELEMETRY_DISABLED_GLOBAL } from "@wendoo/bridge-app";
import type { TelemetryProps, TelemetryProvider } from "@wendoo/core/telemetry";
import { createUmamiTelemetryProvider, trackEcosimEvent, trackFirstInteraction } from "./analytics";

/** One call a stood-in tracker or a recording provider received. */
interface TrackCall {
  name: string;
  data: TelemetryProps | undefined;
}

/** An element the code under test created and appended to the document head. */
type InjectedElement = EventTarget & { src?: string; dataset: Record<string, string> };

/** The stood-in page a test drives. */
interface Page {
  /** Every call the Umami tracker received, in order. */
  umamiCalls: TrackCall[];
  /** Every element appended to the document head; dispatch `load` on one to finish loading it. */
  injected: InjectedElement[];
  /** Install the tracker on the window, as the tracker script does once it has run. */
  installTracker(): void;
  /** Make the tracker throw on every call from now on, or accept every call. */
  setTrackerThrows(throws: boolean): void;
  /** The stood-in window; dispatch events on it to act as the person. */
  window: EventTarget & { location: { hostname: string }; umami?: unknown };
}

const globals = globalThis as Record<string, unknown>;

/**
 * Install a stood-in page on `globalThis` and return it. The tracker starts
 * on the window unless `umami` is "absent", and throws on every call while
 * `umamiThrows` is set.
 */
function standPage({
  hostname = "ecosim.example",
  umami = "loaded",
  umamiThrows = false,
}: {
  hostname?: string;
  umami?: "loaded" | "absent";
  umamiThrows?: boolean;
} = {}): Page {
  const umamiCalls: TrackCall[] = [];
  const injected: InjectedElement[] = [];
  let throws = umamiThrows;
  const tracker = {
    track: (name: string, data?: TelemetryProps) => {
      if (throws) throw new Error("tracker blocked");
      umamiCalls.push({ name, data });
    },
  };
  const pageWindow: Page["window"] = Object.assign(new EventTarget(), {
    location: { hostname },
    ...(umami === "absent" ? {} : { umami: tracker }),
  });
  globals.window = pageWindow;
  globals.document = {
    createElement: (): InjectedElement => Object.assign(new EventTarget(), { dataset: {} }),
    head: { appendChild: (element: InjectedElement) => injected.push(element) },
  };
  return {
    umamiCalls,
    injected,
    installTracker: () => {
      pageWindow.umami = tracker;
    },
    setTrackerThrows: (next: boolean) => {
      throws = next;
    },
    window: pageWindow,
  };
}

/** A provider recording every event it is handed, in order. */
function recordingProvider(): { provider: TelemetryProvider; calls: TrackCall[] } {
  const calls: TrackCall[] = [];
  return { provider: { track: (name, data) => calls.push({ name, data }) }, calls };
}

afterEach(() => {
  delete globals.window;
  delete globals.document;
  delete globals[TELEMETRY_DISABLED_GLOBAL];
});

describe("the Umami telemetry provider", () => {
  test("injects one tracker script on a reporting host", () => {
    const page = standPage();

    createUmamiTelemetryProvider();

    assert.equal(page.injected.length, 1);
    const [script] = page.injected;
    assert.equal(script?.src, "https://cloud.umami.is/script.js");
    assert.equal(script?.dataset.websiteId, "39403070-285f-4514-a874-4808d684adbf");
  });

  test("injects nothing and reports nothing on a local host", () => {
    for (const hostname of ["localhost", "ecosim.localhost", "127.0.0.1", "[::1]", "0.0.0.0", ""]) {
      const page = standPage({ hostname });

      createUmamiTelemetryProvider().track("sim.play");

      assert.equal(page.injected.length, 0, `host "${hostname}" injects nothing`);
      assert.deepEqual(page.umamiCalls, [], `host "${hostname}" reports nothing`);
    }
  });

  test("injects nothing and reports nothing on a reporting host whose host set the telemetry-disabled global", () => {
    const page = standPage();
    globals[TELEMETRY_DISABLED_GLOBAL] = true;

    createUmamiTelemetryProvider().track("sim.play");

    assert.equal(page.injected.length, 0);
    assert.deepEqual(page.umamiCalls, []);
  });

  test("delivers each event with exactly the properties it was given", () => {
    const page = standPage();
    const provider = createUmamiTelemetryProvider();

    provider.track("brain.edit", { archetype: "plant" });
    provider.track("sim.play");

    assert.deepEqual(page.umamiCalls, [
      { name: "brain.edit", data: { archetype: "plant" } },
      { name: "sim.play", data: undefined },
    ]);
  });

  test("holds an event while the tracker is absent and delivers it at the next event that finds the tracker", () => {
    const page = standPage({ umami: "absent" });
    const provider = createUmamiTelemetryProvider();

    provider.track("sim.pause");
    assert.deepEqual(page.umamiCalls, [], "nothing is delivered while the tracker is absent");
    page.installTracker();
    provider.track("sim.play");

    assert.deepEqual(page.umamiCalls, [
      { name: "sim.pause", data: undefined },
      { name: "sim.play", data: undefined },
    ]);
  });

  test("delivers the held events in order when its tracker script loads", () => {
    const page = standPage({ umami: "absent" });
    const provider = createUmamiTelemetryProvider();

    provider.track("session.interact");
    provider.track("brain.edit", { archetype: "carnivore" });
    page.installTracker();
    page.injected[0]?.dispatchEvent(new Event("load"));

    assert.deepEqual(page.umamiCalls, [
      { name: "session.interact", data: undefined },
      { name: "brain.edit", data: { archetype: "carnivore" } },
    ]);
  });

  test("holds at most fifty events, dropping the ones beyond", () => {
    const page = standPage({ umami: "absent" });
    const provider = createUmamiTelemetryProvider();

    for (let count = 0; count < 60; count++) {
      provider.track("made.up", { count });
    }
    page.installTracker();
    page.injected[0]?.dispatchEvent(new Event("load"));

    assert.equal(page.umamiCalls.length, 50);
    assert.deepEqual(
      page.umamiCalls.map((call) => call.data?.count),
      Array.from({ length: 50 }, (_, count) => count),
      "the first fifty are kept, in order"
    );
  });

  test("keeps the held events held while the tracker throws on the first, and delivers them in order once it accepts", () => {
    const page = standPage({ umami: "absent", umamiThrows: true });
    const provider = createUmamiTelemetryProvider();

    provider.track("sim.pause");
    provider.track("brain.edit", { archetype: "plant" });
    page.installTracker();
    page.injected[0]?.dispatchEvent(new Event("load"));
    provider.track("project.new");
    assert.deepEqual(page.umamiCalls, [], "nothing is delivered while the tracker throws");
    page.setTrackerThrows(false);
    provider.track("sim.play");

    assert.deepEqual(page.umamiCalls, [
      { name: "sim.pause", data: undefined },
      { name: "brain.edit", data: { archetype: "plant" } },
      { name: "project.new", data: undefined },
      { name: "sim.play", data: undefined },
    ]);
  });

  test("drops an event the tracker throws on when no events are held", () => {
    const page = standPage({ umamiThrows: true });
    const provider = createUmamiTelemetryProvider();

    provider.track("sim.pause");
    page.setTrackerThrows(false);
    provider.track("sim.play");

    assert.deepEqual(page.umamiCalls, [{ name: "sim.play", data: undefined }]);
  });

  test("keeps a throwing tracker from reaching the caller", () => {
    standPage({ umamiThrows: true });

    assert.doesNotThrow(() => createUmamiTelemetryProvider().track("sim.pause"));
  });

  test("keeps a tracker that throws on the held events from escaping the script's load", async () => {
    const page = standPage({ umami: "absent", umamiThrows: true });
    const provider = createUmamiTelemetryProvider();

    provider.track("sim.pause");
    page.installTracker();
    page.injected[0]?.dispatchEvent(new Event("load"));

    // An exception escaping the load listener is raised as an uncaught error on
    // the next turn, which fails this test while it waits here.
    await new Promise((resolve) => setImmediate(resolve));
  });
});

describe("trackEcosimEvent", () => {
  test("hands the catalog event and its properties to the provider", () => {
    const { provider, calls } = recordingProvider();

    trackEcosimEvent(provider, "brain.edit", { archetype: "herbivore" });
    trackEcosimEvent(provider, "project.new");
    trackEcosimEvent(provider, "project.example", { example: "meadow" });

    assert.deepEqual(calls, [
      { name: "brain.edit", data: { archetype: "herbivore" } },
      { name: "project.new", data: undefined },
      { name: "project.example", data: { example: "meadow" } },
    ]);
  });
});

describe("trackFirstInteraction", () => {
  test("reports the session's first interaction once, however many follow", () => {
    const page = standPage();
    const { provider, calls } = recordingProvider();

    trackFirstInteraction(provider);
    page.window.dispatchEvent(new Event("pointerdown"));
    page.window.dispatchEvent(new Event("keydown"));
    page.window.dispatchEvent(new Event("pointerdown"));

    assert.deepEqual(calls, [{ name: "session.interact", data: undefined }]);
  });

  test("reports a first key press as the first interaction", () => {
    const page = standPage();
    const { provider, calls } = recordingProvider();

    trackFirstInteraction(provider);
    page.window.dispatchEvent(new Event("keydown"));

    assert.deepEqual(calls, [{ name: "session.interact", data: undefined }]);
  });
});
