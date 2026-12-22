/**
 * Determinism of the trace renderer: one event sequence renders one text, and
 * one committed corpus binary replayed twice renders one trace. The text of the
 * struct value token, with and without added fields, and of the reference to a
 * value already printed is pinned here too.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  List,
  mkClosedStructValue,
  mkListValue,
  mkNativeStructValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type StructValue,
  TRUE_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/app";
import { ErrorCode, type NumberPrecision, setAddedField } from "@wendoo/core/runtime";
import { programBinPath, readManifest, tracePath } from "./corpus";
import { runTrace } from "./mint";
import { CONFORMANCE_POINT_TYPE_ID, CONFORMANCE_PROFILE_ID } from "./profile";
import { OBSERVABLE_TRACE_FORMAT_VERSION, ObservableTraceWriter } from "./trace";

/** Matches any character outside the printable ASCII range and the LF line ending. */
const NON_TRACE_CHARACTER = /[^\x20-\x7e\n]/;

/** Type id of the lists these values hold; a list's token does not render it. */
const LIST_TYPE_ID = mkTypeId(NativeType.List, "TraceList");

/** Feeds one writer the same event sequence, covering every core line kind. */
function renderSampleTrace(precision: NumberPrecision): string {
  const writer = new ObservableTraceWriter({ profileId: CONFORMANCE_PROFILE_ID, precision });
  const args: List<Value> = List.from<Value>([mkNumberValue(1.5), mkStringValue('a"b'), TRUE_VALUE, NIL_VALUE]);
  writer.tick(1, 16, 0);
  writer.hostActionCall(0x400, 3, args, mkNumberValue(-2));
  writer.hostActionCallAsync(0x402, 4, args);
  writer.bytecodeActionCall(1, 5, args, VOID_VALUE);
  writer.bytecodeActionCallAsync(1, 6, args);
  writer.fiberFault(7, ErrorCode.HostError);
  return writer.render();
}

describe("the trace renderer", () => {
  test("renders the same event sequence to the same text at each precision", () => {
    for (const precision of ["f32", "f64"] as const) {
      assert.equal(renderSampleTrace(precision), renderSampleTrace(precision));
    }
  });

  test("renders the two precisions differently, and heads every trace with the locked header", () => {
    const f32 = renderSampleTrace("f32");
    const f64 = renderSampleTrace("f64");
    assert.notEqual(f32, f64, "a number renders at the profile's own width");
    for (const [precision, text] of [
      ["f32", f32],
      ["f64", f64],
    ] as const) {
      assert.deepEqual(text.split("\n").slice(0, 3), [
        `mctrace ${OBSERVABLE_TRACE_FORMAT_VERSION.toString(16)}`,
        `profile ${CONFORMANCE_PROFILE_ID.toString(16)}`,
        `precision ${precision}`,
      ]);
    }
  });

  test("ends every line, and the trace itself, with a single newline", () => {
    const text = renderSampleTrace("f64");
    assert.ok(text.endsWith("\n"));
    assert.ok(!text.endsWith("\n\n"));
    assert.equal(NON_TRACE_CHARACTER.test(text), false, "the trace is ASCII with LF line endings");
  });
});

/** The token of `value` in the result position of an action line. */
function tokenOf(value: Value): string {
  const writer = new ObservableTraceWriter({ profileId: CONFORMANCE_PROFILE_ID, precision: "f32" });
  writer.hostActionCall(0, 0, List.empty<Value>(), value);
  return writer.render().trimEnd().split(" result ")[1];
}

/** A `Point` value holding `slots`, whatever their kinds. */
const pointOf = (...slots: Value[]) => mkClosedStructValue(CONFORMANCE_POINT_TYPE_ID, List.from<Value>(slots));

describe("the struct token", () => {
  const point = () => pointOf(TRUE_VALUE, NIL_VALUE);

  test("ends after the slots when the value has no added field", () => {
    assert.equal(tokenOf(point()), "struct 2 bool 1 nil");
  });

  test("writes the added count before the slots, and each added field after them, its name quoted", () => {
    const inner = point();
    setAddedField(inner, "in", NIL_VALUE);
    const outer = point();
    setAddedField(outer, 'z"', mkStringValue("s"));
    setAddedField(outer, "a", inner);
    setAddedField(outer, 'z"', mkNumberValue(1.5));
    assert.equal(
      tokenOf(outer),
      'struct 2 added 2 bool 1 nil "z\\"" number 3fc00000 "a" struct 2 added 1 bool 1 nil "in" nil'
    );
  });

  test("tells an added field of a struct from one of the struct in its last slot", () => {
    const outerAdded = pointOf(NIL_VALUE, point());
    setAddedField(outerAdded, "tag", TRUE_VALUE);
    const inner = point();
    setAddedField(inner, "tag", TRUE_VALUE);
    const innerAdded = pointOf(NIL_VALUE, inner);
    assert.notEqual(tokenOf(outerAdded), tokenOf(innerAdded));
    assert.equal(tokenOf(outerAdded), 'struct 2 added 1 nil struct 2 bool 1 nil "tag" bool 1');
    assert.equal(tokenOf(innerAdded), 'struct 2 nil struct 2 added 1 bool 1 nil "tag" bool 1');
  });

  test("is opaque for a value whose contents cannot be reached, followed by its added fields when it has some", () => {
    const value = mkNativeStructValue(CONFORMANCE_POINT_TYPE_ID, {});
    assert.equal(tokenOf(value), "opaque");
    setAddedField(value, "tag", TRUE_VALUE);
    setAddedField(value, "a", NIL_VALUE);
    assert.equal(tokenOf(value), 'opaque added 2 "tag" bool 1 "a" nil');

    const bare: StructValue = { t: NativeType.Struct, typeId: CONFORMANCE_POINT_TYPE_ID };
    assert.equal(tokenOf(bare), "opaque");
    setAddedField(bare, "tag", TRUE_VALUE);
    assert.equal(tokenOf(bare), 'opaque added 1 "tag" bool 1', "neither storage nor a host object");
  });
});

