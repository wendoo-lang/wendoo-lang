/**
 * Pins the markup of the tile dial: which tiles it offers and in which parts,
 * the roles and names they carry, and what marks a tile. Where the tiles stand
 * is set on the live elements and is covered as geometry
 * (`tile-dial-geometry.spec.ts`).
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { type BrainServices, type IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import {
  type CandidateEntry,
  candidateAccessibleName,
  tileCandidateGroup,
  tileCandidateGroupNames,
} from "./candidate-strip-model";
import { type DialPart, dialOptionId, dialParts, TileDial } from "./TileDial";
import { makeActuator, makeSensor } from "./test-only-rule-fixtures";
import { dialLayout } from "./tile-dial-geometry";

const config: BrainEditorConfig = { dataTypeIcons: new Map(), dataTypeNames: new Map(), customLiteralTypes: [] };
const layout = dialLayout(390, 760);

let sensors: CandidateEntry[];
let actuators: CandidateEntry[];

function entry(tileDef: IBrainTileDef, viaConversion = false): CandidateEntry {
  const label = tileDef.metadata?.label ?? tileDef.tileId;
  return { candidate: { key: tileDef.tileId, tileDef, label, group: tileCandidateGroup(tileDef), viaConversion } };
}

before(() => {
  const services: BrainServices = __test__createBrainServices();
  sensors = [1, 2, 3, 4, 5].map((n) => entry(makeSensor(services, `dial-sensor-${n}`), n === 5));
  actuators = [1, 2, 3, 4].map((n) => entry(makeActuator(services, `dial-actuator-${n}`)));
});

function sections(...groups: CandidateEntry[][]) {
  return groups.map((entries) => {
    const group = entries[0]?.candidate.group ?? "other";
    return { key: group, group, entries };
  });
}

function render(parts: readonly DialPart[], props: Partial<ComponentProps<typeof TileDial>> = {}): string {
  return renderToStaticMarkup(
    <BrainEditorProvider config={config}>
      <TileDial
        id="dial"
        layout={layout}
        parts={parts}
        side={RuleSide.When}
        onChoose={() => {}}
        onTurnedByHand={() => {}}
        {...props}
      />
    </BrainEditorProvider>
  );
}

/** The opening tags in `markup` carrying `role`, in order. */
function tags(markup: string, role: string): string[] {
  return [...markup.matchAll(/<[a-z]+ [^>]*>/g)].map(([tag]) => tag).filter((tag) => tag.includes(`role="${role}"`));
}

function attribute(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1];
}

describe("the parts of the dial's list", () => {
  test("the suggestions lead every group that holds a tile", () => {
    const parts = dialParts(sensors.slice(0, 2), sections(sensors, [], actuators), layout);
    assert.deepEqual(
      parts.map((part) => [part.isSuggestions === true, part.entries]),
      [
        [true, sensors.slice(0, 2)],
        [false, sensors],
        [false, actuators],
      ]
    );
  });

  test("the suggestions are left out where every tile is in view at once", () => {
    assert.deepEqual(
      dialParts(sensors.slice(0, 2), sections(sensors), layout).map((part) => part.entries),
      [sensors]
    );
  });
});

describe("the dial's markup", () => {
  test("every tile is an option of the listbox, in a group named for its part", () => {
    const parts = dialParts(sensors.slice(0, 2), sections(sensors, actuators), layout);
    const markup = render(parts);
    const candidates = parts.flatMap((part) => part.entries).map(({ candidate }) => candidate);

    assert.equal(tags(markup, "listbox").length, 1);
    assert.deepEqual(
      tags(markup, "option").map((tag) => [attribute(tag, "id"), attribute(tag, "aria-label")]),
      candidates.map((candidate, index) => [dialOptionId("dial", index), candidateAccessibleName(candidate, undefined)])
    );
    assert.deepEqual(
      tags(markup, "group").map((tag) => attribute(tag, "aria-label")),
      [parts[0].name, tileCandidateGroupNames.sensor, tileCandidateGroupNames.actuator]
    );
  });

  test("the ringed tile is the listbox's active option, and the only one selected", () => {
    const markup = render(dialParts([], sections(sensors), layout), { ringedIndex: 3 });
    const selected = tags(markup, "option").filter((tag) => attribute(tag, "aria-selected") === "true");

    assert.deepEqual(
      selected.map((tag) => attribute(tag, "id")),
      [dialOptionId("dial", 3)]
    );
    assert.equal(attribute(tags(markup, "listbox")[0], "aria-activedescendant"), dialOptionId("dial", 3));
    assert.equal(attribute(tags(render([]), "listbox")[0], "aria-activedescendant"), undefined);
  });

  test("the tile a choice would replace is marked in each part that offers it", () => {
    const parts = dialParts(sensors.slice(0, 2), sections(sensors, actuators), layout);
    const markup = render(parts, { markedTileId: sensors[1].candidate.tileDef.tileId });
    const marked = tags(markup, "option").filter((tag) => attribute(tag, "aria-current") === "true");

    assert.deepEqual(
      marked.map((tag) => attribute(tag, "id")),
      [dialOptionId("dial", 1), dialOptionId("dial", 3)]
    );
  });

  test("only a tile that fits by converting its value has a dashed edge", () => {
    const dashed = tags(render(dialParts([], sections(sensors), layout)), "option").map((tag) =>
      (attribute(tag, "style") ?? "").includes("dashed")
    );
    assert.deepEqual(dashed, [false, false, false, false, true]);
  });

  test("a dial with no tile shows the line it was given", () => {
    const markup = render([], { emptyLine: <i data-empty-line="" /> });
    assert.ok(markup.includes("data-empty-line"));
    assert.equal(tags(markup, "option").length, 0);
  });
});
