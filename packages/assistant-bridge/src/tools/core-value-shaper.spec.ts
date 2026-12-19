/**
 * Core's value shapers `count`, `threshold` and `mapped` reach the assistant
 * through the tools every tile reaches it by, with no code of their own:
 * `read_catalog` lists them as shapers producing a value on either side, and
 * `threshold`'s words `above` and `below`; `suggest_tiles` offers them after a
 * value on either side, and `threshold`'s words after it; `propose_edit` places
 * `threshold` with its words in either order and refuses `count` where no value
 * stands before it; and a rehearsal records `count`'s dispatches. For `mapped`,
 * `read_catalog` lists its four words and the assistant section of its
 * documentation, `suggest_tiles` offers its output words only once its input
 * `to` is placed and its input `to` only before, and `propose_edit` places its
 * words in any order after the input `to`. For `changed`, `read_catalog` lists
 * the kinds of type it reads, its word `by` and the assistant section of its
 * documentation, `suggest_tiles` offers it after a value and `by` after it,
 * `propose_edit` places it with `by` on either side, and a rehearsal records
 * its dispatches.
 *
 * The brain is the fake target's: `signal` a Boolean sensor of the WHEN side
 * the scenario holds on or off, which `threshold` reads as a number by the
 * Boolean-to-Number conversion, and `emit` an actuator taking a number
 * parameter `strength`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ParseDiagCode } from "@wendoo/core/brain/compiler";
import { tileContent } from "@wendoo/core/docs/en";
import { CoreHostActions, CoreParameterId, CoreTypeIds, mkParameterTileId, mkShaperTileId } from "@wendoo/core/runtime";
import type { DispatchObservation } from "../target/adapter.js";
import { FakeActionKeys, FakeTileIds } from "../testing/fake-module.js";
import { createTargetAdapter, FAKE_INPUT_KIND, FAKE_SUBJECT, ruleIdAt } from "../testing/index.js";
import { proposeEdit } from "./propose-edit.js";
import { catalogTiles, readCatalog } from "./read-catalog.js";
import { type SuggestionView, suggestTiles } from "./suggest-tiles.js";
import { assistantSectionFromMarkdown } from "./tile-descriptions.js";
import type { TileRunEntry } from "./tool-schemas.js";
import { type AuthoringWorkspace, createAuthoringWorkspace } from "./workspace.js";

const kCount = mkShaperTileId(CoreHostActions.Count.key);
const kThreshold = mkShaperTileId(CoreHostActions.Threshold.key);
const kAbove = mkParameterTileId(CoreParameterId.Above);
const kBelow = mkParameterTileId(CoreParameterId.Below);
const kMapped = mkShaperTileId(CoreHostActions.Mapped.key);
const [kFrom, kInputTo, kAs, kOutputTo] = [
  CoreParameterId.From,
  CoreParameterId.InputTo,
  CoreParameterId.As,
  CoreParameterId.OutputTo,
].map(mkParameterTileId);
const kChanged = mkShaperTileId(CoreHostActions.Changed.key);
const kBy = mkParameterTileId(CoreParameterId.By);
const kSignal = `tile.sensor->${FakeActionKeys.Signal}`;
const kEmit = `tile.actuator->${FakeActionKeys.Emit}`;
const kStrength = mkParameterTileId(FakeTileIds.Strength);
const kNumber = (value: number): TileRunEntry => ({ tileId: "tile.lit.factory->number", value });

/** A fresh fake-target workspace and the id of its one rule. */
function freshWorkspace(): { workspace: AuthoringWorkspace; ruleId: string } {
  const workspace = createAuthoringWorkspace(createTargetAdapter(), "value shaper brain");
  return { workspace, ruleId: ruleIdAt(workspace.brainDef, "0/0") };
}

/** Place `tileIds` at the end of `side` of `ruleId`, asserting the edit is accepted. */
function place(workspace: AuthoringWorkspace, ruleId: string, side: "when" | "do", tileIds: TileRunEntry[]): void {
  const result = proposeEdit(workspace, { op: "placeTiles", ruleId, side, tileIds });
  assert.equal(result.ok, true, JSON.stringify(result));
}

