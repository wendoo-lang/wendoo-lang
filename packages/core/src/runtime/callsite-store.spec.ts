/**
 * Unit tests for {@link createCallsiteStore}: the brain-instance-scoped
 * storage primitive that backs the unified `services.callsite` adapter.
 * These tests cover the storage surface in isolation, independent of the
 * runtime-services projection.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { Error as PlatformError } from "@wendoo/core";
import { createCallsiteStore, mkNumberValue, mkStringValue, NIL_VALUE } from "@wendoo/core/runtime";

describe("createCallsiteStore -- allocate / reset", () => {
  test("ensure returns true on first call, false thereafter", () => {
    const store = createCallsiteStore();
    assert.equal(store.ensure(1), true);
    assert.equal(store.ensure(1), false);
    assert.equal(store.ensure(1), false);
  });

  test("reset deallocates so the next ensure returns true again", () => {
    const store = createCallsiteStore();
    store.ensure(2);
    store.setSlot(2, 0, mkNumberValue(7));
    store.reset(2);
    assert.equal(store.ensure(2), true);
    assert.deepEqual(store.getSlot(2, 0), NIL_VALUE);
  });

  test("clearAll drops every record and re-arms first-touch detection", () => {
    const store = createCallsiteStore();
    store.ensure(3);
    store.ensure(4);
    store.setSlot(3, 0, mkNumberValue(1));
    store.setHostState(4, "payload");
    store.clearAll();
    assert.equal(store.ensure(3), true);
    assert.equal(store.ensure(4), true);
    assert.deepEqual(store.getSlot(3, 0), NIL_VALUE);
    assert.equal(store.getHostState(4), undefined);
  });
});

describe("createCallsiteStore -- state slots", () => {
  test("setSlot / getSlot round-trip", () => {
    const store = createCallsiteStore();
    store.setSlot(10, 1, mkNumberValue(42));
    assert.deepEqual(store.getSlot(10, 1), mkNumberValue(42));
    store.setSlot(10, 2, mkStringValue("x"));
    assert.deepEqual(store.getSlot(10, 1), mkNumberValue(42));
    assert.deepEqual(store.getSlot(10, 2), mkStringValue("x"));
  });

  test("setSlot auto-allocates the callsite", () => {
    const store = createCallsiteStore();
    store.setSlot(20, 0, mkNumberValue(1));
    assert.equal(store.ensure(20), false);
  });

  test("setSlot grows the slot list on demand", () => {
    const store = createCallsiteStore();
    store.setSlot(30, 4, mkNumberValue(9));
    assert.deepEqual(store.getSlot(30, 0), NIL_VALUE);
    assert.deepEqual(store.getSlot(30, 3), NIL_VALUE);
    assert.deepEqual(store.getSlot(30, 4), mkNumberValue(9));
    assert.deepEqual(store.getSlot(30, 99), NIL_VALUE);
  });

  test("getSlot reads a never-written slot of an allocated callsite as nil", () => {
    const store = createCallsiteStore();
    store.ensure(70);
    assert.deepEqual(store.getSlot(70, 0), NIL_VALUE);
    assert.deepEqual(store.getSlot(70, 5), NIL_VALUE);
  });

  test("getSlot on an unallocated callsite does not allocate", () => {
    const store = createCallsiteStore();
    assert.deepEqual(store.getSlot(40, 0), NIL_VALUE);
    assert.equal(store.ensure(40), true);
  });

  test("distinct callSiteIds do not alias state slots", () => {
    const store = createCallsiteStore();
    store.setSlot(5, 0, mkNumberValue(100));
    store.setSlot(6, 0, mkNumberValue(200));
    assert.deepEqual(store.getSlot(5, 0), mkNumberValue(100));
    assert.deepEqual(store.getSlot(6, 0), mkNumberValue(200));
  });
});

describe("createCallsiteStore -- host state", () => {
  test("setHostState / getHostState round-trip preserves the stored reference", () => {
    const store = createCallsiteStore();
    const payload = { foo: 1 };
    store.setHostState(50, payload);
    assert.equal(store.getHostState(50), payload);
  });

  test("clearHostState drops host state but leaves slots intact", () => {
    const store = createCallsiteStore();
    store.setSlot(60, 0, mkNumberValue(7));
    store.setHostState(60, "payload");
    store.clearHostState(60);
    assert.equal(store.getHostState(60), undefined);
    assert.deepEqual(store.getSlot(60, 0), mkNumberValue(7));
  });

  test("distinct callSiteIds do not alias host state", () => {
    const store = createCallsiteStore();
    store.setHostState(70, "a");
    store.setHostState(71, "b");
    assert.equal(store.getHostState(70), "a");
    assert.equal(store.getHostState(71), "b");
  });

  // Call site 0 is the first id the compiler assigns, so it is a call site
  // like any other; only an undefined id is refused.
  test("call site 0 round-trips host state", () => {
    const store = createCallsiteStore();
    store.setHostState(0, "zero");
    assert.equal(store.getHostState(0), "zero");
    store.clearHostState(0);
    assert.equal(store.getHostState(0), undefined);
  });
});

// The VM contract makes host state with no call site bound an error, so each
// host-state method raises on an undefined id before it reads or changes a
// record.
describe("createCallsiteStore -- host state with no call site", () => {
  test("getHostState(undefined) raises", () => {
    const store = createCallsiteStore();
    assert.throws(() => store.getHostState(undefined), PlatformError);
  });

  test("setHostState(undefined, state) raises", () => {
    const store = createCallsiteStore();
    assert.throws(() => store.setHostState(undefined, "late"), PlatformError);
  });

  test("clearHostState(undefined) raises", () => {
    const store = createCallsiteStore();
    assert.throws(() => store.clearHostState(undefined), PlatformError);
  });

  // `ensure` reports whether it allocated a record for the id, so `true` for
  // `undefined` shows that the refused write allocated none: the check runs
  // before the store looks up or allocates the record.
  test("a refused write allocates no record", () => {
    const store = createCallsiteStore();
    assert.throws(() => store.setHostState(undefined, "late"), PlatformError);
    assert.equal(store.ensure(undefined as never), true);
  });

  test("a refused write and a refused clear leave a bound call site's host state as it was", () => {
    const store = createCallsiteStore();
    const payload = { count: 3 };
    store.setHostState(80, payload);
    assert.throws(() => store.setHostState(undefined, { count: 99 }));
    assert.throws(() => store.clearHostState(undefined), PlatformError);
    assert.equal(store.getHostState(80), payload);
    assert.deepEqual(payload, { count: 3 });
  });
});
