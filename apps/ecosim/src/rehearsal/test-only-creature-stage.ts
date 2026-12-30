import { createRehearsalEnvironment, createSeededRng } from "@wendoo/assistant-bridge/kit";
import type { WendooEnvironment } from "@wendoo/core/app";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { mkAccessorTileId, mkLiteralTileId, mkModifierTileId, mkOperatorTileId } from "@wendoo/core/brain";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreOpId,
  CoreTypeIds,
  type ErrorValue,
  mkActuatorTileId,
  mkSensorTileId,
  type Value,
} from "@wendoo/core/runtime";
import { EcosimHostActions } from "@/brain/abi-ids";
import type { Actor, Archetype } from "@/brain/actor";
import { ARCHETYPE_NAMES, ARCHETYPES } from "@/brain/archetypes";
import type { Barrier } from "@/brain/barrier";
import type { Engine } from "@/brain/engine";
import { createEcosimModule } from "@/brain/index";
import { Mover } from "@/brain/movement";
import { TileIds } from "@/brain/tileids";
import { EcosimTypeIds } from "@/brain/type-system";
import type { ObstaclePlacement } from "@/brain/world-definition";
import { sourceRehearsalContent } from "./source-content";
import { createRehearsalWorld } from "./world";

const { Modifier } = TileIds;

/** Tile ids of the words staged rules are written with. */
export const word = {
  see: mkSensorTileId(EcosimHostActions.See.key),
  bump: mkSensorTileId(EcosimHostActions.Bump.key),
  move: mkActuatorTileId(EcosimHostActions.Move.key),
  turn: mkActuatorTileId(EcosimHostActions.Turn.key),
  shoot: mkActuatorTileId(EcosimHostActions.Shoot.key),
  obstacle: mkModifierTileId(Modifier.BarrierKindObstacle),
  wall: mkModifierTileId(Modifier.BarrierKindWall),
  nearby: mkModifierTileId(Modifier.DistanceNearby),
  farAway: mkModifierTileId(Modifier.DistanceFarAway),
  inFront: mkModifierTileId(Modifier.SightSideFront),
  onLeft: mkModifierTileId(Modifier.SightSideLeft),
  onRight: mkModifierTileId(Modifier.SightSideRight),
  carnivore: mkModifierTileId(Modifier.ActorKindCarnivore),
  herbivore: mkModifierTileId(Modifier.ActorKindHerbivore),
  plant: mkModifierTileId(Modifier.ActorKindPlant),
  forward: mkModifierTileId(Modifier.MovementForward),
  toward: mkModifierTileId(Modifier.MovementToward),
  awayFrom: mkModifierTileId(Modifier.MovementAwayFrom),
  avoid: mkModifierTileId(Modifier.MovementAvoid),
  wander: mkModifierTileId(Modifier.MovementWander),
  it: mkLiteralTileId(EcosimTypeIds.ActorRef, "it"),
  assign: mkOperatorTileId(CoreOpId.Assign),
  id: mkAccessorTileId(EcosimTypeIds.ActorRef, "id"),
  position: mkAccessorTileId(EcosimTypeIds.ActorRef, "position"),
  energyPct: mkAccessorTileId(EcosimTypeIds.ActorRef, "energy pct"),
  x: mkAccessorTileId(EcosimTypeIds.Vector2, "x"),
  y: mkAccessorTileId(EcosimTypeIds.Vector2, "y"),
} as const;

/** The type each variable name a staged rule may use has, by its first letter. */
const VARIABLE_TYPES: Readonly<Record<string, string>> = {
  a: EcosimTypeIds.ActorRef,
  n: CoreTypeIds.Number,
  t: CoreTypeIds.String,
};

/**
 * One rule: its WHEN and DO sides as tile ids. `$` begins the name of a brain
 * variable, whose first letter is its type (`$a...` an actor, `$n...` a
 * number, `$t...` a text), and `#` begins a number.
 */
export interface StagedRule {
  readonly when?: readonly string[];
  readonly do: readonly string[];
}

/** Where a staged creature stands, and what stands around it. */
export interface CreatureStage {
  readonly rules: readonly StagedRule[];
  readonly x: number;
  readonly y: number;
  /** Heading in radians. */
  readonly facing: number;
  readonly obstacles?: readonly ObstaclePlacement[];
  /** The creature's kind; a herbivore when absent. */
  readonly archetype?: Archetype;
  /**
   * Creatures standing in the world beside it; none when absent. One of the
   * staged creature's own kind runs its rules too, and any other does nothing.
   */
  readonly others?: readonly { readonly archetype: Archetype; readonly x: number; readonly y: number }[];
}

/** A creature of a headless world, running a staged brain. */
export interface StagedCreature {
  readonly self: Actor;
  /** The creatures of {@link CreatureStage.others}, in its order. */
  readonly others: readonly Actor[];
  readonly engine: Engine;
  /** How often the creature has thought since it was staged. */
  readonly thinks: number;
  /** Every fault a brain of the world has raised. */
  readonly faults: readonly ErrorValue[];
  /** Whether each rule fired at the creature's latest think, in rule order. */
  readonly fired: readonly boolean[];
  /** The obstacle or wall numbered `ordinal`, from 1. */
  barrier(kind: Barrier["kind"], ordinal: number): Barrier;
  /** The value the brain's variable `name` holds, named without its `$`. */
  variable(name: string): Value | undefined;
  /**
   * Put the creature at rest at (`x`, `y`) heading `facing` radians, with no
   * course to follow. Its next turn to think comes on the next step, so it
   * thinks there.
   */
  place(x: number, y: number, facing: number): void;
  /** Advance the world `steps` steps, one when absent, the creature's energy held full. */
  step(steps?: number): void;
  /** Step until the creature has thought `count` more times, once when absent. */
  think(count?: number): void;
}

