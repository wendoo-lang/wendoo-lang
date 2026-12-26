/**
 * A shaper compiled from user code reaches the assistant through the bundle it
 * was compiled into, as a compiled sensor or actuator does. The bundle here is
 * built by hand in the shape a project compile produces: one bit to bit shaper,
 * `pass`, whose tile carries the user identity of its compilation root and
 * whose action is a bytecode artifact of kind `shaper`. Its entry takes the
 * signal as its one parameter, the shaper having no slots of its own, and
 * returns it, so `pass` hands on the bit it reads.
 *
 * The brain is the fake target's: its one rule reads `signal`, held on by the
 * scenario, through `pass`, and drives `emit`. `read_catalog` lists `pass`
 * from the bundle with what it reads and produces, and a rehearsal carrying
 * the bundle records each dispatch of it with the signal it read and the
 * signal it produced, as `produced=<value>`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CompiledActionArtifact, CompiledActionBundle, TileDefinitionInput } from "@wendoo/core/app";
import { Dict, List } from "@wendoo/core/app";
import { BrainTileShaperDef } from "@wendoo/core/brain/tiles";
import {
  BYTECODE_VERSION,
  bag,
  CoreTypeIds,
  mkShaperCallDef,
  mkShaperTileId,
  NIL_VALUE,
  Op,
  type ShaperSignature,
} from "@wendoo/core/runtime";
import type { SimulationRun } from "../target/adapter.js";
import { FakeActionKeys } from "../testing/fake-module.js";
import { createTargetAdapter, FAKE_INPUT_KIND, FAKE_SUBJECT, ruleIdAt } from "../testing/index.js";
import { proposeEdit } from "../tools/propose-edit.js";
import { catalogTiles, readCatalog } from "../tools/read-catalog.js";
import { type AuthoringWorkspace, createAuthoringWorkspace } from "../tools/workspace.js";

/** Namespace of the compilation root that owns `pass`. */
const kNamespace = "wendoo-lang/assistant-bridge-bytecode-shaper";

/** Action key of `pass`, which names no target's own action. */
const kPassKey = "assistant-bridge.bytecode-shaper::pass";

const kPass = mkShaperTileId(kPassKey);
const kSignal = `tile.sensor->${FakeActionKeys.Signal}`;
const kEmit = `tile.actuator->${FakeActionKeys.Emit}`;
const kBitToBit: ShaperSignature = { reads: "bit", produces: "bit" };

/** `pass` takes no argument of its own; slot 0 is its signal. */
const callDef = mkShaperCallDef(bag());

/** The bytecode artifact of `pass`: an entry returning its one parameter, the signal. */
function passArtifact(): CompiledActionArtifact {
  return {
    version: BYTECODE_VERSION,
    functions: List.from([
      { code: List.from([{ op: Op.LOAD_LOCAL, a: 0 }, { op: Op.RET }]), numParams: 1, name: "entry" },
    ]),
    constantPools: {
      numbers: List.empty<number>(),
      strings: List.empty<string>(),
      values: List.from([NIL_VALUE]),
    },
    variableNames: List.empty(),
    entryPoint: 0,
    key: kPassKey,
    kind: "shaper",
    callDef,
    outputType: CoreTypeIds.Boolean,
    isAsync: false,
    numStateSlots: 0,
    entryFuncId: 0,
    revisionId: `${kPassKey}.rev1`,
  };
}

/** A compiled action bundle carrying `pass`, owned by {@link kNamespace} and reporting it as its one root. */
function passBundle(): CompiledActionBundle {
  const actions = new Dict<string, CompiledActionArtifact>();
  actions.set(kPassKey, passArtifact());
  const tile: TileDefinitionInput = new BrainTileShaperDef(
    kPassKey,
    { key: kPassKey, kind: "shaper", callDef, isAsync: false, outputType: CoreTypeIds.Boolean, shaper: kBitToBit },
    { userIdentity: { namespace: kNamespace, actionId: "pass" } }
  );
  tile.provenance = { owners: [kNamespace] };
  return {
    revision: "assistant-bridge.bytecode-shaper.rev1",
    actions,
    tiles: [tile],
    roots: [{ namespace: kNamespace, closure: [] }],
  };
}

/** A fake-target workspace whose environment carries {@link passBundle}. */
function workspaceWithPass(): AuthoringWorkspace {
  const workspace = createAuthoringWorkspace(createTargetAdapter(), "bytecode shaper brain");
  workspace.environment.replaceActionBundle(passBundle());
  return workspace;
}

describe("a bytecode shaper compiled into a bundle", () => {
  test("read_catalog lists it from the bundle with what it reads and produces", () => {
    const pass = catalogTiles(readCatalog(workspaceWithPass(), {})).find((tile) => tile.tileId === kPass);
    assert.ok(pass, "the catalog lists pass");
    assert.equal(pass.kind, "shaper");
    assert.equal(pass.reads, "bit");
    assert.equal(pass.produces, "bit");
    assert.equal(pass.outputType, CoreTypeIds.Boolean);
    assert.deepEqual(pass.placement, ["when"]);
    assert.equal("canRepeat" in pass, false);
  });

  test("a rehearsal records each dispatch of it with the signal it read and the signal it produced", async () => {
    const workspace = workspaceWithPass();
    const ruleId = ruleIdAt(workspace.brainDef, "0/0");
    for (const [side, tileIds] of [
      ["when", [kSignal, kPass]],
      ["do", [kEmit]],
    ] as const) {
      const placed = proposeEdit(workspace, { op: "placeTiles", ruleId, side, tileIds: [...tileIds] });
      assert.equal(placed.ok, true, JSON.stringify(placed));
    }
    const actionBundle = workspace.environment.appliedActionBundle();
    assert.ok(actionBundle, "the workspace environment reports the bundle it carries");

    const run: SimulationRun = await createTargetAdapter().run({
      brainDef: workspace.brainDef,
      scenario: { seed: 20261220, subject: FAKE_SUBJECT, inputs: [{ kind: FAKE_INPUT_KIND, at: 0, value: true }] },
      thinks: 3,
      actionBundle,
    });

    const passes = run.observations.flatMap((think) => think.dispatches.filter((d) => d.action === kPassKey));
    assert.equal(passes.length, 3, "pass dispatched on every think");
    for (const dispatch of passes) {
      assert.deepEqual(dispatch.args, ["signal=true"]);
      assert.equal(dispatch.output, "produced=true");
      assert.equal(dispatch.ruleId, ruleId);
    }
    assert.equal(
      run.observations.flatMap((think) => think.dispatches.filter((d) => d.action === FakeActionKeys.Emit)).length,
      3,
      "the rule fired on the bit pass handed on"
    );
  });
});
