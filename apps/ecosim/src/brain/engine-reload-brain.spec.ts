import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BrainDef, coreModule, createWendooEnvironment, type WendooEnvironment } from "@wendoo/core/app";
import type { Playground } from "../game/scenes/Playground";
import type { EcosimEnvironmentStore } from "../services/ecosim-environment-store";
import type { Archetype } from "./actor";
import { Engine } from "./engine";
import { createEcosimModule } from "./index";

function fakeScene(): Playground {
  return {} as unknown as Playground;
}

/** A store stand-in over a mutable per-archetype project brain record. Saved brains land in the record. */
function fakeStore(env: WendooEnvironment, project: Partial<Record<Archetype, BrainDef>>): EcosimEnvironmentStore {
  return {
    env,
    getDesiredCounts: () => ({ carnivore: 0, herbivore: 0, plant: 0 }),
    loadBrainFromProject: async (archetype: Archetype) => project[archetype],
    saveBrainForArchetype: async (archetype: Archetype, brain: BrainDef) => {
      project[archetype] = brain;
    },
  } as unknown as EcosimEnvironmentStore;
}

function emptyBrains(env: WendooEnvironment): Record<Archetype, BrainDef> {
  return {
    carnivore: BrainDef.emptyBrainDef(env.brainServices, "carnivore"),
    herbivore: BrainDef.emptyBrainDef(env.brainServices, "herbivore"),
    plant: BrainDef.emptyBrainDef(env.brainServices, "plant"),
  };
}

describe("engine reloads one archetype's brain from the project", () => {
  test("a loaded archetype takes the project's current brain", async () => {
    const env = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
    const project: Partial<Record<Archetype, BrainDef>> = emptyBrains(env);
    const engine = new Engine(fakeScene(), [], fakeStore(env, project));
    await engine.loadBrains();

    const edited = BrainDef.emptyBrainDef(env.brainServices, "edited carnivore");
    project.carnivore = edited;
    await engine.reloadBrain("carnivore");

    assert.strictEqual(engine.getBrainDef("carnivore"), edited);
  });

  test("an archetype the project holds no brain for runs an empty brain, saved to the project", async () => {
    const env = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
    const project: Partial<Record<Archetype, BrainDef>> = emptyBrains(env);
    delete project.herbivore;
    const engine = new Engine(fakeScene(), [], fakeStore(env, project));
    await engine.loadBrains();
    delete project.plant;
    await engine.reloadBrain("plant");

    for (const archetype of ["herbivore", "plant"] as const) {
      const brain = engine.getBrainDef(archetype);
      assert.ok(brain, "the archetype still runs a brain");
      assert.strictEqual(brain.pages().size(), 1);
      const rules = brain.pages().get(0)!.children().toArray();
      assert.ok(
        rules.every((rule) => rule.when().tiles().size() === 0 && rule.do().tiles().size() === 0),
        "the brain holds no tile"
      );
      assert.strictEqual(project[archetype], brain, "the brain is saved to the project");
    }
  });

  test("an engine still loading its brains is left to the load", async () => {
    const env = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
    const engine = new Engine(fakeScene(), [], fakeStore(env, emptyBrains(env)));

    await engine.reloadBrain("carnivore");

    assert.strictEqual(engine.hasLoadedBrains, false);
  });
});
