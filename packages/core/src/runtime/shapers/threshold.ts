import type { ReadonlyList } from "../../platform/list";
import { MathOps } from "../../platform/math";
import { CoreHostActions } from "../abi-ids";
import { bag, optional, param } from "../call-spec";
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
import { CoreParameterId, mkShaperTileId } from "../tile-ids";
import { FALSE_VALUE, isNumberValue, mkNumberValue, type NumberValue, TRUE_VALUE, type Value } from "../value";

/** The rise bound when `above` is left out. */
const kDefaultRise = 0.5;

const Above = param(CoreParameterId.Above, { name: "rise", default: mkNumberValue(kDefaultRise) });
const Below = param(CoreParameterId.Below, { name: "fall", derived: true });

const callDef: BrainActionCallDef = mkShaperCallDef(bag(optional(Above), optional(Below)));

/** The signal slot: the number `threshold` reads. */
const kSignalSlotId = 0;
const kAboveSlotId = getSlotId(callDef, Above);
const kBelowSlotId = getSlotId(callDef, Below);

/** Hold the false side before the next sample. */
function onPageEntered(ctx: ExecutionContext) {
  setCallSiteState(ctx, false);
}

/**
 * True at or above the rise bound, false at or below the fall bound, and the
 * side held before otherwise; the rise check wins a sample both claim. A fall
 * bound left out is the rise bound less a tenth of its magnitude, each step
 * rounded by the profile's numerics.
 */
function execThreshold(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const numerics = ctx.services.app.numerics;
  const input = (args.get(kSignalSlotId) as NumberValue).v;
  const above = args.get(kAboveSlotId);
  const below = args.get(kBelowSlotId);
  const rise = isNumberValue(above) ? above.v : kDefaultRise;
  const fall = isNumberValue(below) ? below.v : numerics.round(rise - numerics.round(MathOps.abs(rise) / 10));
  let held = getCallSiteState<boolean>(ctx) ?? false;
  if (input >= rise) held = true;
  else if (input <= fall) held = false;
  setCallSiteState(ctx, held);
  return held ? TRUE_VALUE : FALSE_VALUE;
}

const fn = { onPageEntered, exec: execThreshold };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Threshold.fnId, name: CoreHostActions.Threshold.key, callDef, isAsync: false, fn },
  { reads: "value", inputType: CoreTypeIds.Number, produces: "value", outputType: CoreTypeIds.Boolean }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Threshold.actionId,
  onPageEntered,
  execSync: execThreshold,
};

export default {
  key: CoreHostActions.Threshold.key,
  tileId: mkShaperTileId(CoreHostActions.Threshold.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
