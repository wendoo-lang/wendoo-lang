/** What a home screen says of the providers, and when it offers the way to one, read from server markup. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  assistantStand,
  keyAccess,
  mapDevice,
  signInElsewhere,
  writtenProvider,
  writtenSignIn,
} from "../assistant/test-only-stand";
import { AssistantIntroduction } from "./AssistantIntroduction";

type Stand = Pick<ReturnType<typeof assistantStand>, "assistant">;

function draw({ assistant }: Stand): string {
  return renderToStaticMarkup(
    <AssistantIntroduction assistant={assistant} exampleRequest="hop" renderGuide={() => null} />
  );
}

function offersSetUp(stand: Stand): boolean {
  return draw(stand).includes("data-assistant-set-up");
}

test("the listed providers are named in their order, with one in use or none", () => {
  const providers = ["Zeta", "Alpha Two", "Mid"].map((displayName, index) => ({
    ...writtenProvider(undefined, { id: `p${index}` }),
    displayName,
  }));
  for (const tab of [mapDevice().tab(), mapDevice().tab({ p1: keyAccess() })]) {
    const text = draw(assistantStand(providers, tab)).replace(/<[^>]*>/g, "");
    assert.ok(text.includes("Zeta, Alpha Two, Mid"), text);
  }
});

test("setting up is offered while no provider is in use, whatever stands ready", () => {
  const without = assistantStand(writtenProvider(), mapDevice().tab());
  assert.equal(offersSetUp(without), true);

  const ready = assistantStand(writtenProvider(), mapDevice().tab({ written: keyAccess() }));
  assert.equal(offersSetUp(ready), false);
  ready.assistant.providers.stopUsing("written");
  assert.equal(offersSetUp(ready), true);
});

test("setting up is not offered with a provider in use that waits for a sign-in", async () => {
  const hub = writtenSignIn();
  const stand = assistantStand(hub, mapDevice("hub").tab());
  assert.equal(offersSetUp(stand), false);
  await signInElsewhere(hub);
  assert.equal(offersSetUp(stand), false);
});
