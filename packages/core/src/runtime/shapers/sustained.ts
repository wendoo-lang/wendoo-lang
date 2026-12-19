import type { ReadonlyList } from "../../platform/list";
import { CoreHostActions } from "../abi-ids";
import { bag, optional } from "../call-spec";
import type { ExecutionContext, HostActionBinding } from "../context";
import { getCallSiteState, setCallSiteState } from "../context";
import {
  type ActionDescriptor,
  type BrainActionCallDef,
  getSlotId,
  mkShaperActionDescriptor,
  mkShaperCallDef,
} from "../function-defs";
import { mkShaperTileId } from "../tile-ids";
import { FALSE_VALUE, isBooleanValue, TRUE_VALUE, type Value } from "../value";
import { timingDurationArg, timingDurationMs } from "./duration";

/** The seconds the duration of `sustained` is when its number is left out. */
const kDefaultSeconds = 1;

const Duration = timingDurationArg(kDefaultSeconds);

const callDef: BrainActionCallDef = mkShaperCallDef(bag(optional(Duration)));

/** The signal slot: the bit `sustained` reads. */
const kSignalSlotId = 0;
const kDurationSlotId = getSlotId(callDef, Duration);

/** What `sustained` keeps at its call site: the time, in milliseconds, the current run of true samples began, if one has. */
type SustainedState = {
  since: number | undefined;
};

/** Start with no run of true samples. */
function onPageEntered(ctx: ExecutionContext) {
  const state: SustainedState = { since: undefined };
  setCallSiteState(ctx, state);
}

/**
 * True on a sample whose bit is true when `ctx.time` is the duration or more
 * after the sample that began the current run of true samples; a sample whose
 * bit is true after a false one, or first after a reset, begins a run, and one
 * whose bit is false ends it and gives false. The duration `d` seconds is
 * `round(d * 1000)` milliseconds by the profile's rounding. A duration that is
 * not a number gives false, though the bit begins or ends the run as on any
 * sample.
 */
function execSustained(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const signal = args.get(kSignalSlotId);
  const bit = isBooleanValue(signal) && signal.v;
  let state = getCallSiteState<SustainedState>(ctx);
  if (state === undefined) {
    state = { since: undefined };
    setCallSiteState(ctx, state);
  }
  if (!bit) {
    state.since = undefined;
    return FALSE_VALUE;
  }
  if (state.since === undefined) state.since = ctx.time;
  const duration = timingDurationMs(ctx.services.app.numerics, args.get(kDurationSlotId), kDefaultSeconds);
  if (duration === undefined) return FALSE_VALUE;
  return ctx.time - state.since >= duration ? TRUE_VALUE : FALSE_VALUE;
}

const fn = { onPageEntered, exec: execSustained };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Sustained.fnId, name: CoreHostActions.Sustained.key, callDef, isAsync: false, fn },
  { reads: "bit", produces: "bit" }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Sustained.actionId,
  onPageEntered,
  execSync: execSustained,
};

export default {
  key: CoreHostActions.Sustained.key,
  tileId: mkShaperTileId(CoreHostActions.Sustained.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
