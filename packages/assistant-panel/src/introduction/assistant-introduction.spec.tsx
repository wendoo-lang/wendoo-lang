/** When the way to a provider is offered on a home screen, read from server markup. */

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

function offersSetUp({ assistant }: Stand): boolean {
  return renderToStaticMarkup(
    <AssistantIntroduction assistant={assistant} exampleRequest="hop" renderGuide={() => null} />
  ).includes("data-assistant-set-up");
}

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
