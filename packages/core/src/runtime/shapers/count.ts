import type { ReadonlyList } from "../../platform/list";
import { CoreHostActions } from "../abi-ids";
import { bag } from "../call-spec";
import type { ExecutionContext, HostActionBinding } from "../context";
import { getCallSiteState, setCallSiteState } from "../context";
import { CoreTypeIds } from "../core-types";
import {
  type ActionDescriptor,
  type BrainActionCallDef,
  mkShaperActionDescriptor,
  mkShaperCallDef,
} from "../function-defs";
import { mkShaperTileId } from "../tile-ids";
import { isBooleanValue, mkNumberValue, type Value } from "../value";

const callDef: BrainActionCallDef = mkShaperCallDef(bag());

/** The signal slot: the bit `count` reads. */
const kSignalSlotId = 0;

/** What `count` keeps at its call site: the rising edges counted and the bit it last read. */
type CountState = {
  count: number;
  previous: boolean;
};

/** Start the count at 0, with the bit before the next sample counted as false. */
function onPageEntered(ctx: ExecutionContext) {
  const state: CountState = { count: 0, previous: false };
  setCallSiteState(ctx, state);
}

/** The number of samples whose bit is true where the sample before was not, this one included. */
function execCount(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const signal = args.get(kSignalSlotId);
  const bit = isBooleanValue(signal) && signal.v;
  let state = getCallSiteState<CountState>(ctx);
  if (state === undefined) {
    state = { count: 0, previous: false };
    setCallSiteState(ctx, state);
  }
  if (bit && !state.previous) state.count += 1;
  state.previous = bit;
  return mkNumberValue(state.count);
}

const fn = { onPageEntered, exec: execCount };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Count.fnId, name: CoreHostActions.Count.key, callDef, isAsync: false, fn },
  { reads: "bit", produces: "value", outputType: CoreTypeIds.Number }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Count.actionId,
  onPageEntered,
  execSync: execCount,
};

export default {
  key: CoreHostActions.Count.key,
  tileId: mkShaperTileId(CoreHostActions.Count.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
