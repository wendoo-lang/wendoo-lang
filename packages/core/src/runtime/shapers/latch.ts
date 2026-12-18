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

/** The signal slot: the bit `latch` reads. */
const kSignalSlotId = 0;

/** Release the held bit before the next sample. */
function onPageEntered(ctx: ExecutionContext) {
  setCallSiteState(ctx, false);
}

/** True from the first sample whose bit is true, and on every sample after it until the state is reset. */
function execLatch(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const signal = args.get(kSignalSlotId);
  const held = (getCallSiteState<boolean>(ctx) ?? false) || (isBooleanValue(signal) && signal.v);
  setCallSiteState(ctx, held);
  return held ? TRUE_VALUE : FALSE_VALUE;
}

const fn = { onPageEntered, exec: execLatch };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Latch.fnId, name: CoreHostActions.Latch.key, callDef, isAsync: false, fn },
  { reads: "bit", produces: "bit" }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Latch.actionId,
  onPageEntered,
  execSync: execLatch,
};

export default {
  key: CoreHostActions.Latch.key,
  tileId: mkShaperTileId(CoreHostActions.Latch.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
