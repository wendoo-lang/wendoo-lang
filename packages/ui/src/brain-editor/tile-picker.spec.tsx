/**
 * Pins the tile picker's search and what its bar and its dial say of the marked
 * tile. Structure only: roles, states, id references and the word a tile is
 * named by. What the keys do is pinned in `picker-keys.spec.ts`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { type BrainServices, RuleSide, RuleTriggerMode } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { createDefaultLocalizer } from "@wendoo/core/localization";
import { renderToStaticMarkup } from "react-dom/server";
import type { ArmedTileTarget } from "./ArmedTargetContext";
import { BrainEditorProvider } from "./BrainEditorContext";
import type { TileOfferingState } from "./hooks/useTileOffering";
import { dialOptionId } from "./TileDial";
import { makeBrain, makeSensor, PickerSurface } from "./test-only-rule-fixtures";
import { type CandidateEntry, tileCandidateGroup } from "./tile-offering-model";
import { triggerModeLabel } from "./trigger-mode";

let services: BrainServices;
let offered: CandidateEntry[];

before(() => {
  services = __test__createBrainServices();
  offered = ["picker-see", "picker-hear", "picker-smell"].map((label) => {
    const tileDef = makeSensor(services, label);
    const group = tileCandidateGroup(tileDef);
    return { candidate: { key: label, tileDef, label, group, viaConversion: false } };
  });
});

/**
 * The picker armed on the first of the offered tiles, placed on a WHEN side, at
 * `mode`, or on the empty DO side where `rule` names that one.
 */
function render(
  mode: ArmedTileTarget["mode"],
  state: Partial<TileOfferingState> = {},
  rule: { side?: RuleSide; trigger?: RuleTriggerMode } = {}
): string {
  const { ruleDef } = makeBrain(services, [offered[0].candidate.tileDef], []);
  ruleDef.setTrigger(rule.trigger ?? RuleTriggerMode.When);
  const target: ArmedTileTarget = {
    ruleDef,
    side: rule.side ?? RuleSide.When,
    mode,
    tileIndex: mode === "append" ? undefined : 0,
    anchorTileIndex: 0,
    onTileSelected: () => {},
  };
  const sections = [{ key: "sensor", group: "sensor" as const, entries: offered }];
  return renderToStaticMarkup(
    <BrainEditorProvider config={{ dataTypeIcons: new Map(), dataTypeNames: new Map(), customLiteralTypes: [] }}>
      <PickerSurface target={target} state={{ sections, ...state }} />
    </BrainEditorProvider>
  );
}

/** The opening tags in `markup` that carry `marker`. */
function tags(markup: string, marker: string): string[] {
  return [...markup.matchAll(/<[a-z]+ [^>]*>/g)].map(([tag]) => tag).filter((tag) => tag.includes(marker));
}

function attribute(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1];
}

/** The labels of the tiles the dial holds, in order, read off the end of their names. */
function dialLabels(markup: string): (string | undefined)[] {
  return tags(markup, 'role="option"').map((tag) => attribute(tag, "aria-label")?.split(": ").pop());
}

describe("the search", () => {
  test("stands a box in the place of the group names, over the full dial until it holds text", () => {
    const closed = render("append");
    const open = render("append", { search: "" });

    assert.equal(tags(closed, 'role="combobox"').length, 0);
    assert.equal(tags(closed, "data-picker-search=").length, 1);
    assert.equal(tags(open, 'role="combobox"').length, 1);
    assert.equal(tags(open, "data-picker-search=").length, 0);
    assert.deepEqual(dialLabels(open), dialLabels(closed));
  });

  test("narrows the dial to the matches, in their order, and rings the first", () => {
    const markup = render("append", { search: "e", matches: [offered[2], offered[0]] });
    const box = tags(markup, 'role="combobox"')[0];

    assert.deepEqual(dialLabels(markup), ["picker-smell", "picker-see"]);
    assert.equal(attribute(box, "aria-controls"), "picker-dial");
    assert.equal(attribute(box, "aria-activedescendant"), dialOptionId("picker-dial", 0));
    assert.equal(tags(markup, 'aria-selected="true"').length, 1);
  });

  test("text that matches no tile shows a line in place of the tiles, and rings none", () => {
    const markup = render("append", { search: "zzz", matches: [] });
    const box = tags(markup, 'role="combobox"')[0];

    assert.equal(tags(markup, "data-picker-empty=").length, 1);
    assert.deepEqual(dialLabels(markup), []);
    assert.equal(attribute(box, "aria-invalid"), "true");
    assert.equal(attribute(box, "aria-expanded"), "false");
    assert.equal(attribute(box, "aria-activedescendant"), undefined);
  });
});

describe("the side switch", () => {
  const halves = (markup: string) => tags(markup, "data-picker-side=");

  test("has a half for each side in the rule's order, the armed side's pressed", () => {
    const expected = [RuleSide.When, RuleSide.Do].map(String);
    for (const side of [RuleSide.When, RuleSide.Do]) {
      const switched = halves(render("append", {}, { side }));
      assert.deepEqual(
        switched.map((tag) => attribute(tag, "data-picker-side")),
        expected
      );
      assert.deepEqual(
        switched
          .filter((tag) => attribute(tag, "aria-pressed") === "true")
          .map((tag) => attribute(tag, "data-picker-side")),
        [String(side)]
      );
    }
  });

  test("names its first half by the rule's trigger word", () => {
    for (const trigger of [RuleTriggerMode.When, RuleTriggerMode.Otherwise, RuleTriggerMode.Then]) {
      const markup = render("append", {}, { trigger });
      const word = triggerModeLabel(trigger, createDefaultLocalizer());
      assert.ok(attribute(halves(markup)[0], "aria-label")?.includes(word), word);
      assert.ok(markup.includes(`>${word}</span>`), word);
    }
  });

  test("is away while a search is open", () => {
    assert.equal(halves(render("append", { search: "" })).length, 0);
  });
});

describe("the marked tile", () => {
  test("is named by every position of the edit point and by Delete", () => {
    const markup = render("replace");
    const controls = [...tags(markup, "data-edit-point-position="), ...tags(markup, "data-picker-delete=")];
    assert.equal(controls.length, 4);
    for (const tag of controls) assert.ok(attribute(tag, "aria-label")?.includes("picker-see"), tag);
  });

  test("is marked on the dial at Replace alone", () => {
    assert.equal(tags(render("replace"), 'aria-current="true"').length, 1);
    assert.equal(tags(render("insert"), 'aria-current="true"').length, 0);
    assert.equal(tags(render("append"), 'aria-current="true"').length, 0);
  });
});
