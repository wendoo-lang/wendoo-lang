import type { ReadonlyList } from "../../platform/list";
import { CoreHostActions } from "../abi-ids";
import { bag, conditional, optional, param } from "../call-spec";
import type { ExecutionContext, HostActionBinding } from "../context";
import { CoreTypeIds } from "../core-types";
import {
  type ActionDescriptor,
  type BrainActionCallDef,
  getSlotId,
  mkShaperActionDescriptor,
  mkShaperCallDef,
} from "../function-defs";
import { CoreParameterId, mkShaperTileId } from "../tile-ids";
import { isNumberValue, mkNumberValue, NIL_VALUE, type NumberValue, type Value } from "../value";

/** The low end of the input range when `from` is left out. */
const kDefaultInLow = 0;
/** The low end of the output range when `as` is left out. */
const kDefaultOutLow = 0;
/** The high end of the output range when the output `to` is left out. */
const kDefaultOutHigh = 1;

const From = param(CoreParameterId.From, { name: "inLow", default: mkNumberValue(kDefaultInLow) });
const InputTo = param(CoreParameterId.InputTo, { name: "inHigh" });
const As = param(CoreParameterId.As, { name: "outLow", default: mkNumberValue(kDefaultOutLow) });
const OutputTo = param(CoreParameterId.OutputTo, { name: "outHigh", default: mkNumberValue(kDefaultOutHigh) });

/** Any order, the output parameters valid only once the input `to` is placed. */
const callDef: BrainActionCallDef = mkShaperCallDef(
  bag(optional(From), InputTo, conditional("inHigh", optional(As)), conditional("inHigh", optional(OutputTo)))
);

/** The signal slot: the number `mapped` reads. */
const kSignalSlotId = 0;
const kFromSlotId = getSlotId(callDef, From);
const kInputToSlotId = getSlotId(callDef, InputTo);
const kAsSlotId = getSlotId(callDef, As);
const kOutputToSlotId = getSlotId(callDef, OutputTo);

/** The number in `value`, or `fallback` when the slot holds none. */
function numberOr(value: Value | undefined, fallback: number): number {
  return isNumberValue(value) ? value.v : fallback;
}

/**
 * The input remapped linearly from the input range onto the output range,
 * each step rounded by the profile's numerics; an input range of zero width
 * gives the output's low end, and an input at or past an end of the input
 * range gives the output's end exactly. Nothing while the input `to` is not
 * placed.
 */
function execMapped(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const inHighValue = args.get(kInputToSlotId);
  if (!isNumberValue(inHighValue)) return NIL_VALUE;
  const round = ctx.services.app.numerics.round;
  const input = (args.get(kSignalSlotId) as NumberValue).v;
  const inLow = numberOr(args.get(kFromSlotId), kDefaultInLow);
  const outLow = numberOr(args.get(kAsSlotId), kDefaultOutLow);
  const outHigh = numberOr(args.get(kOutputToSlotId), kDefaultOutHigh);
  const span = round(inHighValue.v - inLow);
  if (span === 0) return mkNumberValue(outLow);
  const t = round(round(input - inLow) / span);
  if (t <= 0) return mkNumberValue(outLow);
  if (t >= 1) return mkNumberValue(outHigh);
  return mkNumberValue(round(outLow + round(t * round(outHigh - outLow))));
}

const fn = { exec: execMapped };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Mapped.fnId, name: CoreHostActions.Mapped.key, callDef, isAsync: false, fn },
  { reads: "value", inputType: CoreTypeIds.Number, produces: "value", outputType: CoreTypeIds.Number }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Mapped.actionId,
  execSync: execMapped,
};

export default {
  key: CoreHostActions.Mapped.key,
  tileId: mkShaperTileId(CoreHostActions.Mapped.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
