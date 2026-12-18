import type { ReadonlyList } from "../../platform/list";
import { MathOps } from "../../platform/math";
import { CoreHostActions } from "../abi-ids";
import { bag, optional, param } from "../call-spec";
import type { ExecutionContext, HostActionBinding } from "../context";
import { getCallSiteState, setCallSiteState } from "../context";
import {
  type ActionDescriptor,
  type BrainActionCallDef,
  getSlotId,
  mkShaperActionDescriptor,
  mkShaperCallDef,
} from "../function-defs";
import { CoreParameterId, mkShaperTileId } from "../tile-ids";
import {
  FALSE_VALUE,
  isBooleanValue,
  isNilValue,
  isNumberValue,
  mkNumberValue,
  TRUE_VALUE,
  type Value,
} from "../value";

/** The number of rising samples per firing when the bare number is left out. */
const kDefaultEvery = 2;

const Every = param(CoreParameterId.AnonymousNumber, {
  name: "n",
  anonymous: true,
  default: mkNumberValue(kDefaultEvery),
});

const callDef: BrainActionCallDef = mkShaperCallDef(bag(optional(Every)));

/** The signal slot: the bit `nth` reads. */
const kSignalSlotId = 0;
const kEverySlotId = getSlotId(callDef, Every);

/** What `nth` keeps at its call site: the rising samples counted since it last fired and the bit it last read. */
type NthState = {
  count: number;
  previous: boolean;
};

/** Start the count at 0, with the bit before the next sample counted as false. */
function onPageEntered(ctx: ExecutionContext) {
  const state: NthState = { count: 0, previous: false };
  setCallSiteState(ctx, state);
}

/**
 * True on a sample whose bit is true where the sample before was not and that
 * brings the count of such samples to `n` or more, which starts the count at 0
 * again; false on every other sample. An `n` left out (nil) is the default;
 * any other `n` that is not a number counts nothing and gives false, though
 * the bit is read.
 */
function execNth(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const signal = args.get(kSignalSlotId);
  const bit = isBooleanValue(signal) && signal.v;
  let state = getCallSiteState<NthState>(ctx);
  if (state === undefined) {
    state = { count: 0, previous: false };
    setCallSiteState(ctx, state);
  }
  const rises = bit && !state.previous;
  state.previous = bit;
  const every = args.get(kEverySlotId);
  let n = kDefaultEvery;
  if (every !== undefined && !isNilValue(every)) {
    if (!isNumberValue(every) || MathOps.isNaN(every.v)) return FALSE_VALUE;
    n = every.v;
  }
  if (!rises) return FALSE_VALUE;
  state.count += 1;
  if (state.count < n) return FALSE_VALUE;
  state.count = 0;
  return TRUE_VALUE;
}

const fn = { onPageEntered, exec: execNth };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Nth.fnId, name: CoreHostActions.Nth.key, callDef, isAsync: false, fn },
  { reads: "bit", produces: "bit" }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Nth.actionId,
  onPageEntered,
  execSync: execNth,
};

export default {
  key: CoreHostActions.Nth.key,
  tileId: mkShaperTileId(CoreHostActions.Nth.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
