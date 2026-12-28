import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import type { AuthoringWorkspace, SimulationRun, TargetAdapter } from "@wendoo/assistant-bridge";
import { createAuthoringWorkspace, proposeEdit } from "@wendoo/assistant-bridge";
import { createRehearsalEnvironment, createSeededRng } from "@wendoo/assistant-bridge/kit";
import { ruleIdAt } from "@wendoo/assistant-bridge/testing";
import type { Actor } from "@/brain/actor";
import { createEcosimModule } from "@/brain/index";
import { TileIds } from "@/brain/tileids";
import { createTargetAdapter } from "./adapter";
import { sourceRehearsalContent } from "./source-content";
import { livelyBrains } from "./test-only-lively-brains";
import { createRehearsalWorld } from "./world";

/** Fixed-step thinks each rehearsal covers. */
const RUN_THINKS = 120;

/** The app's own assets, read from the tree these specs run in. */
const CONTENT = sourceRehearsalContent();

/** Scenario every rehearsal in this file stages. */
const SCENARIO = { seed: 20260808, subject: "herbivore" };

/** Fixed steps each interleaved world advances. */
const WORLD_STEPS = 90;

/** Seeds the two interleaved worlds are built and run from. */
const WORLD_SEEDS = [20260808, 20260809] as const;

/** A brain, and the adapter of its own it is authored for and rehearsed in. */
interface Session {
  readonly adapter: TargetAdapter;
  readonly workspace: AuthoringWorkspace;
}

/**
 * A session whose brain carries one rule: on seeing a creature of `actorKind`, move
 * under `movement` relative to it.
 */
function authoredSession(actorKind: string, movement: string): Session {
  const adapter = createTargetAdapter(CONTENT);
  const workspace = createAuthoringWorkspace(adapter, "isolation brain");
  const when = proposeEdit(workspace, {
    op: "placeTiles",
    ruleId: ruleIdAt(workspace.brainDef, "0/0"),
    side: "when",
    tileIds: ["tile.sensor->sensor.see", `tile.modifier->${actorKind}`],
  });
  assert.equal(when.ok, true, JSON.stringify(when));
  const doSide = proposeEdit(workspace, {
    op: "placeTiles",
    ruleId: ruleIdAt(workspace.brainDef, "0/0"),
    side: "do",
    tileIds: ["tile.actuator->actuator.move", `tile.modifier->${movement}`, "tile.literal->struct:<ActorRef>->it"],
  });
  assert.equal(doSide.ok, true, JSON.stringify(doSide));
  return { adapter, workspace };
}

/** A session whose creature flees carnivores. */
function fleeingSession(): Session {
  return authoredSession(TileIds.Modifier.ActorKindCarnivore, TileIds.Modifier.MovementAwayFrom);
}

/** A session whose creature seeks plants. */
function seekingSession(): Session {
  return authoredSession(TileIds.Modifier.ActorKindPlant, TileIds.Modifier.MovementToward);
}

/**
 * Hex SHA-256 of a whole run, with each rule id replaced by the order its rule
 * was first observed in.
 */
function digestRun(run: SimulationRun): string {
  const ordinals = new Map<string, string>();
  const ordinalOf = (ruleId: string): string => {
    const seen = ordinals.get(ruleId);
    if (seen !== undefined) return seen;
    const ordinal = `rule-${ordinals.size}`;
    ordinals.set(ruleId, ordinal);
    return ordinal;
  };
  const observations = run.observations.map((think) => ({
    gates: think.gates.map((gate) => ({ ...gate, ruleId: ordinalOf(gate.ruleId) })),
    dispatches: think.dispatches.map((dispatch) =>
      dispatch.ruleId === undefined ? dispatch : { ...dispatch, ruleId: ordinalOf(dispatch.ruleId) }
    ),
  }));
  return createHash("sha256")
    .update(JSON.stringify({ ...run, observations }))
    .digest("hex");
}

/** Rehearse a session's brain in its adapter against {@link SCENARIO}. */
function rehearse({ adapter, workspace }: Session): Promise<SimulationRun> {
  return adapter.run({ brainDef: workspace.brainDef, scenario: SCENARIO, thinks: RUN_THINKS });
}

/** One step's serialization: every actor's identity and physical state. */
function traceStep(actors: readonly Actor[]): string {
  return actors
    .map((actor) =>
      [
        actor.actorId,
        actor.archetype,
        actor.sprite.x.toFixed(6),
        actor.sprite.y.toFixed(6),
        actor.sprite.rotation.toFixed(6),
        actor.energy.toFixed(6),
      ].join(":")
    )
    .join("|");
}

/** Stage a whole world seeded by `seed`, running {@link livelyBrains}. */
function stageWorld(seed: number) {
  const next = createSeededRng(seed);
  return createRehearsalWorld({
    environment: createRehearsalEnvironment({ modules: [createEcosimModule()], rng: next }),
    next,
    observer: {},
    shippedBrains: livelyBrains,
  });
}

describe("two ecosim adapters in one process", () => {
  test("each rehearses what it rehearses alone", async () => {
    const soloFleeing = digestRun(await rehearse(fleeingSession()));
    const soloSeeking = digestRun(await rehearse(seekingSession()));
    assert.notEqual(soloFleeing, soloSeeking, "the two brains rehearse differently");

    const fleeing = fleeingSession();
    const seeking = seekingSession();
    assert.equal(digestRun(await rehearse(fleeing)), soloFleeing);
    assert.equal(digestRun(await rehearse(seeking)), soloSeeking);
  });

  test("each rehearses what it rehearses alone when both runs are in flight at once", async () => {
    const soloFleeing = digestRun(await rehearse(fleeingSession()));
    const soloSeeking = digestRun(await rehearse(seekingSession()));
    assert.notEqual(soloFleeing, soloSeeking, "the two brains rehearse differently");

    const [fleeing, seeking] = await Promise.all([rehearse(fleeingSession()), rehearse(seekingSession())]);
    assert.equal(digestRun(fleeing), soloFleeing);
    assert.equal(digestRun(seeking), soloSeeking);
  });
});

describe("two ecosim worlds stepped in alternation", () => {
  test("each traces what it traces alone", async () => {
    const solo: string[] = [];
    for (const seed of WORLD_SEEDS) {
      const world = await stageWorld(seed);
      const trace: string[] = [];
      for (let step = 0; step < WORLD_STEPS; step++) {
        world.step();
        trace.push(traceStep(world.actors()));
      }
      world.shutdown();
      solo.push(createHash("sha256").update(trace.join("\n")).digest("hex"));
    }
    assert.notEqual(solo[0], solo[1], "the two seeds build different worlds");

    const worlds = await Promise.all(WORLD_SEEDS.map((seed) => stageWorld(seed)));
    const traces: string[][] = worlds.map(() => []);
    for (let step = 0; step < WORLD_STEPS; step++) {
      worlds.forEach((world, index) => {
        world.step();
        traces[index]?.push(traceStep(world.actors()));
      });
    }
    for (const world of worlds) world.shutdown();

    traces.forEach((trace, index) => {
      assert.equal(createHash("sha256").update(trace.join("\n")).digest("hex"), solo[index], `world ${index}`);
    });
  });
});
