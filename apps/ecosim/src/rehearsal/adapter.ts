import type { TargetAdapter } from "@wendoo/assistant-bridge";
import type { RehearsalWorld, WorldDriver, WorldStaging } from "@wendoo/assistant-bridge/kit";
import { createRehearsalAdapter } from "@wendoo/assistant-bridge/kit";
import type { CoreBuild } from "@wendoo/core";
import type { IBrainDef } from "@wendoo/core/app";
import type { Actor, Archetype } from "@/brain/actor";
import { ARCHETYPE_NAMES } from "@/brain/archetypes";
import { getSelf } from "@/brain/execution-context-types";
import { ecosimTargetFacts } from "@/services/ecosim-target-facts";
import type { RehearsalContent, ShippedBrainDefs } from "./content";
import { injectedContent } from "./content";
import { createRehearsalWorld, SCENARIO_INPUT_KINDS } from "./world";

/**
 * The language build this module graph bundles. Absent in a source run and in
 * every build that injects no language build, which states no vintage at all.
 */
export const buildStamp: CoreBuild | undefined = typeof BUILD_STAMP === "object" ? BUILD_STAMP : undefined;

/** Stage one ecosim world with the brain under study driving the subject archetype. */
async function stage(shippedBrains: ShippedBrainDefs, staging: WorldStaging): Promise<RehearsalWorld> {
  const role = staging.subject as Archetype;
  /** The creature under study; unset until its first spawn. */
  let underStudy: Actor | undefined;
  /** Every brain document that has driven a creature through a step of this world. */
  const executed = new Set<IBrainDef>();

  const world = await createRehearsalWorld({
    environment: staging.environment,
    next: staging.next,
    shippedBrains,
    brains: { [role]: staging.subjectBrain },
    scripted: { inputs: staging.inputs, subject: () => underStudy },
    observer: {
      // The first actor spawned in the subject role is the creature under
      // study; later ones run their brains unobserved.
      onSpawn: (actor: Actor) => {
        if (actor.archetype !== role || underStudy !== undefined) return;
        underStudy = actor;
        staging.observeSubject({
          brain: actor.brain,
          runs: (ctx) => getSelf(ctx) === underStudy,
        });
      },
    },
  });

  return {
    step: () => {
      do {
        // A step of the world runs the creatures standing when it opens.
        for (const actor of world.actors()) executed.add(actor.brainDef);
      } while (!world.step());
    },
    subjectPresent: () => world.actors().some((actor) => actor === underStudy),
    participants: () => world.actors().length,
    brainsExecuted: () => executed.size,
    shutdown: () => world.shutdown(),
  };
}

/**
 * The ecosim world driver: a whole seeded world of creatures, stepped at a
 * fixed timestep, holding the tiles of `modules` and populated by the brains
 * `shippedBrains` carries.
 */
function createDriver(modules: WorldDriver["modules"], shippedBrains: ShippedBrainDefs): WorldDriver {
  return {
    modules,
    subjects: () => [...ARCHETYPE_NAMES],
    inputKinds: () => SCENARIO_INPUT_KINDS,
    stage: (staging) => stage(shippedBrains, staging),
  };
}

/**
 * The ecosim target adapter: installs the ecosim module for authoring, and
 * rehearses a brain by running a whole ecosim world headlessly with the brain
 * under study driving one archetype's population.
 *
 * @param content The app assets the adapter rehearses over; defaults to the
 * content this module graph was built with.
 */
export function createTargetAdapter(content: RehearsalContent = injectedContent()): TargetAdapter {
  const facts = ecosimTargetFacts(content.tileDocs);
  return createRehearsalAdapter({
    targetIdentity: content.targetIdentity,
    manifest: facts.manifest(),
    tileDocs: facts.tileDocs,
    driver: createDriver(facts.modules, content.shippedBrains),
  });
}
