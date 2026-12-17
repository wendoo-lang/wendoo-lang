/**
 * What a rehearsal records of a shaper's dispatch: the signal it read, and for
 * a synchronous shaper the signal it produced, as `produced=value`, the way a
 * call reports a declared output. An asynchronous shaper's entry carries the
 * signal it read and no produced value.
 *
 * The world runs the fake target's module with a module of two shapers beside
 * it: `flip`, synchronous, which inverts the bit it reads, and `later`,
 * asynchronous, which hands its bit on when its handle resolves at dispatch.
 * Its one rule reads the fake signal, held on, through one of them.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReadonlyList } from "@wendoo/core";
import type { ExecutionContext, IBrainDef, WendooModule, WendooModuleApi } from "@wendoo/core/app";
import type { IBrainTileDef } from "@wendoo/core/brain";
import type { BrainDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileShaperDef } from "@wendoo/core/brain/tiles";
import {
  type AsyncHandle,
  bag,
  FALSE_VALUE,
  type HostActionBinding,
  mkShaperActionDescriptor,
  mkShaperCallDef,
  NativeType,
  type ShaperSignature,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import { summarizeRun } from "../simulate/summarizer.js";
import type { DispatchObservation, SimulationRun } from "../target/adapter.js";
import { createFakeModule, FakeActionKeys } from "../testing/fake-module.js";
import { createAuthoringWorkspace } from "../tools/workspace.js";
import { createRehearsalAdapter, type RehearsalWorld, type WorldStaging } from "./index.js";

const kFlip = "shaper.rehearsal.flip";
const kLater = "shaper.rehearsal.later";
const kSubject = "shaper-subject";
const kBitToBit: ShaperSignature = { reads: "bit", produces: "bit" };

/** The module of the two shapers, registered on the environment's services as a host target's would be. */
function shaperModule(): WendooModule {
  return {
    id: "wendoo.assistant-bridge.shaper-test",
    install(api: WendooModuleApi): void {
      const services = api.brainServices;
      const register = (
        key: string,
        offset: number,
        binding: Omit<HostActionBinding, "binding" | "id" | "descriptor">
      ) => {
        const callDef = mkShaperCallDef(bag());
        const isAsync = binding.execAsync !== undefined;
        const exec = (binding.execAsync ?? binding.execSync) as never;
        const descriptor = mkShaperActionDescriptor(
          { id: TARGET_FUNC_ID_BASE + offset, name: key, callDef, isAsync, fn: { exec } },
          kBitToBit
        );
        services.runtime.functions.register(TARGET_FUNC_ID_BASE + offset, key, isAsync, { exec }, callDef);
        services.runtime.actions.register({
          ...binding,
          binding: "host",
          descriptor,
          id: TARGET_ACTION_ID_BASE + offset,
        });
        services.edit.tiles.registerTileDef(new BrainTileShaperDef(key, descriptor));
      };
      const bitOf = (v: Value): boolean => v.t === NativeType.Boolean && v.v;
      register(kFlip, 50, {
        execSync: (_ctx: ExecutionContext, args: ReadonlyList<Value>) =>
          bitOf(args.get(0)) ? FALSE_VALUE : TRUE_VALUE,
      });
      register(kLater, 51, {
        execAsync: (_ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle) => {
          handle.resolve(args.get(0));
        },
      });
    },
  };
}

/** A world of one participant whose signal is held on, its brain thinking once per step. */
class HeldSignalWorld implements RehearsalWorld {
  private readonly brain;
  private time = 0;
  private alive = true;

  constructor(staging: WorldStaging) {
    this.brain = staging.environment.createBrain(staging.subjectBrain, { context: { signal: true } });
    this.brain.startup();
    staging.observeSubject({ brain: this.brain, runs: () => true });
  }

  step(): void {
    this.brain.think(this.time);
    this.time += 1000 / 60;
  }

  subjectPresent(): boolean {
    return this.alive;
  }

  participants(): number {
    return this.alive ? 1 : 0;
  }

  brainsExecuted(): number {
    return 1;
  }

  shutdown(): void {
    this.alive = false;
    this.brain.shutdown();
  }
}

const adapter = createRehearsalAdapter({
  targetIdentity: "example-org/trg-shaper-test",
  manifest: { target: "a world with one signal", thing: "their signaller", provides: [] },
  tileDocs: () => new Map<string, string>(),
  driver: {
    modules: () => [createFakeModule(), shaperModule()],
    subjects: () => [kSubject],
    stage: (staging: WorldStaging) => Promise.resolve(new HeldSignalWorld(staging)),
  },
});

/** Rehearse a brain whose one rule is WHEN signal `shaperKey` DO chime, for `thinks` thinks. */
async function rehearseThrough(shaperKey: string, thinks: number): Promise<SimulationRun> {
  const workspace = createAuthoringWorkspace(adapter, "shaper brain");
  const brainDef: BrainDef = workspace.brainDef;
  const rule = brainDef.pages().get(0).children().get(0) as BrainRuleDef;
  const tile = (tileId: string): IBrainTileDef => {
    const found = workspace.environment.brainServices.edit.tiles.get(tileId);
    assert.ok(found, `tile ${tileId}`);
    return found;
  };
  rule.when().appendTile(tile(`tile.sensor->${FakeActionKeys.Signal}`));
  rule.when().appendTile(tile(`tile.shaper->${shaperKey}`));
  rule.do().appendTile(tile(`tile.actuator->${FakeActionKeys.Chime}`));
  return adapter.run({
    brainDef: brainDef as IBrainDef,
    scenario: { seed: 20261216, subject: kSubject, inputs: [] },
    thinks,
  });
}

/** Every dispatch of `action` the run recorded, in order. */
function dispatchesOf(run: SimulationRun, action: string): DispatchObservation[] {
  return run.observations.flatMap((think) => think.dispatches.filter((dispatch) => dispatch.action === action));
}

describe("a shaper's dispatch in a rehearsal", () => {
  test("a synchronous shaper's entry carries the signal it read and the signal it produced", async () => {
    const run = await rehearseThrough(kFlip, 2);
    const flips = dispatchesOf(run, kFlip);
    assert.equal(flips.length, 2);
    assert.deepEqual(flips[0]?.args, ["signal=true"]);
    assert.equal(flips[0]?.output, "produced=false");
    assert.ok(
      summarizeRun(run).dispatchTotals.includes(`${kFlip}(signal=true)[produced=false]=2`),
      JSON.stringify(summarizeRun(run).dispatchTotals)
    );
  });

  test("an asynchronous shaper's entry carries the signal it read and no produced value", async () => {
    const run = await rehearseThrough(kLater, 2);
    const laters = dispatchesOf(run, kLater);
    assert.ok(laters.length > 0);
    assert.deepEqual(laters[0]?.args, ["signal=true"]);
    assert.equal(laters[0]?.output, undefined);
    assert.ok(dispatchesOf(run, FakeActionKeys.Chime).length > 0, "the rule fired on the bit `later` handed on");
  });
});
