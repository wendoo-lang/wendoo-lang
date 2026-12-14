/**
 * Pins what the bound surface stands: the entity the host named, an intent box
 * that takes the keyboard from nobody it was not handed to, where a waiting ask
 * the person takes back lands and how it stands against what was already typed,
 * that a waiting ask can be hurried to the front, that each ask the person
 * sends is reported through the provider's telemetry, and a mount that costs
 * the session nothing.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { AuthoringWorkspace } from "@wendoo/assistant-bridge";
import { FAKE_TARGET_IDENTITY } from "@wendoo/assistant-bridge/testing";
import type { ConversationRecord, RelayToolManifest } from "@wendoo/assistant-relay";
import { CONVERSATION_RECORD_VERSION } from "@wendoo/assistant-relay";
import { __test__clientBuild } from "@wendoo/core/__test__";
import type { TelemetryProps, TelemetryProvider } from "@wendoo/core/telemetry";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AssistantProvider } from "./AssistantProvider";
import { AssistantSurface, draftWithTakenBack } from "./AssistantSurface";
import { AssistantContext, useAssistant } from "./assistant-context";
import type { ConversationViewProps } from "./ConversationView";
import type { AssistantChannel } from "./session/channel";

/** What the client declares it serves. */
const manifest: RelayToolManifest = {
  target: FAKE_TARGET_IDENTITY,
  tools: ["read_catalog"],
  morphology: false,
  catalogDigest: "0f3a19c2",
};

/** The entity the host says the open brain belongs to. */
const entityName = "Herbivore Brain";

/** A workspace accessor no test reaches. */
function unreachedWorkspace(): AuthoringWorkspace {
  throw new Error("the surface specs serve no tool call");
}

/** Render the surface under a provider, counting the sessions the provider asks for. */
function renderBound(): { markup: string; connects: number } {
  let connects = 0;
  const connect = (): Promise<AssistantChannel> => {
    connects++;
    return Promise.reject(new Error("no route to the service"));
  };

  const markup = renderToStaticMarkup(
    <AssistantProvider
      connect={connect}
      manifest={manifest}
      clientBuild={__test__clientBuild}
      workspace={unreachedWorkspace}
    >
      <AssistantSurface name={entityName} />
    </AssistantProvider>
  );
  return { markup, connects };
}

describe("the bound conversation surface", () => {
  test("presents the entity the host named", () => {
    assert.match(renderBound().markup, new RegExp(`data-assistant-entity="true"[^>]*>${entityName}<`));
  });

  test("stands an intent box that takes the keyboard from nobody", () => {
    const { markup } = renderBound();

    assert.match(markup, /<textarea[^>]*data-assistant-intent/);
    assert.doesNotMatch(markup, /autofocus/i);
  });

  test("hands the opens the person asked for down to the view holding the intent box", () => {
    const source = readFileSync(fileURLToPath(new URL("./AssistantSurface.tsx", import.meta.url)), "utf8");

    assert.match(source, /opensByPerson=\{opensByPerson\}/);
  });

  test("tells the add of a library to the brain whose conversation it stands", () => {
    const source = readFileSync(fileURLToPath(new URL("./AssistantSurface.tsx", import.meta.url)), "utf8");

    assert.match(source, /const brainId = record\?\.brainId/);
    assert.match(source, /libraryAdded\(brainId, coordinate\)/);
  });

  test("puts a waiting ask the person takes back into the intent box", () => {
    const source = readFileSync(fileURLToPath(new URL("./AssistantSurface.tsx", import.meta.url)), "utf8");

    assert.match(source, /const text = cancelAsk\(id\)/);
    assert.match(source, /draftWithTakenBack\(text, draft\)/);
    assert.match(source, /onCancelAsk=\{takeBack\}/);
  });

  test("hurries a waiting ask to the front from the bubble it waits in", () => {
    const source = readFileSync(fileURLToPath(new URL("./AssistantSurface.tsx", import.meta.url)), "utf8");

    assert.match(source, /onSendNow=\{sendNow\}/);
  });

  test("stands the asks waiting their turn in the view holding the transcript", () => {
    const source = readFileSync(fileURLToPath(new URL("./AssistantSurface.tsx", import.meta.url)), "utf8");

    assert.match(source, /pending=\{pending\}/);
  });

  test("opens no session by standing under a provider", () => {
    assert.equal(renderBound().connects, 0);
  });
});

