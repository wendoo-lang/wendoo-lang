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

/** The seconds the duration of `linger` is when its number is left out. */
const kDefaultSeconds = 1;

const Duration = timingDurationArg(kDefaultSeconds);

const callDef: BrainActionCallDef = mkShaperCallDef(bag(optional(Duration)));

/** The signal slot: the bit `linger` reads. */
const kSignalSlotId = 0;
const kDurationSlotId = getSlotId(callDef, Duration);

/** What `linger` keeps at its call site: the time, in milliseconds, of the last sample whose bit was true, if one was. */
type LingerState = {
  lastTrue: number | undefined;
};

/** Start with no sample whose bit was true. */
function onPageEntered(ctx: ExecutionContext) {
  const state: LingerState = { lastTrue: undefined };
  setCallSiteState(ctx, state);
}

/**
 * True on a sample whose bit is true, which it keeps as the last true sample;
 * on a sample whose bit is false, true while `ctx.time` is less than the
 * duration after the last true sample since the reset, else false. The
 * duration `d` seconds is `round(d * 1000)` milliseconds by the profile's
 * rounding. A duration that is not a number gives false, though a true bit is
 * kept as on any sample.
 */
function execLinger(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const signal = args.get(kSignalSlotId);
  const bit = isBooleanValue(signal) && signal.v;
  let state = getCallSiteState<LingerState>(ctx);
  if (state === undefined) {
    state = { lastTrue: undefined };
    setCallSiteState(ctx, state);
  }
  if (bit) state.lastTrue = ctx.time;
  const duration = timingDurationMs(ctx.services.app.numerics, args.get(kDurationSlotId), kDefaultSeconds);
  if (duration === undefined) return FALSE_VALUE;
  if (bit) return TRUE_VALUE;
  if (state.lastTrue === undefined) return FALSE_VALUE;
  return ctx.time - state.lastTrue < duration ? TRUE_VALUE : FALSE_VALUE;
}

const fn = { onPageEntered, exec: execLinger };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Linger.fnId, name: CoreHostActions.Linger.key, callDef, isAsync: false, fn },
  { reads: "bit", produces: "bit" }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Linger.actionId,
  onPageEntered,
  execSync: execLinger,
};

export default {
  key: CoreHostActions.Linger.key,
  tileId: mkShaperTileId(CoreHostActions.Linger.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
