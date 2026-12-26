/**
 * Core's shaper `once` reaches the assistant through the tools every tile
 * reaches it by, with no code of its own. `read_catalog` lists it as a bit
 * shaper of the WHEN side. `suggest_tiles` offers it where the picker does,
 * and not after itself, since it cannot repeat. `propose_edit` places it where
 * the compiler accepts it, after itself included, and refuses it where the
 * compiler does. A rehearsal records its dispatches and fires the rule once
 * per rise of the signal.
 *
 * The brain is the fake target's: `signal` a Boolean sensor the scenario
 * holds on or off, `emit` an actuator.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ParseDiagCode } from "@wendoo/core/brain/compiler";
import { CoreHostActions, CoreTypeIds, mkShaperTileId } from "@wendoo/core/runtime";
import type { DispatchObservation } from "../target/adapter.js";
import { FakeActionKeys } from "../testing/fake-module.js";
import { createTargetAdapter, FAKE_INPUT_KIND, FAKE_SUBJECT, ruleIdAt } from "../testing/index.js";
import { proposeEdit } from "./propose-edit.js";
import { catalogTiles, readCatalog } from "./read-catalog.js";
import { type SuggestionView, suggestTiles } from "./suggest-tiles.js";
import type { TileRunEntry } from "./tool-schemas.js";
import { type AuthoringWorkspace, createAuthoringWorkspace } from "./workspace.js";

const kOnce = mkShaperTileId(CoreHostActions.Once.key);
const kSignal = `tile.sensor->${FakeActionKeys.Signal}`;
const kEmit = `tile.actuator->${FakeActionKeys.Emit}`;

/** A fresh fake-target workspace and the id of its one rule. */
function freshWorkspace(): { workspace: AuthoringWorkspace; ruleId: string } {
  const workspace = createAuthoringWorkspace(createTargetAdapter(), "once brain");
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

describe("core's `once` through the assistant's tools", () => {
  test("read_catalog lists it as a shaper that reads and produces a bit, on the WHEN side", () => {
    const { workspace } = freshWorkspace();
    const once = catalogTiles(readCatalog(workspace, {})).find((tile) => tile.tileId === kOnce);
    assert.ok(once, "the catalog lists once");
    assert.equal(once.kind, "shaper");
    assert.equal(once.reads, "bit");
    assert.equal(once.produces, "bit");
    assert.equal(once.outputType, CoreTypeIds.Boolean);
    assert.deepEqual(once.placement, ["when"]);
  });

  test("suggest_tiles offers it after a WHEN side's signal, and not at its start or on a DO side", () => {
    const { workspace, ruleId } = freshWorkspace();
    assert.ok(!offeredAtEnd(workspace, ruleId, "when").includes(kOnce), "an empty WHEN side");
    place(workspace, ruleId, "when", [kSignal]);
    place(workspace, ruleId, "do", [kEmit]);
    assert.ok(offeredAtEnd(workspace, ruleId, "when").includes(kOnce), "after the signal");
    assert.ok(!offeredAtEnd(workspace, ruleId, "do").includes(kOnce), "after emit");
  });

  test("suggest_tiles does not offer it after itself, and propose_edit places it there", () => {
    const { workspace, ruleId } = freshWorkspace();
    place(workspace, ruleId, "when", [kSignal, kOnce]);
    assert.ok(!offeredAtEnd(workspace, ruleId, "when").includes(kOnce), "after signal once");
    place(workspace, ruleId, "when", [kOnce]);
  });

  test("propose_edit places it after the signal and refuses it on a DO side", () => {
    const { workspace, ruleId } = freshWorkspace();
    place(workspace, ruleId, "when", [kSignal, kOnce]);
    const refused = proposeEdit(workspace, { op: "placeTiles", ruleId, side: "do", tileIds: [kEmit, kOnce] });
    assert.equal(refused.ok, false);
    assert.equal("code" in refused && refused.code, ParseDiagCode.TilePlacementSideMismatch);
  });

  test("a rehearsal records each dispatch of it and fires the rule once per rise of the signal", async () => {
    const { workspace, ruleId } = freshWorkspace();
    place(workspace, ruleId, "when", [kSignal, kOnce]);
    place(workspace, ruleId, "do", [kEmit]);
    // The signal is on for thinks 1 to 3 and from think 5 on.
    const run = await createTargetAdapter().run({
      brainDef: workspace.brainDef,
      scenario: {
        seed: 20261216,
        subject: FAKE_SUBJECT,
        inputs: [
          { kind: FAKE_INPUT_KIND, at: 0, value: false },
          { kind: FAKE_INPUT_KIND, at: 1, value: true },
          { kind: FAKE_INPUT_KIND, at: 4, value: false },
          { kind: FAKE_INPUT_KIND, at: 5, value: true },
        ],
      },
      thinks: 7,
    });
    const onThink = (action: string) =>
      run.observations.map((think) => think.dispatches.filter((d: DispatchObservation) => d.action === action));
    const once = onThink(CoreHostActions.Once.key);
    assert.deepEqual(
      once.map((dispatches) => dispatches.map((d) => `${d.args.join(",")}|${d.output}`)),
      [
        ["signal=false|produced=false"],
        ["signal=true|produced=true"],
        ["signal=true|produced=false"],
        ["signal=true|produced=false"],
        ["signal=false|produced=false"],
        ["signal=true|produced=true"],
        ["signal=true|produced=false"],
      ]
    );
    assert.deepEqual(
      onThink(FakeActionKeys.Emit).map((dispatches) => dispatches.length),
      [0, 1, 0, 0, 0, 1, 0]
    );
  });
});