/** One event the recording provider was handed. */
interface TrackedEvent {
  event: string;
  props: TelemetryProps | undefined;
}

/** Re-provide the session above with `record` standing as the active brain's conversation. */
function StandingRecord({ record, children }: { record: ConversationRecord; children: ReactNode }) {
  const session = useAssistant();
  return <AssistantContext.Provider value={{ ...session, record }}>{children}</AssistantContext.Provider>;
}

/**
 * Render the surface under a provider handed a recording telemetry provider,
 * drive the view it hands down, and answer with the events reported. The
 * surface is called from inside a driver component, so its hooks are the
 * driver's and the props it gives the view are real handlers over its real
 * intent state. `drive` runs on each render pass with the pass number; a
 * handler it calls that sets state during the render makes React render the
 * driver again at once, which is how a typed intent reaches the next pass
 * before it is sent. The provider names no active brain, so a send reaches no
 * session; `record`, when given, stands as the conversation the surface reads.
 */
function recordAsks(
  drive: (view: ConversationViewProps, pass: number) => void,
  record?: ConversationRecord
): TrackedEvent[] {
  const events: TrackedEvent[] = [];
  const telemetry: TelemetryProvider = { track: (event, props) => events.push({ event, props }) };
  let pass = 0;
  function Driver(): null {
    const surface = AssistantSurface({ name: entityName }) as ReactElement<ConversationViewProps>;
    drive(surface.props, pass++);
    return null;
  }
  renderToStaticMarkup(
    <AssistantProvider
      connect={() => Promise.reject(new Error("no route to the service"))}
      manifest={manifest}
      clientBuild={__test__clientBuild}
      workspace={unreachedWorkspace}
      telemetry={telemetry}
    >
      {record === undefined ? (
        <Driver />
      ) : (
        <StandingRecord record={record}>
          <Driver />
        </StandingRecord>
      )}
    </AssistantProvider>
  );
  return events;
}

describe("the asks the surface reports", () => {
  test("reports once an ask typed into the intent box and sent", () => {
    let intentBeforeSend: string | undefined;
    let intentAfterSend: string | undefined;

    const events = recordAsks((view, pass) => {
      if (pass === 0) view.onIntentChange("make it jump");
      if (pass === 1) {
        intentBeforeSend = view.intent;
        view.onSend();
      }
      if (pass === 2) intentAfterSend = view.intent;
    });

    assert.equal(intentBeforeSend, "make it jump", "the typed intent stands in the view before the send");
    assert.equal(intentAfterSend, "", "the send empties the intent box");
    assert.deepEqual(events, [{ event: "assistant.send", props: { via: "typed" } }]);
  });

  test("reports nothing when the intent box is empty", () => {
    const events = recordAsks((view, pass) => {
      if (pass === 0) view.onSend();
    });

    assert.deepEqual(events, []);
  });

  test("reports once an answer to the assistant's question", () => {
    const events = recordAsks((view, pass) => {
      if (pass === 0) view.onAnswer?.("the red one");
    });

    assert.deepEqual(events, [{ event: "assistant.send", props: { via: "answer" } }]);
  });

  test("reports once the last ask asked again", () => {
    const asked: ConversationRecord = {
      version: CONVERSATION_RECORD_VERSION,
      brainId: "brain-a",
      entries: [{ kind: "user", text: "make it jump" }],
    };
    let offered = false;

    const events = recordAsks((view, pass) => {
      if (pass !== 0) return;
      offered = view.onAskAgain !== undefined;
      view.onAskAgain?.();
    }, asked);

    assert.equal(offered, true, "the conversation holding an ask offers asking it again");
    assert.deepEqual(events, [{ event: "assistant.send", props: { via: "again" } }]);
  });
});

describe("what a taken-back ask leaves in the intent box", () => {
  test("stands the ask on its own where nothing was typed", () => {
    assert.equal(draftWithTakenBack("and jump", ""), "and jump");
  });

  test("stands the ask above what was already typed, a line apart", () => {
    assert.equal(draftWithTakenBack("and jump", "then stop"), "and jump\nthen stop");
  });
});
