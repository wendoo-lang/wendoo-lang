/**
 * Creatures at chosen places in the app's own headless game, whose brains play
 * and hear sounds. Import this module before anything that imports `phaser`.
 */

import assert from "node:assert/strict";
import type { WendooEnvironment } from "@wendoo/core/app";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { mkLiteralTileId, mkModifierTileId, mkOperatorTileId, type RuleTriggerMode } from "@wendoo/core/brain";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreOpId,
  CoreTypeIds,
  mkActuatorTileId,
  mkOutputTileId,
  mkParameterTileId,
  mkSensorTileId,
} from "@wendoo/core/runtime";
import { type HeadlessGame, startHeadlessGame } from "@/game/test-only-headless-game";
import { EcosimHostActions } from "./abi-ids";
import type { Actor, Archetype } from "./actor";
import type { Engine } from "./engine";
import type { SoundDef } from "./sounds";
import { installLibraries } from "./test-only-library-stage";
import { THINK_INTERVAL_MS } from "./think-turn";
import { TileIds } from "./tileids";
import { EcosimTypeIds } from "./type-system";
import type { ObstaclePlacement } from "./world-definition";

const { Modifier } = TileIds;

/** Tile ids of the words staged rules are written with. */
export const word = {
  playSound: mkActuatorTileId(EcosimHostActions.PlaySound.key),
  untilDone: mkModifierTileId(Modifier.UntilDone),
  immediately: mkModifierTileId(Modifier.Immediately),
  move: mkActuatorTileId(EcosimHostActions.Move.key),
  shoot: mkActuatorTileId(EcosimHostActions.Shoot.key),
  rate: mkParameterTileId(TileIds.Parameter.Rate),
  shotFired: mkOutputTileId(CoreTypeIds.Boolean, "shot fired"),
  hear: mkSensorTileId(EcosimHostActions.Hear.key),
  heardSound: mkOutputTileId(EcosimTypeIds.Sound, "heard sound"),
  carnivore: mkModifierTileId(Modifier.ActorKindCarnivore),
  herbivore: mkModifierTileId(Modifier.ActorKindHerbivore),
  plant: mkModifierTileId(Modifier.ActorKindPlant),
  nearby: mkModifierTileId(Modifier.DistanceNearby),
  farAway: mkModifierTileId(Modifier.DistanceFarAway),
  it: mkLiteralTileId(EcosimTypeIds.ActorRef, "it"),
  true: mkLiteralTileId(CoreTypeIds.Boolean, "true"),
  and: mkOperatorTileId(CoreOpId.And),
  or: mkOperatorTileId(CoreOpId.Or),
  assign: mkOperatorTileId(CoreOpId.Assign),
  equalTo: mkOperatorTileId(CoreOpId.EqualTo),
  notEqualTo: mkOperatorTileId(CoreOpId.NotEqualTo),
} as const;

/** Tile id of the literal of the sound called `name`. */
export const soundTile = (name: string): string => mkLiteralTileId(EcosimTypeIds.Sound, name);

/** The type each variable a staged rule may use has, by the first letter of its name. */
const VARIABLE_TYPES: Readonly<Record<string, string>> = {
  a: EcosimTypeIds.ActorRef,
  n: CoreTypeIds.Number,
  s: EcosimTypeIds.Sound,
  t: CoreTypeIds.String,
};

/**
 * One rule: its sides as tile ids, and the rules under it. `$` begins the name
 * of a brain variable, whose first letter is its type: `$a...` an actor, `$n...`
 * a number, `$s...` a sound, `$t...` a text.
 */
export interface SoundRule {
  readonly trigger?: RuleTriggerMode;
  readonly when?: readonly string[];
  readonly do?: readonly string[];
  readonly children?: readonly SoundRule[];
}

