/** Pins which of the two controls of a waiting request take a tap. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WaitingAskView } from "./WaitingAskView";

const ask = { id: "ask-0", text: "and jump" };

/** The controls of the request `markup` draws, in order, each with whether it takes a tap. */
function controls(markup: string): (readonly [string | undefined, boolean])[] {
  return [...markup.matchAll(/<button[^>]*>/g)].map(([tag]) => [
    /data-assistant-((?:send-now|pending)="[^"]*")/.exec(tag)?.[1],
    !/\sdisabled=""/.test(tag),
  ]);
}

test("a waiting request can be taken back, and sent now where the host takes that", () => {
  const taken = renderToStaticMarkup(<WaitingAskView ask={ask} onCancelAsk={() => {}} onSendNow={() => {}} />);
  const inert = renderToStaticMarkup(<WaitingAskView ask={ask} onCancelAsk={() => {}} />);

  assert.deepEqual(controls(taken), [
    ['send-now="ask-0"', true],
    ['pending="ask-0"', true],
  ]);
  assert.deepEqual(controls(inert), [
    ['send-now="ask-0"', false],
    ['pending="ask-0"', true],
  ]);
});
