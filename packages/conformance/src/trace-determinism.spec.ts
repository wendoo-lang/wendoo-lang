/**
 * Determinism of the trace renderer: one event sequence renders one text, and
 * one committed corpus binary replayed twice renders one trace. The text of the
 * struct value token, with and without added fields, is pinned here too.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  List,
  mkClosedStructValue,
  mkNativeStructValue,
  mkNumberValue,
  mkStringValue,
  NIL_VALUE,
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

describe("the struct token", () => {
  /** The token of `value` in the result position of an action line. */
  function tokenOf(value: Value): string {
    const writer = new ObservableTraceWriter({ profileId: CONFORMANCE_PROFILE_ID, precision: "f32" });
    writer.hostActionCall(0, 0, List.empty<Value>(), value);
    return writer.render().trimEnd().split(" result ")[1];
  }

  const pointOf = (...slots: Value[]) => mkClosedStructValue(CONFORMANCE_POINT_TYPE_ID, List.from<Value>(slots));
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

  test("is opaque for a native-backed value, followed by its added fields when it has some", () => {
    const value = mkNativeStructValue(CONFORMANCE_POINT_TYPE_ID, {});
    assert.equal(tokenOf(value), "opaque");
    setAddedField(value, "tag", TRUE_VALUE);
    setAddedField(value, "a", NIL_VALUE);
    assert.equal(tokenOf(value), 'opaque added 2 "tag" bool 1 "a" nil');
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