/** The tile ids `suggest_tiles` offers at the end of `side` of `ruleId`. */
function offeredAtEnd(workspace: AuthoringWorkspace, ruleId: string, side: "when" | "do"): string[] {
  const view = suggestTiles(workspace, { ruleId, side, mode: "insert" }) as SuggestionView;
  return [...view.exact, ...view.withConversion].map((tile) => tile.tileId);
}

/** The tile ids `suggest_tiles` offers at `position` of `side` of `ruleId`, after the tiles before it. */
function offeredAt(workspace: AuthoringWorkspace, ruleId: string, side: "when" | "do", position: number): string[] {
  const view = suggestTiles(workspace, { ruleId, side, mode: "insert", position }) as SuggestionView;
  return [...view.exact, ...view.withConversion].map((tile) => tile.tileId);
}

describe("core's `count` and `threshold` through the assistant's tools", () => {
  test("read_catalog lists them as shapers producing a value on either side, and `threshold`'s words", () => {
    const { workspace } = freshWorkspace();
    const tiles = catalogTiles(readCatalog(workspace, {}));
    const count = tiles.find((tile) => tile.tileId === kCount);
    assert.ok(count, "the catalog lists count");
    assert.equal(count.kind, "shaper");
    assert.equal(count.reads, "bit");
    assert.equal(count.produces, "value");
    assert.equal(count.outputType, CoreTypeIds.Number);
    assert.deepEqual(count.placement, ["when", "do"]);
    const threshold = tiles.find((tile) => tile.tileId === kThreshold);
    assert.ok(threshold, "the catalog lists threshold");
    assert.equal(threshold.kind, "shaper");
    assert.equal(threshold.reads, "value");
    assert.equal(threshold.inputType, CoreTypeIds.Number);
    assert.equal(threshold.produces, "value");
    assert.equal(threshold.outputType, CoreTypeIds.Boolean);
    assert.deepEqual(threshold.placement, ["when", "do"]);
    for (const word of [kAbove, kBelow]) {
      assert.equal(tiles.find((tile) => tile.tileId === word)?.kind, "parameter", word);
    }
  });

  test("suggest_tiles offers them after a value on either side, `threshold`'s words after it, and neither where a value starts", () => {
    const { workspace, ruleId } = freshWorkspace();
    const when = offeredAtEnd(workspace, ruleId, "when");
    assert.ok(!when.includes(kCount) && !when.includes(kThreshold), "an empty WHEN side");
    place(workspace, ruleId, "when", [kSignal]);
    place(workspace, ruleId, "do", [kEmit, kStrength, kNumber(5)]);
    for (const side of ["when", "do"] as const) {
      const offered = offeredAtEnd(workspace, ruleId, side);
      assert.ok(offered.includes(kCount) && offered.includes(kThreshold), `after the ${side} side's value`);
    }
    place(workspace, ruleId, "when", [kThreshold]);
    const words = offeredAtEnd(workspace, ruleId, "when");
    assert.ok(words.includes(kAbove) && words.includes(kBelow), "after threshold");
  });

  test("propose_edit places them with their words in either order, and refuses one where no value stands before it", () => {
    const { workspace, ruleId } = freshWorkspace();
    place(workspace, ruleId, "when", [kSignal, kThreshold, kBelow, kNumber(0), kAbove, kNumber(1)]);
    place(workspace, ruleId, "do", [kEmit, kStrength, kNumber(5), kCount]);
    const { workspace: fresh, ruleId: bare } = freshWorkspace();
    const atStart = proposeEdit(fresh, { op: "placeTiles", ruleId: bare, side: "when", tileIds: [kCount] });
    assert.equal(atStart.ok, false);
    assert.equal("code" in atStart && atStart.code, ParseDiagCode.ShaperWithoutSignal);
  });

  test("a rehearsal records each dispatch of `count`, which counts the signal's rises", async () => {
    const { workspace, ruleId } = freshWorkspace();
    place(workspace, ruleId, "when", [kSignal, kCount]);
    place(workspace, ruleId, "do", [kEmit]);
    // The signal is on for thinks 1 to 2 and from think 4 on.
    const run = await workspace.adapter.run({
      brainDef: workspace.brainDef,
      scenario: {
        seed: 20261217,
        subject: FAKE_SUBJECT,
        inputs: [
          { kind: FAKE_INPUT_KIND, at: 0, value: false },
          { kind: FAKE_INPUT_KIND, at: 1, value: true },
          { kind: FAKE_INPUT_KIND, at: 3, value: false },
          { kind: FAKE_INPUT_KIND, at: 4, value: true },
        ],
      },
      thinks: 6,
    });
    const counts = run.observations.map((think) =>
      think.dispatches
        .filter((d: DispatchObservation) => d.action === CoreHostActions.Count.key)
        .map((d) => `${d.args.join(",")}|${d.output}`)
    );
    assert.deepEqual(counts, [
      ["signal=false|produced=0"],
      ["signal=true|produced=1"],
      ["signal=true|produced=1"],
      ["signal=false|produced=1"],
      ["signal=true|produced=2"],
      ["signal=true|produced=2"],
    ]);
  });
});

