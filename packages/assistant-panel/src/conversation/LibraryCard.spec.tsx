/** Pins how the card of an offered library is drawn against the shelf standing behind it. */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { LibraryShelfEntry } from "@wendoo/assistant-bridge";
import { renderToStaticMarkup } from "react-dom/server";
import { LibraryCard } from "./LibraryCard";
import { LibraryOffersProvider } from "./library-offers";

const position = "example-org/lib-position";

/** A library the shelf holds, published at a page of its own and not yet in the project. */
const published: LibraryShelfEntry = {
  coordinate: position,
  name: "Position",
  version: "1.3.0",
  description: "Position sensing.",
  installed: false,
  sourceUrl: `https://github.com/${position}`,
};

/** The card offering {@link position}, over a shelf holding `entries`, or over no shelf. */
function draw(entries: readonly LibraryShelfEntry[] | undefined): string {
  const offers = entries && {
    entryFor: (coordinate: string) => entries.find((entry) => entry.coordinate === coordinate),
    install: async () => true,
  };
  return renderToStaticMarkup(
    <LibraryOffersProvider value={offers}>
      <LibraryCard coordinate={position} />
    </LibraryOffersProvider>
  );
}

/** The state the card in `markup` says it stands in. */
function stateOf(markup: string): string | undefined {
  return /data-assistant-library-state="([^"]*)"/.exec(markup)?.[1];
}

describe("the card of an offered library", () => {
  test("names the library's version and stands the control that adds it", () => {
    const markup = draw([published]);

    assert.equal(stateOf(markup), "offerable");
    assert.match(markup, /data-assistant-library-version[^>]*>1\.3\.0</);
    assert.match(markup, /data-assistant-library-add/);
  });

  test("stands added, with nothing left to tap, for a library the project holds", () => {
    const markup = draw([{ ...published, installed: true }]);

    assert.equal(stateOf(markup), "installed");
    assert.doesNotMatch(markup, /data-assistant-library-add/);
  });

  test("stands inert where the shelf no longer holds the library, and where there is no shelf", () => {
    for (const markup of [draw([]), draw(undefined)]) {
      assert.equal(stateOf(markup), "stale");
      assert.match(markup, new RegExp(position));
      assert.doesNotMatch(markup, /data-assistant-library-add/);
    }
  });

  test("opens the page of a library published at one in a tab of its own, and nothing for any other", () => {
    const { sourceUrl, ...bundled } = published;

    const open = /<a [^>]*data-assistant-library-open[^>]*>/.exec(draw([published]))?.[0] ?? "";

    assert.ok(open.includes(`href="${sourceUrl}"`), open);
    assert.match(open, /target="_blank"/);
    assert.doesNotMatch(draw([bundled]), /data-assistant-library-open/);
  });
});
