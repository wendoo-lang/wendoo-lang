/** When the person can sign out in the view of a provider reached with a sign-in, read from server markup. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { assistantStand, mapDevice, signInElsewhere, writtenSignIn } from "../assistant/test-only-stand";
import { SessionView } from "./SessionView";

test("signing out is unavailable while the app says why, and available otherwise", async () => {
  const hub = writtenSignIn();
  const { providers } = assistantStand(hub, mapDevice().tab()).assistant;
  await signInElsewhere(hub);
  // The "stay signed in" switch comes with a React of its own, which this markup cannot be drawn with.
  const session = { ...hub.session, access: { ...hub.session.access, staySignedIn: undefined } };
  const draw = (signOutHindrance?: string): string =>
    renderToStaticMarkup(
      <SessionView
        providers={providers}
        standing={providers.standing("hub")}
        provider={hub}
        session={session}
        signOutHindrance={signOutHindrance}
        use={false}
        renderGuide={() => null}
        onConnected={() => {}}
        onRemoved={() => {}}
        onDone={() => {}}
      />
    );
  const isDisabled = (markup: string): boolean =>
    /\sdisabled=""/.test(/<button[^>]*data-assistant-sign-out[^>]*>/.exec(markup)![0]);

  const hindered = draw("a reason from the app");
  assert.equal(isDisabled(hindered), true);
  assert.ok(hindered.includes("a reason from the app"));
  assert.equal(isDisabled(draw()), false);
});