describe("core's `mapped` through the assistant's tools", () => {
  test("read_catalog lists it as a Number to Number shaper on either side, with its four words and an assistant section", () => {
    const { workspace } = freshWorkspace();
    const tiles = catalogTiles(readCatalog(workspace, {}));
    const mapped = tiles.find((tile) => tile.tileId === kMapped);
    assert.ok(mapped, "the catalog lists mapped");
    assert.equal(mapped.kind, "shaper");
    assert.equal(mapped.reads, "value");
    assert.equal(mapped.inputType, CoreTypeIds.Number);
    assert.equal(mapped.produces, "value");
    assert.equal(mapped.outputType, CoreTypeIds.Number);
    assert.deepEqual(mapped.placement, ["when", "do"]);
    // The catalog caps the section at its length limit; whole, it fits within it.
    const section = assistantSectionFromMarkdown(tileContent["shaper-mapped"]!);
    assert.ok(section !== undefined, "the documentation carries an assistant section");
    assert.equal(mapped.assistant, section);
    assert.equal(
      mapped.args,
      `any-order(optional(${kFrom}=0), ${kInputTo}, if-matched(inHigh, optional(${kAs}=0)), if-matched(inHigh, optional(${kOutputTo}=1)))`
    );
    for (const word of [kFrom, kInputTo, kAs, kOutputTo]) {
      assert.equal(tiles.find((tile) => tile.tileId === word)?.kind, "parameter", word);
    }
  });

  test("suggest_tiles offers the input `to` and not the output words before the input `to` is placed, and the reverse after", () => {
    const { workspace, ruleId } = freshWorkspace();
    place(workspace, ruleId, "when", [kSignal, kMapped, kInputTo, kNumber(10)]);
    const before = offeredAt(workspace, ruleId, "when", 2);
    assert.ok(before.includes(kFrom) && before.includes(kInputTo), "after mapped: from and the input to");
    assert.ok(!before.includes(kAs) && !before.includes(kOutputTo), "after mapped: no output word");
    const after = offeredAtEnd(workspace, ruleId, "when");
    for (const word of [kFrom, kAs, kOutputTo]) assert.ok(after.includes(word), `after the input to: ${word}`);
    assert.ok(!after.includes(kInputTo), "after the input to: no second input to");
  });

  test("propose_edit places its words in any order after the input `to`, on either side", () => {
    const { workspace, ruleId } = freshWorkspace();
    const words = [kInputTo, kNumber(10), kOutputTo, kNumber(9), kAs, kNumber(0), kFrom, kNumber(1)];
    place(workspace, ruleId, "when", [kSignal, kMapped, ...words]);
    place(workspace, ruleId, "do", [kEmit, kStrength, kNumber(5), kMapped, kFrom, kNumber(0), ...words.slice(0, 6)]);
  });
});

