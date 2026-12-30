import { fileURLToPath } from "node:url";
import { CORE_LIB_COORDINATE, resolveProjectExtensions } from "@wendoo/bridge-app";
import { buildEmbeddedExtensionFromDir } from "@wendoo/bridge-app/node";
import { coreModule, createWendooEnvironment, type WendooEnvironment } from "@wendoo/core/app";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { type ErrorValue, mkActuatorTileId, mkSensorTileId, type StructValue, type Value } from "@wendoo/core/runtime";
import { createWorkspaceCompiler, type WorkspaceSnapshot } from "@wendoo/ts-compiler";
import {
  ECOSIM_DETECT_EXT_COORDINATE,
  ECOSIM_LIB_COORDINATE,
  ECOSIM_LIB_REFERENCE,
} from "@/services/ecosim-extension-coordinates";
import type { Actor, Archetype } from "./actor";
import { Barrier, type Referent, wallBarriers } from "./barrier";
import { createEcosimModule } from "./index";
import type { Steering } from "./movement";
import { WORLD_HEIGHT, WORLD_WIDTH } from "./world-definition";

const PROJECT_NAMESPACE = "library-stage";

/** Tile id of the `detect` sensor of the shipped library. */
export const DETECT_TILE = mkSensorTileId(`${ECOSIM_DETECT_EXT_COORDINATE}:user.sensor.qqCSFiDwg0oiEVAw`);

/** Tile id of an actuator that puts the rule's target in the brain variable {@link StagedLibraryBrain.found} reads. */
export const NOTE_TARGET_TILE = mkActuatorTileId(`${PROJECT_NAMESPACE}:user.actuator.noteTargetStage1`);

const NOTE_TARGET = `import { Actuator, type Context } from "wendoo";
export default Actuator({
  name: "note target",
  id: "noteTargetStage1",
  onExecute(ctx: Context): void {
    ctx.brain.setVariable("found", ctx.brain.getTargetActor());
  },
});
`;

function directory(relativePath: string): string {
  return fileURLToPath(new URL(relativePath, import.meta.url));
}

/** Tile id of the sensor a project file declares with the stable id `id`. */
export function projectSensorTile(id: string): string {
  return mkSensorTileId(`${PROJECT_NAMESPACE}:user.sensor.${id}`);
}

/** Tile id of the actuator a project file declares with the stable id `id`. */
export function projectActuatorTile(id: string): string {
  return mkActuatorTileId(`${PROJECT_NAMESPACE}:user.actuator.${id}`);
}

/**
 * An environment of the app holding the compiled `detect` library,
 * {@link NOTE_TARGET_TILE} and the project files `sources`, by path. Throws
 * when any of them has a problem.
 */
export function libraryEnvironment(sources: Readonly<Record<string, string>> = {}): WendooEnvironment {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  installLibraries(environment, sources);
  return environment;
}

/** Compile into `environment` what {@link libraryEnvironment} holds. Throws when any of it has a problem. */
export function installLibraries(environment: WendooEnvironment, sources: Readonly<Record<string, string>>): void {
  const resolved = resolveProjectExtensions(
    {
      [ECOSIM_LIB_COORDINATE]: ECOSIM_LIB_REFERENCE,
      [ECOSIM_DETECT_EXT_COORDINATE]: `embedded:${ECOSIM_DETECT_EXT_COORDINATE}`,
    },
    {
      embedded: [
        buildEmbeddedExtensionFromDir(directory("../../lib"), ECOSIM_LIB_COORDINATE),
        buildEmbeddedExtensionFromDir(directory("../../../../packages/core/lib"), CORE_LIB_COORDINATE),
        buildEmbeddedExtensionFromDir(directory("../../extensions/lib-ecosim-detect"), ECOSIM_DETECT_EXT_COORDINATE),
      ],
    }
  );
  const compiler = createWorkspaceCompiler({
    projectNamespace: PROJECT_NAMESPACE,
    mounts: [],
    environment,
    dependencies: resolved.dependencies,
    dependencyMounts: resolved.dependencyMounts,
  });
  const files: WorkspaceSnapshot = new Map(
    Object.entries({ "note-target.ts": NOTE_TARGET, ...sources }).map(([path, content]) => [
      path,
      { kind: "file", content, etag: "e0", isReadonly: false },
    ])
  );
  compiler.replaceWorkspace(files);
  const result = compiler.compile();
  const problems = result.rootResults.flatMap((root) => [
    ...[...root.tsErrors.values()].flat(),
    ...[...root.results.values()].flatMap((compiled) => compiled.diagnostics),
  ]);
  if (problems.length > 0) throw new Error(`the staged libraries do not compile: ${JSON.stringify(problems)}`);
  environment.replaceActionBundle(result.bundle!);
}

