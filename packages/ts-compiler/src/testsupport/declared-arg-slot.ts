import assert from "node:assert/strict";
import type { BrainActionCallDef, BrainActionDeclaredArgSlot } from "@wendoo/core/runtime";
import { isDeclaredArgSlot } from "@wendoo/core/runtime";

/** The declared slot at `slotId` of `callDef`. Fails the calling test when that slot is a signal or presence slot. */
export function declaredArgSlot(callDef: BrainActionCallDef, slotId: number): BrainActionDeclaredArgSlot {
  const slot = callDef.argSlots.get(slotId);
  assert.ok(isDeclaredArgSlot(slot), `slot ${slotId} is a declared slot`);
  return slot;
}
