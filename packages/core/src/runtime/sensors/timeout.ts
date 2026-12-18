import type { ReadonlyList } from "../../platform/list";
import { MathOps } from "../../platform/math";
import { CoreHostActions } from "../abi-ids";
import { bag, optional, param } from "../call-spec";
import type { ExecutionContext, HostActionBinding } from "../context";
import { getCallSiteState, setCallSiteState } from "../context";
import { CoreTypeIds } from "../core-types";
import { durationMs } from "../duration-ms";
import { type ActionDescriptor, type BrainActionCallDef, getSlotId, mkCallDef } from "../function-defs";
import { CoreParameterId, mkSensorTileId } from "../tile-ids";
import { FALSE_VALUE, isNilValue, isNumberValue, mkNumberValue, TRUE_VALUE, type Value } from "../value";

/** Seconds between firings when the slot is empty. */
const DEFAULT_DELAY_SECONDS = 1;

const AnonNumber = param(CoreParameterId.AnonymousNumber, {
  name: "seconds",
  anonymous: true,
  unit: "seconds",
  default: mkNumberValue(DEFAULT_DELAY_SECONDS),
});

const callDef: BrainActionCallDef = mkCallDef(bag(optional(AnonNumber)));

const descriptor: ActionDescriptor = {
  key: CoreHostActions.Timeout.key,
  kind: "sensor",
  callDef,
  isAsync: false,
  outputType: CoreTypeIds.Boolean,
};

const kAnonymousNumberSlotId = getSlotId(callDef, AnonNumber);

type TimeoutState = {
  fireTime: number;
  lastTick: number;
};

function onPageEntered(ctx: ExecutionContext) {
  const state: TimeoutState = {
    fireTime: 0,
    // -2 ensures the first tick (0) triggers the skip-reset branch
    // (0 !== -2 + 1), which sets fireTime to ctx.time plus the delay in
    // milliseconds instead of firing immediately.
    lastTick: -2,
  };
  setCallSiteState(ctx, state);
}

/**
 * True on the first read at or after the armed time, which then re-arms; a
 * read whose call site was not read on the think before re-arms first. It arms
 * `round(delay * 1000)` milliseconds after the read, by the profile's rounding.
 * A delay that is not a number reads false and leaves the timer as it was.
 */
function execTimeout(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  let delay = DEFAULT_DELAY_SECONDS;
  const anonNumberValue = args.get(kAnonymousNumberSlotId);
  if (anonNumberValue !== undefined && !isNilValue(anonNumberValue)) {
    // An empty slot arrives as nil and runs the default delay.
    if (!isNumberValue(anonNumberValue) || MathOps.isNaN(anonNumberValue.v)) {
      return FALSE_VALUE;
    }
    delay = anonNumberValue.v;
  }

  let state = getCallSiteState<TimeoutState>(ctx);
  if (!state) {
    state = {
      fireTime: 0,
      // -2 ensures the first tick (0) triggers the skip-reset branch
      // (0 !== -2 + 1), which sets fireTime to ctx.time plus the delay in
      // milliseconds instead of firing immediately.
      lastTick: -2,
    };
    setCallSiteState(ctx, state);
  }

  const delayMs = durationMs(ctx.services.app.numerics, delay);
  let shouldFire = false;

  if (ctx.currentTick !== state.lastTick + 1) {
    // Ticks were skipped -- reset the timer
    state.fireTime = ctx.time + delayMs;
  }

  if (ctx.time >= state.fireTime) {
    shouldFire = true;
    state.fireTime = ctx.time + delayMs;
  }

  state.lastTick = ctx.currentTick;

  return shouldFire ? TRUE_VALUE : FALSE_VALUE;
}

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Timeout.actionId,
  onPageEntered,
  execSync: execTimeout,
};

export default {
  key: CoreHostActions.Timeout.key,
  tileId: mkSensorTileId(CoreHostActions.Timeout.key),
  isAsync: false,
  descriptor,
  binding,
  fn: {
    onPageEntered,
    exec: execTimeout,
  },
  callDef,
};
