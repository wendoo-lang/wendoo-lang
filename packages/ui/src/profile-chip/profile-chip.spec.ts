/**
 * What the chip's button shows in each state, read from server markup. The menu
 * is portaled, so server markup never holds it.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProfileChipProps } from "./ProfileChip";
import { ProfileChip } from "./ProfileChip";

function draw(props: Partial<ProfileChipProps>): string {
  return renderToStaticMarkup(
    createElement(ProfileChip, {
      choices: [{ id: "written", name: "Written" }],
      onSignIn: () => {},
      onCancel: () => {},
      onSignOut: () => {},
      onFailureSeen: () => {},
      ...props,
    })
  );
}

/** What is said to a person who cannot see the chip, beside the button's own name. */
const announced = (markup: string): string | undefined => /data-profile-announcement[^>]*>([^<]*)</.exec(markup)?.[1];

test("the person's picture is shown, and their initials where they have none", () => {
  const withPicture = draw({ person: { name: "Ada Lovelace", pictureUrl: "https://pictures.test/ada" } });
  assert.match(withPicture, /<img[^>]*src="https:\/\/pictures\.test\/ada"/);
  assert.doesNotMatch(withPicture, /data-profile-initials/);
  assert.match(draw({ person: { name: "Ada Lovelace" } }), /data-profile-initials[^>]*>AL</);
});

test("a sign-in that waits or failed is shown and announced, until somebody is signed in", () => {
  for (const state of ["waiting", "failed"] as const) {
    const attempt = { choiceId: "written", state };
    const markup = draw({ attempt });
    assert.match(markup, new RegExp(`data-profile-chip="${state}"`));
    assert.notEqual(announced(markup), "");
    const signedIn = draw({ attempt, person: { name: "Ada" } });
    assert.match(signedIn, /data-profile-chip="signed-in"/);
    assert.equal(announced(signedIn), "");
  }
  assert.equal(announced(draw({})), "");
});

test("the button cannot be used while the menu is unavailable", () => {
  assert.match(draw({ disabled: true }), /<button[^>]*\sdisabled=""/);
  assert.doesNotMatch(draw({}), /<button[^>]*\sdisabled=""/);
});
