import type { ReadonlyList } from "../../platform/list";
import { CoreHostActions } from "../abi-ids";
import { bag } from "../call-spec";
import type { ExecutionContext, HostActionBinding } from "../context";
import {
  type ActionDescriptor,
  type BrainActionCallDef,
  mkShaperActionDescriptor,
  mkShaperCallDef,
} from "../function-defs";
import { mkShaperTileId } from "../tile-ids";
import { FALSE_VALUE, isBooleanValue, TRUE_VALUE, type Value } from "../value";

const callDef: BrainActionCallDef = mkShaperCallDef(bag());

/** The signal slot: the bit `invert` reads. */
const kSignalSlotId = 0;

/** True on a sample whose bit is false, false on one whose bit is true. */
function execInvert(_ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const signal = args.get(kSignalSlotId);
  return isBooleanValue(signal) && signal.v ? FALSE_VALUE : TRUE_VALUE;
}

const fn = { exec: execInvert };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Invert.fnId, name: CoreHostActions.Invert.key, callDef, isAsync: false, fn },
  { reads: "bit", produces: "bit", inverts: true }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Invert.actionId,
  execSync: execInvert,
};

export default {
  key: CoreHostActions.Invert.key,
  tileId: mkShaperTileId(CoreHostActions.Invert.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