/** The brain holding `rules`, built against `environment`. */
export function buildBrain(environment: WendooEnvironment, rules: readonly StagedRule[]): BrainDef {
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Staged Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  const made = new Map<string, IBrainTileDef>();
  const tileOf = (token: string): IBrainTileDef => {
    if (!token.startsWith("$") && !token.startsWith("#")) {
      const tile = environment.brainServices.edit.tiles.get(token);
      if (!tile) throw new Error(`no tile ${token}`);
      return tile;
    }
    let tile = made.get(token);
    if (!tile) {
      const name = token.slice(1);
      tile = token.startsWith("$")
        ? new BrainTileVariableDef(`variable:stage.${name}`, name, VARIABLE_TYPES[name[0]], `stage.${name}`)
        : new BrainTileLiteralDef(CoreTypeIds.Number, Number(name), {}, environment.brainServices);
      brainDef.catalog().registerTileDef(tile);
      made.set(token, tile);
    }
    return tile;
  };
  rules.forEach((sides, index) => {
    const rule = (index === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef;
    for (const token of sides.when ?? []) rule.when().appendTile(tileOf(token));
    for (const token of sides.do) rule.do().appendTile(tileOf(token));
  });
  return brainDef;
}

/**
 * Stage a headless world that holds one creature running the brain of
 * `stage.rules`, standing where `stage` puts it, and `stage.others`. The
 * creature has not yet thought there: the first {@link StagedCreature.step}
 * runs its rules at that place.
 */
export async function stageCreature(stage: CreatureStage): Promise<StagedCreature> {
  const archetype = stage.archetype ?? "herbivore";
  const next = createSeededRng(20260805);
  const environment = createRehearsalEnvironment({ modules: [createEcosimModule()], rng: next });
  const faults: ErrorValue[] = [];
  const createBrain = environment.createBrain.bind(environment);
  environment.createBrain = (brainDef, options) =>
    createBrain(brainDef, {
      ...options,
      vmEvents: {
        onFiberFault: ({ err }) => {
          faults.push(err);
        },
      },
    });
  const world = await createRehearsalWorld({
    environment,
    next,
    observer: {},
    shippedBrains: sourceRehearsalContent().shippedBrains,
    brains: {
      ...Object.fromEntries((stage.others ?? []).map((other) => [other.archetype, buildBrain(environment, [])])),
      [archetype]: buildBrain(environment, stage.rules),
    },
    obstacles: stage.obstacles,
  });

  world.step();
  const self = world.actors().find((actor) => actor.archetype === archetype)!;
  const engine = self.engine;
  for (const name of ARCHETYPE_NAMES) engine.setDesiredCount(name, 0);
  for (const actor of world.actors()) if (actor !== self) actor.drainEnergy(actor.energy);
  world.step();

  // The brain and the mover start afresh, so nothing the settling steps left in them carries over.
  self.replaceBrain();
  self.mover = new Mover(ARCHETYPES[archetype].mover);
  let fired: boolean[] = [];
  let thinks = 0;
  const think = self.brain.think.bind(self.brain);
  self.brain.think = (time) => {
    fired = [];
    thinks++;
    think(time);
  };
  self.brain.events().on("rule_when_evaluated", ({ fired: gate }) => {
    fired.push(gate);
  });

  const placeActor = (actor: Actor, x: number, y: number, facing: number): void => {
    actor.sprite.setPosition(x, y);
    actor.sprite.setVelocity(0, 0);
    actor.sprite.setRotation(facing);
    if (actor.plantComp) actor.plantComp.springAnchor = { x, y };
  };
  const place = (x: number, y: number, facing: number): void => {
    placeActor(self, x, y, facing);
    if (self.animalComp) self.animalComp.steeringQueue.length = 0;
    // As before its first think, which comes on the first step whatever its turns are.
    (self as unknown as { lastTurn?: number }).lastTurn = undefined;
  };
  const step = (steps = 1): void => {
    for (let i = 0; i < steps; i++) {
      self.energy = self.maxEnergy;
      world.step();
    }
  };
  place(stage.x, stage.y, stage.facing);
  const others = (stage.others ?? []).map((other) => {
    const actor = engine.spawn(other.archetype)!;
    placeActor(actor, other.x, other.y, 0);
    return actor;
  });

  return {
    self,
    others,
    engine,
    faults,
    get fired() {
      return fired;
    },
    get thinks() {
      return thinks;
    },
    barrier: (kind, ordinal) =>
      engine.barriers.find((barrier) => barrier.kind === kind && barrier.ordinal === ordinal)!,
    variable: (name) => self.brain.getVariable(name),
    place,
    step,
    think: (count = 1) => {
      for (const until = thinks + count; thinks < until; ) step();
    },
  };
}