describe("core's `changed` through the assistant's tools", () => {
  test("read_catalog lists it as a shaper of four kinds of type to Boolean on either side, with `by` and an assistant section", () => {
    const { workspace } = freshWorkspace();
    const tiles = catalogTiles(readCatalog(workspace, {}));
    const changed = tiles.find((tile) => tile.tileId === kChanged);
    assert.ok(changed, "the catalog lists changed");
    assert.equal(changed.kind, "shaper");
    assert.equal(changed.reads, "value");
    assert.deepEqual(changed.inputKinds, ["number", "boolean", "string", "enum"]);
    assert.equal(changed.inputType, undefined);
    assert.equal(changed.produces, "value");
    assert.equal(changed.outputType, CoreTypeIds.Boolean);
    assert.deepEqual(changed.placement, ["when", "do"]);
    // The catalog caps the section at its length limit; whole, it fits within it.
    const section = assistantSectionFromMarkdown(tileContent["shaper-changed"]!);
    assert.ok(section !== undefined, "the documentation carries an assistant section");
    assert.equal(changed.assistant, section);
    assert.equal(changed.args, `any-order(optional(${kBy}))`);
    assert.equal(tiles.find((tile) => tile.tileId === kBy)?.kind, "parameter");
  });

  test("suggest_tiles offers it after a value on either side and `by` after it, and not where a value starts", () => {
    const { workspace, ruleId } = freshWorkspace();
    assert.ok(!offeredAtEnd(workspace, ruleId, "when").includes(kChanged), "an empty WHEN side");
    place(workspace, ruleId, "when", [kSignal]);
    place(workspace, ruleId, "do", [kEmit, kStrength, kNumber(5)]);
    for (const side of ["when", "do"] as const) {
      assert.ok(offeredAtEnd(workspace, ruleId, side).includes(kChanged), `after the ${side} side's value`);
    }
    place(workspace, ruleId, "when", [kChanged]);
    assert.ok(offeredAtEnd(workspace, ruleId, "when").includes(kBy), "after changed");
  });

  test("propose_edit places it with `by` on either side", () => {
    const { workspace, ruleId } = freshWorkspace();
    place(workspace, ruleId, "when", [kSignal, kChanged, kBy, kNumber(1)]);
    place(workspace, ruleId, "do", [kEmit, kStrength, kNumber(5), kChanged, kBy, kNumber(2)]);
  });

  test("a rehearsal records each dispatch of `changed`: false on its first think, then true on each change", async () => {
    const { workspace, ruleId } = freshWorkspace();
    place(workspace, ruleId, "when", [kSignal, kChanged]);
    place(workspace, ruleId, "do", [kEmit]);
    // The signal is on for thinks 1 to 2 and from think 4 on.
    const run = await workspace.adapter.run({
      brainDef: workspace.brainDef,
      scenario: {
        seed: 20261218,
        subject: FAKE_SUBJECT,
        inputs: [
          { kind: FAKE_INPUT_KIND, at: 0, value: false },
          { kind: FAKE_INPUT_KIND, at: 1, value: true },
          { kind: FAKE_INPUT_KIND, at: 3, value: false },
          { kind: FAKE_INPUT_KIND, at: 4, value: true },
        ],
      },
      thinks: 6,
    });
    const answers = run.observations.map((think) =>
      think.dispatches
        .filter((d: DispatchObservation) => d.action === CoreHostActions.Changed.key)
        .map((d) => `${d.args.join(",")}|${d.output}`)
    );
    assert.deepEqual(answers, [
      ["signal=false|produced=false"],
      ["signal=true|produced=true"],
      ["signal=true|produced=false"],
      ["signal=false|produced=true"],
      ["signal=true|produced=true"],
      ["signal=true|produced=false"],
    ]);
  });
});
