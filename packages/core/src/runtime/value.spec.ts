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
  ValueDict,
} from "@wendoo/core/runtime";

const kOuterId = mkTypeId(NativeType.Struct, "WalkOuter");
const kSlotId = mkTypeId(NativeType.Struct, "WalkSlot");
const kInnerId = mkTypeId(NativeType.Struct, "WalkInner");
const kMoodId = mkTypeId(NativeType.Enum, "WalkMood");
const kListId = mkTypeId(NativeType.List, "WalkList");
const kMapId = mkTypeId(NativeType.Map, "WalkMap");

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

  test("ends on a value that reaches itself, and visits every type id inside it", () => {
    const viaSlot = mkClosedStructValue(kOuterId, List.empty<Value>());
    viaSlot.v?.push(viaSlot);
    viaSlot.v?.push(mkClosedStructValue(kSlotId, List.empty<Value>()));
    assert.deepEqual(visited(viaSlot), [kOuterId, kSlotId]);

    const viaAdded = mkClosedStructValue(kOuterId, List.empty<Value>());
    const back = mkClosedStructValue(kInnerId, List.from<Value>([viaAdded]));
    setAddedField(viaAdded, "back", back);
    setAddedField(viaAdded, "slot", mkClosedStructValue(kSlotId, List.empty<Value>()));
    assert.deepEqual(visited(viaAdded), [kOuterId, kInnerId, kSlotId]);

    const items = List.empty<Value>();
    const viaList = mkListValue(kListId, items);
    items.push(mkClosedStructValue(kOuterId, List.from<Value>([viaList])));
    items.push(mkClosedStructValue(kSlotId, List.empty<Value>()));
    assert.deepEqual(visited(viaList), [kListId, kOuterId, kSlotId]);

    const entries = new ValueDict();
    const viaMap: Value = { t: NativeType.Map, typeId: kMapId, v: entries };
    entries.set("back", mkClosedStructValue(kInnerId, List.from<Value>([viaMap])));
    assert.deepEqual(visited(viaMap), [kMapId, kInnerId]);
  });
});