/** A brain of one page that holds `rules`, which must build without a problem. */
function brainOf(environment: WendooEnvironment, rules: readonly SoundRule[]): BrainDef {
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Sound Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  const variables = new Map<string, IBrainTileDef>();
  const catalogs = environment.tileCatalogs();
  const tileOf = (token: string): IBrainTileDef => {
    const known = variables.get(token) ?? catalogs.find((catalog) => catalog.has(token))?.get(token);
    if (known) return known;
    assert.ok(token.startsWith("$"), `no tile ${token}`);
    const name = token.slice(1);
    const tile = new BrainTileVariableDef(`variable:sound.${name}`, name, VARIABLE_TYPES[name[0]!]!, `sound.${name}`);
    brainDef.catalog().registerTileDef(tile);
    variables.set(token, tile);
    return tile;
  };
  const write = (rule: BrainRuleDef, spec: SoundRule): void => {
    if (spec.trigger !== undefined) rule.setTrigger(spec.trigger);
    for (const token of spec.when ?? []) rule.when().appendTile(tileOf(token));
    for (const token of spec.do ?? []) rule.do().appendTile(tileOf(token));
    for (const child of spec.children ?? []) write(rule.appendNewRule() as BrainRuleDef, child);
  };
  rules.forEach((spec, index) => {
    write((index === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef, spec);
  });
  const problems = environment.linkBrain(brainDef).diagnostics.toArray();
  assert.deepEqual(
    problems.filter(({ severity }) => severity !== "info"),
    []
  );
  return brainDef;
}

/** What stands in a stage. */
export interface SoundStageOptions {
  /** The kind and place of each creature. */
  readonly creatures: readonly (readonly [archetype: Archetype, x: number, y: number])[];
  /** The rules of every creature of a kind; one of a kind with none does nothing. */
  readonly rules?: Partial<Record<Archetype, readonly SoundRule[]>>;
  readonly obstacles?: readonly ObstaclePlacement[];
  /** Project files in user TypeScript, by path, whose tiles the rules may use. */
  readonly sources?: Readonly<Record<string, string>>;
}

/** A sound that began. */
export interface PlayedSound {
  /** Simulation time in ms from the start of the stage. */
  readonly at: number;
  readonly actor: Actor;
  readonly name: string;
}

/** A running stage. End it with {@link endStages}. */
export interface SoundStage {
  readonly engine: Engine;
  /** The creatures in the order they were asked for. */
  readonly creatures: readonly Actor[];
  /** Every sound that has begun, in order. A call that was dropped is not among them. */
  readonly played: readonly PlayedSound[];
  /**
   * Run `count` gameplay ticks of 1/60 second, one when absent. The physics
   * takes no step, so every creature stays where it stands.
   */
  tick(count?: number): void;
  /**
   * Run `count` gameplay ticks, one when absent, each as long as the time from
   * one think of a brain to the next. So every creature thinks once in each of
   * them, in the order they were spawned.
   */
  think(count?: number): void;
}

/** The games of the stages still running. */
const games: HeadlessGame[] = [];

/** End every stage. Call after each test. */
export function endStages(): void {
  for (const game of games.splice(0)) game.destroy();
}

/** Stage `options`. Every brain starts there, and thinks first in its creature's next turn to think. */
export async function stageSounds({
  creatures: placed,
  rules = {},
  obstacles,
  sources,
}: SoundStageOptions): Promise<SoundStage> {
  const kinds: readonly Archetype[] = ["carnivore", "herbivore", "plant"];
  const countOf = (kind: Archetype) => placed.filter(([archetype]) => archetype === kind).length;
  let environment!: WendooEnvironment;
  const game = await startHeadlessGame({
    brains: (env) => {
      environment = env;
      if (sources) installLibraries(env, sources);
      return {};
    },
    counts: { carnivore: countOf("carnivore"), herbivore: countOf("herbivore"), plant: countOf("plant") },
    obstacles,
  });
  games.push(game);
  const engine = game.engine();
  const living = (kind: Archetype) => engine.getActorsByArchetype(kind);
  while (kinds.some((kind) => living(kind).length < countOf(kind))) game.refresh(60, 1);
  // From here on nothing but `tick` runs, and a creature that dies is not replaced.
  game.scene.setPaused(true);
  for (const kind of kinds) engine.setDesiredCount(kind, 0);

  const waiting = new Map(kinds.map((kind) => [kind, [...living(kind)]]));
  const creatures = placed.map(([kind, x, y]) => {
    const actor = waiting.get(kind)!.shift()!;
    actor.sprite.setPosition(x, y).setVelocity(0, 0);
    return actor;
  });
  for (const kind of kinds) engine.updateBrainDef(kind, brainOf(environment, rules[kind] ?? []));

  const played: PlayedSound[] = [];
  const start = engine.simTime;
  const playSound = engine.playSound.bind(engine);
  engine.playSound = (actor: Actor, sound: SoundDef, ...rest): boolean => {
    const at = engine.simTime - start;
    const began = playSound(actor, sound, ...rest);
    if (began) played.push({ at, actor, name: sound.name });
    return began;
  };
  const tick = (count = 1): void => {
    for (let i = 0; i < count; i++) engine.tick(0, 1000 / 60);
  };
  const think = (count = 1): void => {
    for (let i = 0; i < count; i++) engine.tick(0, THINK_INTERVAL_MS);
  };
  return { engine, creatures, played, tick, think };
}