/**
 * Within one top-level value, every struct and every list is printed once and
 * numbered from 0 in the order it is first printed, whatever token it prints.
 * `ref <index>` stands for every later meeting of it, inside its own token or
 * after it.
 */
describe("the reference token", () => {
  test("stands for a struct that holds itself in a slot, in an added field, and through a list in a slot", () => {
    const viaSlot = pointOf(NIL_VALUE);
    viaSlot.v?.set(0, viaSlot);
    assert.equal(tokenOf(viaSlot), "struct 1 ref 0");

    const viaAdded = pointOf(TRUE_VALUE);
    setAddedField(viaAdded, "self", viaAdded);
    assert.equal(tokenOf(viaAdded), 'struct 1 added 1 bool 1 "self" ref 0');

    const viaList = pointOf(NIL_VALUE);
    viaList.v?.set(0, mkListValue(LIST_TYPE_ID, List.from<Value>([viaList])));
    assert.equal(tokenOf(viaList), "struct 1 list 1 ref 0");
  });

  test("stands for a list that holds itself, and for one held twice", () => {
    const items = List.empty<Value>();
    const list = mkListValue(LIST_TYPE_ID, items);
    items.push(list);
    assert.equal(tokenOf(list), "list 1 ref 0");
    const empty = mkListValue(LIST_TYPE_ID, List.empty<Value>());
    assert.equal(tokenOf(pointOf(empty, empty)), "struct 2 list 0 ref 1");
  });

  test("stands for a value that renders opaque, with or without added fields", () => {
    const value = mkNativeStructValue(CONFORMANCE_POINT_TYPE_ID, {});
    assert.equal(tokenOf(pointOf(value, value)), "struct 2 opaque ref 1");
    setAddedField(value, "self", value);
    setAddedField(value, "in", pointOf(value));
    assert.equal(tokenOf(value), 'opaque added 2 "self" ref 0 "in" struct 1 ref 0');
  });

  test("tells which value it stands for", () => {
    const toInner = pointOf(NIL_VALUE);
    toInner.v?.set(0, toInner);
    const toOuter = pointOf(NIL_VALUE);
    const outer = pointOf(toOuter);
    toOuter.v?.set(0, outer);
    assert.equal(tokenOf(outer), "struct 1 struct 1 ref 0");
    assert.equal(tokenOf(pointOf(toInner)), "struct 1 struct 1 ref 1");
  });

  test("tells one struct held twice from two equal structs", () => {
    const shared = pointOf();
    assert.equal(tokenOf(pointOf(shared, shared)), "struct 2 struct 0 ref 1");
    assert.equal(tokenOf(pointOf(pointOf(), pointOf())), "struct 2 struct 0 struct 0");
  });

  test("numbers in print order, a value's slots before its added fields", () => {
    const first = pointOf(TRUE_VALUE);
    const second = pointOf(NIL_VALUE);
    const value = pointOf(first);
    setAddedField(value, "a", second);
    setAddedField(value, "b", first);
    setAddedField(value, "c", second);
    assert.equal(tokenOf(value), 'struct 1 added 3 struct 1 bool 1 "a" struct 1 nil "b" ref 1 "c" ref 2');
  });

  test("renders its index in minimal hex", () => {
    const innermost = pointOf(NIL_VALUE);
    innermost.v?.set(0, innermost);
    let value = innermost;
    for (let i = 0; i < 16; i++) value = pointOf(value);
    assert.equal(tokenOf(value), `${"struct 1 ".repeat(17)}ref 10`);
  });

  test("numbers each argument and the result from 0", () => {
    const value = pointOf(NIL_VALUE);
    value.v?.set(0, value);
    const writer = new ObservableTraceWriter({ profileId: CONFORMANCE_PROFILE_ID, precision: "f32" });
    writer.hostActionCall(0, 0, List.from<Value>([value, value]), value);
    assert.ok(writer.render().endsWith(" args 2 struct 1 ref 0 struct 1 ref 0 result struct 1 ref 0\n"));
  });

  test("keeps the token of twelve structs that each hold every other one small", () => {
    const structs = Array.from({ length: 12 }, () => pointOf());
    for (const value of structs) {
      for (const other of structs) {
        if (other !== value) value.v?.push(other);
      }
    }
    const token = tokenOf(structs[0]);
    assert.equal(token.split("struct ").length - 1, 12, "each struct is printed once");
    assert.ok(token.length < 1000, `${token.length} characters`);
  });
});

describe("replaying a committed corpus binary", () => {
  test("renders the committed trace, twice over, for every case and precision", () => {
    for (const entry of readManifest().cases) {
      for (const precision of entry.precisions) {
        const bytes = new Uint8Array(readFileSync(programBinPath(entry.id, precision)));
        const first = runTrace(bytes, precision, entry.schedule);
        const second = runTrace(bytes, precision, entry.schedule);
        assert.equal(second, first, `${entry.id}.${precision}: two replays must render the same trace`);
        assert.equal(
          readFileSync(tracePath(entry.id, precision), "utf8"),
          first,
          `${entry.id}.${precision}.trace does not match a fresh replay`
        );
      }
    }
  });
});
