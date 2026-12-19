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

/** The seconds the duration of `cooldown` is when its number is left out. */
const kDefaultSeconds = 1;

const Duration = timingDurationArg(kDefaultSeconds);

const callDef: BrainActionCallDef = mkShaperCallDef(bag(optional(Duration)));

/** The signal slot: the bit `cooldown` reads. */
const kSignalSlotId = 0;
const kDurationSlotId = getSlotId(callDef, Duration);

/** What `cooldown` keeps at its call site: the time, in milliseconds, of the last sample it passed, if it has passed one. */
type CooldownState = {
  lastPassed: number | undefined;
};

/** Start with no sample passed. */
function onPageEntered(ctx: ExecutionContext) {
  const state: CooldownState = { lastPassed: undefined };
  setCallSiteState(ctx, state);
}

/**
 * True on a sample whose bit is true when no sample has passed since the reset
 * or `ctx.time` is the duration or more after the last that did; that sample
 * passes, and its time is kept. False on every other sample, which keeps
 * nothing. The duration `d` seconds is `round(d * 1000)` milliseconds by the
 * profile's rounding. A duration that is not a number gives false and passes
 * nothing.
 */
function execCooldown(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const signal = args.get(kSignalSlotId);
  const bit = isBooleanValue(signal) && signal.v;
  let state = getCallSiteState<CooldownState>(ctx);
  if (state === undefined) {
    state = { lastPassed: undefined };
    setCallSiteState(ctx, state);
  }
  if (!bit) return FALSE_VALUE;
  const duration = timingDurationMs(ctx.services.app.numerics, args.get(kDurationSlotId), kDefaultSeconds);
  if (duration === undefined) return FALSE_VALUE;
  if (state.lastPassed !== undefined && ctx.time - state.lastPassed < duration) return FALSE_VALUE;
  state.lastPassed = ctx.time;
  return TRUE_VALUE;
}

const fn = { onPageEntered, exec: execCooldown };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Cooldown.fnId, name: CoreHostActions.Cooldown.key, callDef, isAsync: false, fn },
  { reads: "bit", produces: "bit" }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Cooldown.actionId,
  onPageEntered,
  execSync: execCooldown,
};

export default {
  key: CoreHostActions.Cooldown.key,
  tileId: mkShaperTileId(CoreHostActions.Cooldown.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
