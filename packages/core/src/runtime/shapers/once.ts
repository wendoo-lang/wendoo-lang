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

/** The signal slot: the bit `once` reads. */
const kSignalSlotId = 0;

/** Count the bit before the next sample as false. */
function onPageEntered(ctx: ExecutionContext) {
  setCallSiteState(ctx, false);
}

/** True on a sample whose bit is true where the sample before was not, else false. */
function execOnce(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const signal = args.get(kSignalSlotId);
  const bit = isBooleanValue(signal) && signal.v;
  const previous = getCallSiteState<boolean>(ctx) ?? false;
  setCallSiteState(ctx, bit);
  return bit && !previous ? TRUE_VALUE : FALSE_VALUE;
}

const fn = { onPageEntered, exec: execOnce };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Once.fnId, name: CoreHostActions.Once.key, callDef, isAsync: false, fn },
  { reads: "bit", produces: "bit" }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Once.actionId,
  onPageEntered,
  execSync: execOnce,
};

export default {
  key: CoreHostActions.Once.key,
  tileId: mkShaperTileId(CoreHostActions.Once.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
