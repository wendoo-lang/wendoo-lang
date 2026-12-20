import { CoreHostActions } from "../abi-ids";
import type { ExecutionContext, HostActionBinding } from "../context";
import { CoreTypeIds } from "../core-types";
import { type ActionDescriptor, type BrainActionCallDef, type BrainActionCallSpec, mkCallDef } from "../function-defs";
import { mkSensorTileId } from "../tile-ids";
import { NativeType } from "../type-defs";
import type { Value } from "../value";

const callSpec: BrainActionCallSpec = {
  type: "bag",
  items: [],
};

const callDef: BrainActionCallDef = mkCallDef(callSpec);

const descriptor: ActionDescriptor = {
  key: CoreHostActions.Random.key,
  kind: "sensor",
  callDef,
  isAsync: false,
  outputType: CoreTypeIds.Number,
};

/**
 * Reads the next draw of the brain's random stream at the profile's precision.
 * A draw that rounds up to 1 reads as the largest number below 1 the profile
 * holds, so every reading is 0 or more and less than 1.
 */
function fnRandom(ctx: ExecutionContext): Value {
  const { numerics, rng } = ctx.services.app;
  const draw = numerics.round(rng.next());
  return { t: NativeType.Number, v: draw === 1 ? numerics.largestBelowOne : draw };
}

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Random.actionId,
  execSync: fnRandom,
};

export default {
  key: CoreHostActions.Random.key,
  tileId: mkSensorTileId(CoreHostActions.Random.key),
  isAsync: false,
  descriptor,
  binding,
  fn: {
    exec: fnRandom,
  },
  callDef,
};
