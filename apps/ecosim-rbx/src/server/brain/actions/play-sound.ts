import {
  type AsyncHandle,
  bag,
  type CreateHostActuatorOptions,
  type ExecutionContext,
  getSlotId,
  logger,
  mkCallDef,
  optional,
  type ParameterTileInput,
  param,
  type ReadonlyList,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/app";
import { EcosimHostActions } from "../abi-ids";
import { getSelf } from "../execution-context-types";
import { DEFAULT_SOUND_NAME, findSound } from "../sounds";
import { TileIds } from "../tileids";
import { EcosimTypeIds, extractSoundName, mkSoundValue } from "../type-system";
import { Immediately, UntilDone } from "./timing";
import { hasArg } from "./utils";

const AnonSound = param(TileIds.Parameter.AnonymousSound, {
  anonymous: true,
  name: "sound",
  default: mkSoundValue(DEFAULT_SOUND_NAME),
});

const callDef = mkCallDef(bag(optional(AnonSound), optional(UntilDone), optional(Immediately)));

const kSoundSlotId = getSlotId(callDef, AnonSound);
const kUntilDoneSlotId = getSlotId(callDef, UntilDone);
const kImmediatelySlotId = getSlotId(callDef, Immediately);

/**
 * Start the call's sound and settle `handle`: with `until done` when the sound
 * ends or is cut off, else at once. With `immediately` the sound cuts off one
 * that was started without it. Settles at once too when no sound starts, because
 * the creature is making one that is not cut off or the name is of no sound.
 */
function execPlaySound(ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const settle = () => handle.resolve(VOID_VALUE);
  const selfActor = getSelf(ctx);
  if (!selfActor) {
    logger.warn("Play sound actuator called without Actor in execution context");
    settle();
    return;
  }
  const name = hasArg(args, kSoundSlotId) ? extractSoundName(args.at(kSoundSlotId)) : DEFAULT_SOUND_NAME;
  const sound = name === undefined ? undefined : findSound(name);
  const waits = hasArg(args, kUntilDoneSlotId);
  const started =
    sound !== undefined &&
    selfActor.engine.playSound(selfActor, sound, waits ? settle : undefined, hasArg(args, kImmediatelySlotId));
  if (!started || !waits) settle();
}

export default {
  ...EcosimHostActions.PlaySound,
  callDef,
  fn: { exec: execPlaySound },
  isAsync: true,
  metadata: { label: "play sound" },
} satisfies CreateHostActuatorOptions;

export const parameters: ParameterTileInput[] = [
  { id: TileIds.Parameter.AnonymousSound, dataType: EcosimTypeIds.Sound, hidden: true },
];
