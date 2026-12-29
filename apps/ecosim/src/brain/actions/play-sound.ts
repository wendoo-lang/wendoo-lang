import {
  type AsyncHandle,
  bag,
  type CreateHostActuatorOptions,
  type ExecutionContext,
  getSlotId,
  logger,
  type ModifierTileInput,
  mkCallDef,
  mod,
  optional,
  type ParameterTileInput,
  param,
  type ReadonlyList,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/app";
import { EcosimHostActions } from "@/brain/abi-ids";
import { hasArg } from "@/brain/actions/utils";
import { getSelf } from "@/brain/execution-context-types";
import { ICON_BASE } from "@/brain/icon-base";
import { DEFAULT_SOUND_NAME, findSound } from "@/brain/sounds";
import { TileIds } from "@/brain/tileids";
import { EcosimTypeIds, extractSoundName, mkSoundValue } from "@/brain/type-system";

const AnonSound = param(TileIds.Parameter.AnonymousSound, {
  anonymous: true,
  name: "sound",
  default: mkSoundValue(DEFAULT_SOUND_NAME),
});
const UntilDone = mod(TileIds.Modifier.UntilDone);

const callDef = mkCallDef(bag(optional(AnonSound), optional(UntilDone)));

const kSoundSlotId = getSlotId(callDef, AnonSound);
const kUntilDoneSlotId = getSlotId(callDef, UntilDone);

/**
 * Start the call's sound and settle `handle`: with `until done` when the sound
 * ends, else at once. Settles at once too when no sound starts, because the
 * creature is making one already or the name is of no sound.
 */
function execPlaySound(ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void {
  const settle = () => handle.resolve(VOID_VALUE);
  const self = getSelf(ctx);
  if (!self) {
    logger.warn("Play sound actuator called without Actor in execution context");
    settle();
    return;
  }
  const name = hasArg(args, kSoundSlotId) ? extractSoundName(args.at(kSoundSlotId)) : DEFAULT_SOUND_NAME;
  const sound = name === undefined ? undefined : findSound(name);
  const waits = hasArg(args, kUntilDoneSlotId);
  const started = sound !== undefined && self.engine.playSound(self, sound, waits ? settle : undefined);
  if (!started || !waits) settle();
}

export default {
  ...EcosimHostActions.PlaySound,
  callDef,
  fn: { exec: execPlaySound },
  isAsync: true,
  metadata: { label: "play sound", iconUrl: `${ICON_BASE}/play_sound.svg` },
} satisfies CreateHostActuatorOptions;

export const modifiers: ModifierTileInput[] = [
  { id: TileIds.Modifier.UntilDone, label: "until done", iconUrl: `${ICON_BASE}/until_done.svg` },
];

export const parameters: ParameterTileInput[] = [
  { id: TileIds.Parameter.AnonymousSound, dataType: EcosimTypeIds.Sound, hidden: true },
];
