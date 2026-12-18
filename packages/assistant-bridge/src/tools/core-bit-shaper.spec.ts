/**
 * Core's bit shapers `invert`, `latch`, `toggle` and `nth` reach the
 * assistant through the tools every tile reaches it by, with no code of their
 * own. `read_catalog` lists each as a shaper that reads and produces a bit, on
 * the WHEN side. `propose_edit` refuses an action that needs the WHEN result
 * after a chain holding `invert` anywhere, with the code the editor reports,
 * because `invert` declares that it inverts and such a chain gives no WHEN
 * result; after `latch`, `toggle` and `nth` it places it. A rehearsal by
 * staged changes shows `toggle` holding the rule on from one rise of the
 * signal to the next.
 *
 * The brain is the fake target's: `signal` a Boolean sensor the scenario
 * holds on or off, `emit` an actuator. Beside the fake target's module this
 * file installs `say`, an actuator that needs a Boolean WHEN result.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type CreateHostActuatorOptions, createHostActuator, type WendooModule } from "@wendoo/core/app";
import { ParseDiagCode } from "@wendoo/core/brain/compiler";
import {
  bag,
  CoreHostActions,
  CoreTypeIds,
  mkCallDef,
  mkShaperTileId,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import type { DispatchObservation, TargetAdapter } from "../target/adapter.js";
import { FakeActionKeys } from "../testing/fake-module.js";
import { createTargetAdapter, FAKE_INPUT_KIND, FAKE_SUBJECT, ruleIdAt } from "../testing/index.js";
import { proposeEdit } from "./propose-edit.js";
import { catalogTiles, readCatalog } from "./read-catalog.js";
import type { TileRunEntry } from "./tool-schemas.js";
import { type AuthoringWorkspace, createAuthoringWorkspace } from "./workspace.js";

const kInvert = mkShaperTileId(CoreHostActions.Invert.key);
const kLatch = mkShaperTileId(CoreHostActions.Latch.key);
const kToggle = mkShaperTileId(CoreHostActions.Toggle.key);
const kNth = mkShaperTileId(CoreHostActions.Nth.key);
const kOnce = mkShaperTileId(CoreHostActions.Once.key);
const kSignal = `tile.sensor->${FakeActionKeys.Signal}`;
const kEmit = `tile.actuator->${FakeActionKeys.Emit}`;
const kSayKey = "actuator.test.say";
const kSay = `tile.actuator->${kSayKey}`;

/** `say`: an actuator that needs a Boolean WHEN result. */
const sayActuator = {
  key: kSayKey,
  actionId: TARGET_ACTION_ID_BASE + 100,
  fnId: TARGET_FUNC_ID_BASE + 100,
  callDef: mkCallDef(bag()),
  fn: { exec: () => VOID_VALUE },
  isAsync: false,
  consumesWhenResult: CoreTypeIds.Boolean,
  metadata: { label: "say" },
} satisfies CreateHostActuatorOptions;

/** The fake target, with a module installing `say` beside its own. */
function adapterWithSay(): TargetAdapter {
  const base = createTargetAdapter();
  const sayModule: WendooModule = {
    id: "wendoo.assistant-bridge.test.say",
    install(api) {
      api.registerHostActuator(createHostActuator(sayActuator));
    },
  };
  return { ...base, modules: () => [...base.modules(), sayModule] };
}

/** A fresh workspace over the fake target with `say`, and the id of its one rule. */
function freshWorkspace(): { workspace: AuthoringWorkspace; ruleId: string } {
  const workspace = createAuthoringWorkspace(adapterWithSay(), "bit shaper brain");
  return { workspace, ruleId: ruleIdAt(workspace.brainDef, "0/0") };
}

/** Place `tileIds` at the end of `side` of `ruleId`, asserting the edit is accepted. */
function place(workspace: AuthoringWorkspace, ruleId: string, side: "when" | "do", tileIds: TileRunEntry[]): void {
  const result = proposeEdit(workspace, { op: "placeTiles", ruleId, side, tileIds });
  assert.equal(result.ok, true, JSON.stringify(result));
}

describe("core's bit shapers `invert`, `latch`, `toggle` and `nth` through the assistant's tools", () => {
  test("read_catalog lists each as a shaper that reads and produces a bit, on the WHEN side", () => {
    const { workspace } = freshWorkspace();
    const tiles = catalogTiles(readCatalog(workspace, {}));
    for (const tileId of [kInvert, kLatch, kToggle, kNth]) {
      const tile = tiles.find((listed) => listed.tileId === tileId);
      assert.ok(tile, `the catalog lists ${tileId}`);
      assert.equal(tile.kind, "shaper");
      assert.equal(tile.reads, "bit");
      assert.equal(tile.produces, "bit");
      assert.equal(tile.outputType, CoreTypeIds.Boolean);
      assert.deepEqual(tile.placement, ["when"]);
    }
  });

  test("propose_edit refuses an action needing the WHEN result after `invert`, wherever it stands in the chain", () => {
    for (const chain of [[kInvert], [kOnce, kInvert], [kInvert, kOnce], [kLatch, kInvert, kToggle]]) {
      const { workspace, ruleId } = freshWorkspace();
      place(workspace, ruleId, "when", [kSignal, ...chain]);
      const refused = proposeEdit(workspace, { op: "placeTiles", ruleId, side: "do", tileIds: [kSay] });
      assert.equal(refused.ok, false, chain.join(" "));
      assert.equal("code" in refused && refused.code, ParseDiagCode.TileWhenResultUnavailable, chain.join(" "));
    }
  });

  test("propose_edit places it after `latch`, `toggle` and `nth`, which give the signal's result", () => {
    for (const chain of [[kLatch], [kToggle], [kNth], [kOnce, kLatch, kToggle, kNth]]) {
      const { workspace, ruleId } = freshWorkspace();
      place(workspace, ruleId, "when", [kSignal, ...chain]);
      place(workspace, ruleId, "do", [kSay]);
    }
  });

  test("a rehearsal by staged changes shows `toggle` holding the rule on from one rise to the next", async () => {
    const { workspace, ruleId } = freshWorkspace();
    place(workspace, ruleId, "when", [kSignal, kToggle]);
    place(workspace, ruleId, "do", [kEmit]);
    // The signal is on for think 1 and from think 4 on: two rises, at 1 and at 4.
    const run = await workspace.adapter.run({
      brainDef: workspace.brainDef,
      scenario: {
        seed: 20261217,
        subject: FAKE_SUBJECT,
        inputs: [
          { kind: FAKE_INPUT_KIND, at: 0, value: false },
          { kind: FAKE_INPUT_KIND, at: 1, value: true },
          { kind: FAKE_INPUT_KIND, at: 2, value: false },
          { kind: FAKE_INPUT_KIND, at: 4, value: true },
        ],
      },
      thinks: 6,
    });
    const onThink = (action: string) =>
      run.observations.map((think) => think.dispatches.filter((d: DispatchObservation) => d.action === action));
    assert.deepEqual(
      onThink(CoreHostActions.Toggle.key).map((dispatches) => dispatches.map((d) => `${d.args.join(",")}|${d.output}`)),
      [
        ["signal=false|produced=false"],
        ["signal=true|produced=true"],
        ["signal=false|produced=true"],
        ["signal=false|produced=true"],
        ["signal=true|produced=false"],
        ["signal=true|produced=false"],
      ]
    );
    assert.deepEqual(
      onThink(FakeActionKeys.Emit).map((dispatches) => dispatches.length),
      [0, 1, 1, 1, 0, 0]
    );
  });
});
