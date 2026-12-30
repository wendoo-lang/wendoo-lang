/**
 * Pins how the tiles, rules and pages the assistant names in its own words are
 * drawn, which of them the person can tap, and what a tap shows.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { EditedBrainPlace } from "@wendoo/ui/brain-editor/EditedBrainContext";
import type { MarkdownReferenceSpan } from "@wendoo/ui/markdown/SafeMarkdown";
import { SafeMarkdown } from "@wendoo/ui/markdown/SafeMarkdown";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BrainPlaces } from "./brain-places";
import type { SeenNames } from "./references";
import { plainWords, referenceRenderer } from "./references";
import { ReferenceLink } from "./TileChip";

const wandering = { pageId: "page-wandering", pageIndex: 0, name: "Wandering" };

/** A conversation that has read one tile, one page, and `rule-1` as the page's second rule. */
const seen: SeenNames = {
  labels: new Map([["sensor.see", "see"]]),
  pages: new Map([[wandering.pageId, wandering]]),
  ruleLines: new Map([["rule-1", 2]]),
};

/** A conversation that has read nothing. */
const nothingSeen: SeenNames = { labels: new Map(), pages: new Map(), ruleLines: new Map() };

/** Places standing `rule-1` at `line` of {@link wandering}, and nothing else anywhere. */
function placing(line: number, reveal: BrainPlaces["reveal"] = () => {}): BrainPlaces {
  return {
    locateRule: (ruleId) => (ruleId === "rule-1" ? { pageId: wandering.pageId, line } : undefined),
    hasPage: (pageId) => pageId === wandering.pageId,
    reveal,
    onChange: () => () => {},
  };
}

/** `text` as the message of an assistant whose conversation has seen `names`, over the document `places` reads. */
function draw(text: string, names: SeenNames, places?: BrainPlaces): string {
  return renderToStaticMarkup(
    <SafeMarkdown text={text} renderReference={referenceRenderer(names, () => undefined, places)} />
  );
}

/** Each rule and page drawn in `markup`: its element, its id, and the word it reads by. */
function chips(markup: string): (readonly [string | undefined, string | undefined, string | undefined])[] {
  return [
    ...markup.matchAll(
      /<(button|span)[^>]*data-assistant-reference-id="([^"]*)"[^>]*><span data-assistant-reference-word[^>]*>([^<]*)</g
    ),
  ].map(([, element, id, word]) => [element, id, word]);
}

const namingBoth = "`rule:rule-1` fired, and I went to `page:page-wandering`";

describe("a chip of something the assistant names", () => {
  test("reads a tile by the word it was seen under", () => {
    const markup = draw("my `tile:sensor.see` saw it", seen);

    assert.match(markup, /data-assistant-tile="sensor\.see"/);
    assert.match(markup, /data-assistant-tile-word[^>]*>see</);
  });

  test("can be tapped where the document holds the rule or the page", () => {
    assert.deepEqual(chips(draw(namingBoth, seen, placing(2))), [
      ["button", "rule-1", "rule 2"],
      ["button", wandering.pageId, wandering.name],
    ]);
  });

  test("is the name alone where there is no document to show", () => {
    assert.deepEqual(chips(draw(namingBoth, seen)), [
      ["span", "rule-1", "rule 2"],
      ["span", wandering.pageId, wandering.name],
    ]);
  });

  test("numbers a rule from the document over what the conversation read", () => {
    assert.deepEqual(chips(draw("`rule:rule-1`", seen, placing(7))), [["button", "rule-1", "rule 7"]]);
  });

  test("keeps the number the conversation read for a rule the document no longer holds", () => {
    const places: BrainPlaces = { ...placing(7), locateRule: () => undefined };

    assert.deepEqual(chips(draw("`rule:rule-1`", seen, places)), [["span", "rule-1", "rule 2"]]);
  });

  test("is not drawn for something neither has ever seen", () => {
    const markup = draw("`tile:gone`, `rule:gone` and `page:gone`", nothingSeen, placing(2));

    assert.doesNotMatch(markup, /data-assistant-(?:reference|tile)/);
  });
});

describe("words linked to something of the document", () => {
  test("are drawn as those words, which the person can tap", () => {
    const markup = draw(
      "Now [the first](rule:rule-1) waits, then [the second](`page:page-wandering`).",
      nothingSeen,
      placing(2)
    );

    assert.deepEqual(
      [
        ...markup.matchAll(
          /<span role="button" tabindex="0"[^>]*data-assistant-reference-id="([^"]*)"[^>]*>([^<]*)<\/span>/g
        ),
      ].map(([, id, words]) => [id, words]),
      [
        ["rule-1", "the first"],
        [wandering.pageId, "the second"],
      ]
    );
  });

  test("are plain text where there is nothing to show for them", () => {
    const cases: readonly (readonly [string, BrainPlaces | undefined])[] = [
      ["See [these words](rule:rule-gone).", placing(2)],
      ["See [these words](page:page-gone).", placing(2)],
      ["See [these words](rule:rule-1).", undefined],
      ["See [these words](tile:tile.sensor).", placing(2)],
      ["See [these words](cannot).", placing(2)],
      ["See [these words](javascript:steal(1)", placing(2)],
    ];
    for (const [text, places] of cases) {
      const markup = draw(text, nothingSeen, places);

      assert.match(markup, />See these words\.?</, text);
      assert.doesNotMatch(markup, /data-assistant-reference/, text);
    }
  });
});

describe("a tap", () => {
  test("shows the rule or the page, from its chip and from words linked to it", () => {
    const shown: EditedBrainPlace[] = [];
    const drawReference = referenceRenderer(
      seen,
      () => undefined,
      placing(2, (place) => shown.push(place))
    );
    const tap = (span: MarkdownReferenceSpan): void =>
      (drawReference(span) as ReactElement<{ onActivate: () => void }>).props.onActivate();

    for (const words of [undefined, "these words"]) {
      tap({ kind: "reference", form: "rule", id: "rule-1", words });
      tap({ kind: "reference", form: "page", id: wandering.pageId, words });
    }

    const [rule, page] = [{ pageId: wandering.pageId, ruleId: "rule-1" }, { pageId: wandering.pageId }];
    assert.deepEqual(shown, [rule, page, rule, page]);
  });

  test("is answered alike by Enter and Space on linked words, and by no other key", () => {
    const answered: string[] = [];
    let pressed = "";
    const link = ReferenceLink({ form: "rule", id: "rule-1", words: "it", onActivate: () => answered.push(pressed) });
    for (pressed of ["Enter", " ", "Tab", "a"]) link.props.onKeyDown({ key: pressed, preventDefault: () => {} });

    assert.deepEqual(answered, ["Enter", " "]);
  });
});

describe("a message as one line of plain words", () => {
  const cases: readonly (readonly [string, string, string])[] = [
    ["loses its marks and its lines", "They **run**.\n\n- fast\n- far", "They run. fast far"],
    ["names a tile and a rule as they were seen", "`tile:sensor.see` is in `rule:rule-1`", "see is in rule 2"],
    ["keeps the words linked to a rule", "Look at [the first one](rule:rule-1)", "Look at the first one"],
    ["leaves out what was never seen", "Uses `tile:unknown` now", "Uses now"],
  ];
  for (const [name, message, words] of cases) {
    test(name, () => assert.equal(plainWords(message, seen), words));
  }
});
