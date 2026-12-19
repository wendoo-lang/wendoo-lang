import { List, type ReadonlyList } from "../../platform/list";
import { MathOps } from "../../platform/math";
import { CoreHostActions } from "../abi-ids";
import { bag, optional, param } from "../call-spec";
import type { ExecutionContext, HostActionBinding } from "../context";
import { clearCallSiteState, getCallSiteState, setCallSiteState } from "../context";
import { CoreTypeIds } from "../core-types";
import {
  type ActionDescriptor,
  type BrainActionCallDef,
  getSlotId,
  mkShaperActionDescriptor,
  mkShaperCallDef,
} from "../function-defs";
import { CoreParameterId, mkShaperTileId } from "../tile-ids";
import { NativeType } from "../type-defs";
import {
  FALSE_VALUE,
  isBooleanValue,
  isEnumValue,
  isNumberValue,
  isStringValue,
  TRUE_VALUE,
  type Value,
} from "../value";

const By = param(CoreParameterId.By, { name: "amount" });

const callDef: BrainActionCallDef = mkShaperCallDef(bag(optional(By)));

/** The signal slot: the value `changed` reads. */
const kSignalSlotId = 0;
const kBySlotId = getSlotId(callDef, By);

/** Forget the sample kept at the call site, so the next sample is a first one. */
function onPageEntered(ctx: ExecutionContext) {
  clearCallSiteState(ctx);
}

/**
 * Whether `a` and `b` are the same value: of one kind and equal, two numbers
 * both not-a-number included, two enum values of one enum type and member.
 */
function sameValue(a: Value, b: Value): boolean {
  if (isNumberValue(a) && isNumberValue(b)) return a.v === b.v || (MathOps.isNaN(a.v) && MathOps.isNaN(b.v));
  if (isBooleanValue(a) && isBooleanValue(b)) return a.v === b.v;
  if (isStringValue(a) && isStringValue(b)) return a.v === b.v;
  if (isEnumValue(a) && isEnumValue(b)) return a.typeId === b.typeId && a.v === b.v;
  return false;
}

/**
 * False on the first sample after a reset, which it keeps. After it, without a
 * number `by` and a number input: true when the input is not the same value as
 * the kept sample, the input kept either way. With both: the kept sample is the
 * reference. A not-a-number reference is replaced by the input, the sample
 * false, as a first sample. Else the input reads true and becomes it when
 * `d = |r(input - reference)|`, `r` the profile's rounding, is above 0 and at
 * least the amount.
 */
function execChanged(ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  const input = args.get(kSignalSlotId);
  const kept = getCallSiteState<Value>(ctx);
  if (kept === undefined) {
    setCallSiteState(ctx, input);
    return FALSE_VALUE;
  }
  const amount = args.get(kBySlotId);
  if (isNumberValue(amount) && isNumberValue(input) && isNumberValue(kept)) {
    if (MathOps.isNaN(kept.v)) {
      setCallSiteState(ctx, input);
      return FALSE_VALUE;
    }
    const d = MathOps.abs(ctx.services.app.numerics.round(input.v - kept.v));
    if (!(d > 0 && d >= amount.v)) return FALSE_VALUE;
    setCallSiteState(ctx, input);
    return TRUE_VALUE;
  }
  setCallSiteState(ctx, input);
  return sameValue(input, kept) ? FALSE_VALUE : TRUE_VALUE;
}

const fn = { onPageEntered, exec: execChanged };

const descriptor: ActionDescriptor = mkShaperActionDescriptor(
  { id: CoreHostActions.Changed.fnId, name: CoreHostActions.Changed.key, callDef, isAsync: false, fn },
  {
    reads: "value",
    inputKinds: List.from([NativeType.Number, NativeType.Boolean, NativeType.String, NativeType.Enum]),
    produces: "value",
    outputType: CoreTypeIds.Boolean,
  }
);

const binding: HostActionBinding = {
  binding: "host",
  descriptor,
  id: CoreHostActions.Changed.actionId,
  onPageEntered,
  execSync: execChanged,
};

export default {
  key: CoreHostActions.Changed.key,
  tileId: mkShaperTileId(CoreHostActions.Changed.key),
  isAsync: false,
  descriptor,
  binding,
  fn,
  callDef,
};
