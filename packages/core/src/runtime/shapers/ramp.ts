import type { ReadonlyList } from "../../platform/list";
import { CoreHostActions } from "../abi-ids";
import { bag, optional } from "../call-spec";
import type { ExecutionContext, HostActionBinding } from "../context";
import { getCallSiteState, setCallSiteState } from "../context";
import { CoreTypeIds } from "../core-types";
import {
  type ActionDescriptor,
  type BrainActionCallDef,
  getSlotId,
  mkShaperActionDescriptor,
  mkShaperCallDef,
} from "../function-defs";
import { mkShaperTileId } from "../tile-ids";
import { isBooleanValue, mkNumberValue, type Value } from "../value";
import { timingDurationArg, timingDurationMs } from "./duration";

/** The seconds the duration of `ramp` is when its number is left out. */
const kDefaultSeconds = 1;

const Duration = timingDurationArg(kDefaultSeconds);

const callDef: BrainActionCallDef = mkShaperCallDef(bag(optional(Duration)));

/** The signal slot: the bit `ramp` reads. */
const kSignalSlotId = 0;
const kDurationSlotId = getSlotId(callDef, Duration);

/** What `ramp` keeps at its call site: the time, in milliseconds, the bit rose, while it stays true. */
type RampState = {
  rise: number | undefined;
};

/** Start with no rise kept. */
function onPageEntered(ctx: ExecutionContext) {
  const state: RampState = { rise: undefined };
  setCallSiteState(ctx, state);
}

/**
 * 0 on a sample whose bit is false, which forgets the rise. On a true sample,
 * kept as the rise when none is, the share of the duration elapsed since the
 * rise: with `e = r(t - rise)`, `r` the profile's rounding, 1 when `e` is the
 * duration or more, else `r(e / d)`. A duration that is not a number gives 0
 * and keeps the rise.
 */
function execRamp(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const signal = args.get(kSignalSlotId);
  const bit = isBooleanValue(signal) && signal.v;
  let state = getCallSiteState<RampState>(ctx);
  if (state === undefined) {
    state = { rise: undefined };
    setCallSiteState(ctx, state);
  }
  if (!bit) {
    state.rise = undefined;
    return mkNumberValue(0);
  }
  if (state.rise === undefined) state.rise = ctx.time;
  const numerics = ctx.services.app.numerics;
  const d = timingDurationMs(numerics, args.get(kDurationSlotId), kDefaultSeconds);
  if (d === undefined) return mkNumberValue(0);
  const e = numerics.round(ctx.time - state.rise);
  if (e >= d) return mkNumberValue(1);
  return mkNumberValue(numerics.round(e / d));
}

const fn = { onPageEntered, exec: execRamp };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Ramp.fnId, name: CoreHostActions.Ramp.key, callDef, isAsync: false, fn },
  { reads: "bit", produces: "value", outputType: CoreTypeIds.Number }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Ramp.actionId,
  onPageEntered,
  execSync: execRamp,
};

export default {
  key: CoreHostActions.Ramp.key,
  tileId: mkShaperTileId(CoreHostActions.Ramp.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
