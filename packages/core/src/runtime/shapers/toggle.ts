import type { ReadonlyList } from "../../platform/list";
import { CoreHostActions } from "../abi-ids";
import { bag } from "../call-spec";
import type { ExecutionContext, HostActionBinding } from "../context";
import { getCallSiteState, setCallSiteState } from "../context";
import {
  type ActionDescriptor,
  type BrainActionCallDef,
  mkShaperActionDescriptor,
  mkShaperCallDef,
} from "../function-defs";
import { mkShaperTileId } from "../tile-ids";
import { FALSE_VALUE, isBooleanValue, TRUE_VALUE, type Value } from "../value";

const callDef: BrainActionCallDef = mkShaperCallDef(bag());

/** The signal slot: the bit `toggle` reads. */
const kSignalSlotId = 0;

/** What `toggle` keeps at its call site: the bit it holds and the bit it last read. */
type ToggleState = {
  held: boolean;
  previous: boolean;
};

/** Switch off, and count the bit before the next sample as false. */
function onPageEntered(ctx: ExecutionContext) {
  const state: ToggleState = { held: false, previous: false };
  setCallSiteState(ctx, state);
}

/** The held bit, flipped on a sample whose bit is true where the sample before was not. */
function execToggle(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const signal = args.get(kSignalSlotId);
  const bit = isBooleanValue(signal) && signal.v;
  let state = getCallSiteState<ToggleState>(ctx);
  if (state === undefined) {
    state = { held: false, previous: false };
    setCallSiteState(ctx, state);
  }
  if (bit && !state.previous) state.held = !state.held;
  state.previous = bit;
  return state.held ? TRUE_VALUE : FALSE_VALUE;
}

const fn = { onPageEntered, exec: execToggle };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Toggle.fnId, name: CoreHostActions.Toggle.key, callDef, isAsync: false, fn },
  { reads: "bit", produces: "bit" }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Toggle.actionId,
  onPageEntered,
  execSync: execToggle,
};

export default {
  key: CoreHostActions.Toggle.key,
  tileId: mkShaperTileId(CoreHostActions.Toggle.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
