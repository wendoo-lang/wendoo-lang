/**
 * Core's timing shapers `sustained`, `linger` and `cooldown` reach the
 * assistant through the tools every tile reaches it by, with no code of their
 * own. `read_catalog` lists each as a shaper that reads and produces a bit, on
 * the WHEN side, whose argument grammar shows its one optional bare number
 * with the unit and the default it declares. A rehearsal by staged changes
 * that runs well past the duration shows `sustained` holding a short press
 * back and letting a long one through, in its own dispatch entries.
 *
 * The brain is the fake target's: `signal` a Boolean sensor the scenario
 * holds on or off, `emit` an actuator. The fake target thinks every sixtieth
 * of a second, so a second is sixty thinks; the assertions read thinks well
 * clear of where the duration ends.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CoreHostActions, CoreTypeIds, mkShaperTileId } from "@wendoo/core/runtime";
import type { DispatchObservation } from "../target/adapter.js";
import { FakeActionKeys } from "../testing/fake-module.js";
import { createTargetAdapter, FAKE_INPUT_KIND, FAKE_SUBJECT, ruleIdAt } from "../testing/index.js";
import { proposeEdit } from "./propose-edit.js";
import { catalogTiles, readCatalog } from "./read-catalog.js";
import { createAuthoringWorkspace } from "./workspace.js";

const kTiming = [CoreHostActions.Sustained, CoreHostActions.Linger, CoreHostActions.Cooldown];
const kSignal = `tile.sensor->${FakeActionKeys.Signal}`;
const kEmit = `tile.actuator->${FakeActionKeys.Emit}`;

describe("core's timing shapers `sustained`, `linger` and `cooldown` through the assistant's tools", () => {
  test("read_catalog lists each as a bit shaper on the WHEN side taking an optional number of seconds, 1 when left out", () => {
    const workspace = createAuthoringWorkspace(createTargetAdapter(), "timing shaper brain");
    const tiles = catalogTiles(readCatalog(workspace, {}));
    for (const { key } of kTiming) {
      const tile = tiles.find((listed) => listed.tileId === mkShaperTileId(key));
      assert.ok(tile, `the catalog lists ${key}`);
      assert.equal(tile.kind, "shaper");
      assert.equal(tile.reads, "bit");
      assert.equal(tile.produces, "bit");
      assert.equal(tile.outputType, CoreTypeIds.Boolean);
      assert.deepEqual(tile.placement, ["when"]);
      assert.equal(tile.args, `any-order(optional(seconds:${CoreTypeIds.Number}(seconds)=1))`, key);
    }
  });

  test("a rehearsal by staged changes shows `sustained` holding a short press back and letting a long one through", async () => {
    const workspace = createAuthoringWorkspace(createTargetAdapter(), "timing shaper brain");
    const ruleId = ruleIdAt(workspace.brainDef, "0/0");
    const when = proposeEdit(workspace, {
      op: "placeTiles",
      ruleId,
      side: "when",
      tileIds: [kSignal, mkShaperTileId(CoreHostActions.Sustained.key)],
    });
    assert.equal(when.ok, true, JSON.stringify(when));
    const placed = proposeEdit(workspace, { op: "placeTiles", ruleId, side: "do", tileIds: [kEmit] });
    assert.equal(placed.ok, true, JSON.stringify(placed));
    // A half-second press from think 10 to 39, then a press from think 50 to the end, 100 thinks long.
    const run = await createTargetAdapter().run({
      brainDef: workspace.brainDef,
      scenario: {
        seed: 20261217,
        subject: FAKE_SUBJECT,
        inputs: [
          { kind: FAKE_INPUT_KIND, at: 0, value: false },
          { kind: FAKE_INPUT_KIND, at: 10, value: true },
          { kind: FAKE_INPUT_KIND, at: 40, value: false },
          { kind: FAKE_INPUT_KIND, at: 50, value: true },
        ],
      },
      thinks: 150,
    });
    const onThink = (action: string) =>
      run.observations.map((think) => think.dispatches.filter((d: DispatchObservation) => d.action === action));
    const sustained = onThink(CoreHostActions.Sustained.key).map((dispatches) =>
      dispatches.map((d) => `${d.args.join(",")}|${d.output}`)
    );
    const emits = onThink(FakeActionKeys.Emit).map((dispatches) => dispatches.length);

    for (const think of [5, 45]) assert.deepEqual(sustained[think], ["signal=false|produced=false"], `think ${think}`);
    for (const think of [10, 39, 50, 100]) {
      assert.deepEqual(sustained[think], ["signal=true|produced=false"], `think ${think}`);
    }
    for (const think of [120, 149]) assert.deepEqual(sustained[think], ["signal=true|produced=true"], `think ${think}`);
    assert.ok(
      emits.slice(0, 101).every((count) => count === 0),
      "no emit before the long press has lasted a second"
    );
    assert.ok(
      emits.slice(120).every((count) => count === 1),
      "an emit on every think once it has"
    );
  });
});
