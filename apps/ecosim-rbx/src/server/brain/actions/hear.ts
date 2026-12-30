import {
  type BrainTileOutputDef,
  bag,
  buildDescriptorOutputTiles,
  CoreTypeIds,
  type CreateHostSensorOptions,
  choice,
  type ExecutionContext,
  FALSE_VALUE,
  getSlotId,
  logger,
  type ModifierTileInput,
  mkCallDef,
  mod,
  NIL_VALUE,
  optional,
  type ParameterTileInput,
  param,
  type ReadonlyList,
  setSensorOutput,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/app";
import { EcosimHostActions } from "../abi-ids";
import type { Actor, Archetype } from "../actor";
import { getSelf } from "../execution-context-types";
import type { SoundDef } from "../sounds";
import { TargetActorCapabilityBitSet, TileIds } from "../tileids";
import { EcosimTypeIds, extractSoundName, mkSoundValue } from "../type-system";
import { distanceSpec, FarAway, type Finding, Nearby, targetNearest } from "./distance";
import { clearRuleTarget, hasArg } from "./utils";

const AnonSound = param(TileIds.Parameter.AnonymousSound, { anonymous: true, name: "sound" });
const Carnivore = mod(TileIds.Modifier.ActorKindCarnivore);
const Herbivore = mod(TileIds.Modifier.ActorKindHerbivore);
const Plant = mod(TileIds.Modifier.ActorKindPlant);

const callDef = mkCallDef(bag(optional(AnonSound), optional(choice(Carnivore, Herbivore, Plant)), distanceSpec));

const kSoundSlotId = getSlotId(callDef, AnonSound);
const kActorKindCarnivoreSlotId = getSlotId(callDef, Carnivore);
const kActorKindHerbivoreSlotId = getSlotId(callDef, Herbivore);
const kActorKindPlantSlotId = getSlotId(callDef, Plant);
const kDistanceNearbySlotId = getSlotId(callDef, Nearby);
const kDistanceFarAwaySlotId = getSlotId(callDef, FarAway);

/** Farthest a sound carries, in pixels between the centers of two creatures. */
const HEARING_RANGE_PX = 600;

/** Output name of the sound that the rule's target is making. */
const HEARD_SOUND_OUTPUT = "heard sound";

/** The named outputs the `hear` sensor exposes. */
const outputs = [
  {
    name: HEARD_SOUND_OUTPUT,
    type: EcosimTypeIds.Sound,
    label: "heard sound",
  },
] satisfies NonNullable<CreateHostSensorOptions["outputs"]>;

/** Inline output value-tiles the `hear` sensor exposes; register them alongside it. */
export const outputTiles: readonly BrainTileOutputDef[] = buildDescriptorOutputTiles(outputs);

/** A creature that is heard, and the sound it is heard making. */
interface HeardActor extends Finding<Actor> {
  readonly sound: SoundDef;
}

/**
 * The other creatures `selfActor` hears making a sound that passes the call's
 * filters on the sound and on the kind, each once, with the earliest such
 * sound of it.
 */
function heardActors(selfActor: Actor, args: ReadonlyList<Value>): HeardActor[] {
  let archetype: Archetype | undefined;

  if (hasArg(args, kActorKindCarnivoreSlotId)) {
    archetype = "carnivore";
  } else if (hasArg(args, kActorKindHerbivoreSlotId)) {
    archetype = "herbivore";
  } else if (hasArg(args, kActorKindPlantSlotId)) {
    archetype = "plant";
  }

  const anySound = !hasArg(args, kSoundSlotId);
  const soundName = extractSoundName(args.at(kSoundSlotId));

  const heard: HeardActor[] = [];
  for (const { actor, sound } of selfActor.engine.audibleVoices(selfActor)) {
    if (actor === selfActor) continue;
    if (!anySound && sound.name !== soundName) continue;
    if (archetype !== undefined && actor.archetype !== archetype) continue;
    if (heard.some(({ target }) => target === actor)) continue;
    const dx = actor.sprite.x - selfActor.sprite.x;
    const dy = actor.sprite.y - selfActor.sprite.y;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq > HEARING_RANGE_PX * HEARING_RANGE_PX) continue;
    heard.push({ target: actor, distanceSq, sound });
  }
  return heard;
}

/**
 * Whether a creature is heard that passes the call's filters. The nearest one
 * becomes the rule's target and its sound the `heard sound` output; when none
 * is heard, both are nothing.
 */
function execHear(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  let nearest: HeardActor | undefined;
  try {
    const selfActor = getSelf(ctx);
    if (!selfActor) {
      logger.warn("Hear sensor called without Actor in execution context");
    } else {
      nearest = targetNearest(ctx, args, kDistanceNearbySlotId, kDistanceFarAwaySlotId, heardActors(selfActor, args));
    }
  } catch (error) {
    logger.error("Error executing hear sensor:", error);
  }
  if (!nearest) clearRuleTarget(ctx);
  setSensorOutput(ctx, EcosimTypeIds.Sound, HEARD_SOUND_OUTPUT, nearest ? mkSoundValue(nearest.sound.name) : NIL_VALUE);
  return nearest ? TRUE_VALUE : FALSE_VALUE;
}

export default {
  ...EcosimHostActions.Hear,
  callDef,
  fn: { exec: execHear },
  isAsync: false,
  outputType: CoreTypeIds.Boolean,
  headOnly: true,
  outputs,
  metadata: { label: "hear" },
  capabilities: TargetActorCapabilityBitSet,
} satisfies CreateHostSensorOptions;

export const modifiers: ModifierTileInput[] = [
  { id: TileIds.Modifier.ActorKindCarnivore, label: "carnivore" },
  { id: TileIds.Modifier.ActorKindHerbivore, label: "herbivore" },
  { id: TileIds.Modifier.ActorKindPlant, label: "plant" },
  { id: TileIds.Modifier.DistanceNearby, label: "nearby" },
  { id: TileIds.Modifier.DistanceFarAway, label: "far away" },
];

export const parameters: ParameterTileInput[] = [
  { id: TileIds.Parameter.AnonymousSound, dataType: EcosimTypeIds.Sound, hidden: true },
];
