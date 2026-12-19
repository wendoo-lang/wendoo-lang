import type { ReadonlyList } from "../../platform/list";
import { MathOps } from "../../platform/math";
import { CoreHostActions } from "../abi-ids";
import { bag, optional } from "../call-spec";
import type { ExecutionContext, HostActionBinding } from "../context";
import { clearCallSiteState, getCallSiteState, setCallSiteState } from "../context";
import { CoreTypeIds } from "../core-types";
import {
  type ActionDescriptor,
  type BrainActionCallDef,
  getSlotId,
  mkShaperActionDescriptor,
  mkShaperCallDef,
} from "../function-defs";
import { mkShaperTileId } from "../tile-ids";
import { mkNumberValue, type NumberValue, type Value } from "../value";
import { timingDurationArg, timingDurationMs } from "./duration";

/** The seconds the duration of `smoothed` is when its number is left out. */
const kDefaultSeconds = 0.5;

const Duration = timingDurationArg(kDefaultSeconds);

const callDef: BrainActionCallDef = mkShaperCallDef(bag(optional(Duration)));

/** The signal slot: the number `smoothed` reads. */
const kSignalSlotId = 0;
const kDurationSlotId = getSlotId(callDef, Duration);

/**
 * What `smoothed` keeps at its call site: the straight line its output
 * follows, from the number `from` at the time `since`, in milliseconds,
 * to the number `to` one duration later.
 */
type SmoothedLine = {
  from: number;
  to: number;
  since: number;
};

/** Forget the line kept at the call site, so the next sample is a first one. */
function onPageEntered(ctx: ExecutionContext) {
  clearCallSiteState(ctx);
}

/**
 * The value of `line` at the time `time` for a duration of `d` milliseconds:
 * with `e = r(time - since)`, `to` when `e >= d`, else
 * `r(from + r(r(to - from) * r(e / d)))`, `r` the profile's rounding.
 */
function lineValueAt(line: SmoothedLine, time: number, d: number, round: (x: number) => number): number {
  const e = round(time - line.since);
  if (e >= d) return line.to;
  return round(line.from + round(round(line.to - line.from) * round(e / d)));
}

/**
 * The output moves in a straight line from where it stands to the input,
 * arriving one duration after the input last changed. A first sample, a
 * duration that is not a number, or a line gone not-a-number starts the line
 * at the input and gives it. Else a sample whose input is not the same number
 * as the line's end starts a line from the line's value toward the input,
 * giving that value (the input itself at a duration of 0 or below); any other
 * sample gives the line's value.
 */
function execSmoothed(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const input = (args.get(kSignalSlotId) as NumberValue).v;
  const time = ctx.time;
  const numerics = ctx.services.app.numerics;
  const d = timingDurationMs(numerics, args.get(kDurationSlotId), kDefaultSeconds);
  const line = getCallSiteState<SmoothedLine>(ctx);
  if (line === undefined || d === undefined) {
    setCallSiteState(ctx, { from: input, to: input, since: time });
    return mkNumberValue(input);
  }
  const value = lineValueAt(line, time, d, numerics.round);
  if (MathOps.isNaN(value)) {
    setCallSiteState(ctx, { from: input, to: input, since: time });
    return mkNumberValue(input);
  }
  if (input !== line.to) {
    setCallSiteState(ctx, { from: value, to: input, since: time });
    return mkNumberValue(d <= 0 ? input : value);
  }
  return mkNumberValue(value);
}

const fn = { onPageEntered, exec: execSmoothed };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Smoothed.fnId, name: CoreHostActions.Smoothed.key, callDef, isAsync: false, fn },
  { reads: "value", inputType: CoreTypeIds.Number, produces: "value", outputType: CoreTypeIds.Number }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Smoothed.actionId,
  onPageEntered,
  execSync: execSmoothed,
};

export default {
  key: CoreHostActions.Smoothed.key,
  tileId: mkShaperTileId(CoreHostActions.Smoothed.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
