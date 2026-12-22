/**
 * Tests for the helpers of the runtime value model that walk a value's
 * contents.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List } from "@wendoo/core";
import {
  forEachValueTypeId,
  mkClosedStructValue,
  mkListValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  type StructValue,
  setAddedField,
  type Value,
} from "@wendoo/core/runtime";

const kOuterId = mkTypeId(NativeType.Struct, "WalkOuter");
const kSlotId = mkTypeId(NativeType.Struct, "WalkSlot");
const kInnerId = mkTypeId(NativeType.Struct, "WalkInner");
const kMoodId = mkTypeId(NativeType.Enum, "WalkMood");
const kListId = mkTypeId(NativeType.List, "WalkList");

/** The type ids `forEachValueTypeId` visits in `value`, in order. */
function visited(value: Value): string[] {
  const typeIds: string[] = [];
  forEachValueTypeId(value, (typeId) => {
    typeIds.push(typeId);
  });
  return typeIds;
}

describe("forEachValueTypeId", () => {
  test("visits the values of a struct's added fields after its slots, and what they hold", () => {
    const mood: Value = { t: NativeType.Enum, typeId: kMoodId, v: "calm" };
    const inner = mkClosedStructValue(kInnerId, List.empty<Value>());
    const outer: StructValue = mkClosedStructValue(
      kOuterId,
      List.from<Value>([mkClosedStructValue(kSlotId, List.empty<Value>())])
    );
    assert.deepEqual(visited(outer), [kOuterId, kSlotId]);

    setAddedField(outer, "count", mkNumberValue(1));
    setAddedField(outer, "mood", mood);
    setAddedField(outer, "items", mkListValue(kListId, List.from<Value>([mood])));
    setAddedField(outer, "inner", inner);
    assert.deepEqual(visited(outer), [kOuterId, kSlotId, kMoodId, kListId, kMoodId, kInnerId]);
  });
});