/** A creature standing still at (`x`, `y`), heading `rotation` radians. */
export function creatureAt(actorId: number, archetype: Archetype, x: number, y: number, rotation = 0): Actor {
  return {
    actorId,
    archetype,
    energy: 50,
    maxEnergy: 100,
    isDying: false,
    sprite: { body: {}, x, y, rotation },
    sightQueue: [],
    bumpQueue: new Set(),
    debugTargetPositions: new Map(),
  } as unknown as Actor;
}

/** Obstacle number `ordinal`, centered on (`x`, `y`) and turned by `angle` radians. */
export function obstacleAt(ordinal: number, x: number, y: number, width: number, height: number, angle = 0): Barrier {
  return new Barrier("obstacle", ordinal, { position: { x, y }, angle }, width, height);
}

/**
 * Put `self` in a 1024 by 768 world with its four walls, `others` and
 * `obstacles`. The world answers what a brain asks of it and never moves
 * anything. A creature marked dying is no longer in it.
 */
export function placeInWorld(self: Actor, others: readonly Actor[], obstacles: readonly Barrier[] = []): void {
  const actors = [self, ...others];
  const barriers = [...wallBarriers(WORLD_WIDTH, WORLD_HEIGHT), ...obstacles];
  const living = (): Actor[] => actors.filter((actor) => !actor.isDying);
  Object.assign(self, {
    animalComp: { steeringQueue: [] },
    engine: {
      simTime: 0,
      worldWidth: WORLD_WIDTH,
      worldHeight: WORLD_HEIGHT,
      barriers,
      getActorById: (id: number) => living().find((actor) => actor.actorId === id),
      getActorsByArchetype: (archetype: Archetype) => living().filter((actor) => actor.archetype === archetype),
      getBarrierById: (id: number) => barriers.find((barrier) => barrier.id === id),
    },
  });
}

/** One rule: its WHEN and DO sides as tile ids, and the rules below it. */
export interface LibraryRule {
  readonly when: readonly string[];
  readonly do: readonly string[];
  readonly children?: readonly LibraryRule[];
}

/** What one think of a staged brain did. */
export interface LibraryThink {
  /** Whether each rule fired, in the order evaluated. */
  readonly fired: readonly boolean[];
  /** What {@link NOTE_TARGET_TILE} last found as the target; undefined when nothing. */
  readonly found: Referent | undefined;
  /** The steering the brain asked for. */
  readonly steering: readonly Steering[];
  /** The value the brain variable `name` holds. */
  variable(name: string): Value | undefined;
}

/** Run `rules` as the brain of `self`, which {@link placeInWorld} has placed. Each call of the result is one think. */
export function runRules(
  environment: WendooEnvironment,
  self: Actor,
  rules: readonly LibraryRule[]
): () => LibraryThink {
  const catalogs = environment.tileCatalogs();
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Library Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  const tileOf = (tileId: string) => {
    const tile = catalogs.find((catalog) => catalog.has(tileId))?.get(tileId);
    if (!tile) throw new Error(`no tile ${tileId}`);
    return tile;
  };
  const write = (rule: BrainRuleDef, sides: LibraryRule): void => {
    for (const tileId of sides.when) rule.when().appendTile(tileOf(tileId));
    for (const tileId of sides.do) rule.do().appendTile(tileOf(tileId));
    for (const child of sides.children ?? []) write(rule.appendNewRule(), child);
  };
  rules.forEach((sides, index) => {
    write((index === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef, sides);
  });

  const faults: ErrorValue[] = [];
  const brain = environment.createBrain(brainDef, {
    context: self,
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
    },
  });
  let fired: boolean[] = [];
  brain.events().on("rule_when_evaluated", ({ fired: gate }) => {
    fired.push(gate);
  });
  brain.startup();

  let time = 0;
  return () => {
    fired = [];
    self.animalComp!.steeringQueue.length = 0;
    time += 16;
    brain.think(time);
    if (faults.length > 0) throw new Error(`the brain faulted: ${JSON.stringify(faults)}`);
    const found = brain.getVariable("found") as StructValue | undefined;
    return {
      fired,
      found: found?.native as Referent | undefined,
      steering: [...self.animalComp!.steeringQueue],
      variable: (name) => brain.getVariable(name),
    };
  };
}
