import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type {
  BrainActionCallArgSpec,
  BrainActionCallChoiceSpec,
  BrainActionCallDef,
  BrainActionDeclaredArgSlot,
} from "@wendoo/core/runtime";
import {
  bag,
  CoreParameterId,
  choice,
  conditional,
  getPresenceSlotId,
  getSlotId,
  isDeclaredArgSlot,
  mkCallDef,
  mkModifierTileId,
  mkNumberValue,
  mkParameterTileId,
  mkStringValue,
  mod,
  optional,
  param,
  repeated,
  seq,
} from "@wendoo/core/runtime";

/** Build a call def holding one declared slot, as a thunk that runs the check when called. */
function declare(opts: Parameters<typeof param>[1]) {
  return () => mkCallDef(bag(param(CoreParameterId.AnonymousNumber, opts)));
}

/** The declared slot at `slotId` of `callDef`; fails the test when it is a presence slot. */
function declaredSlot(callDef: BrainActionCallDef, slotId: number): BrainActionDeclaredArgSlot {
  const slot = callDef.argSlots.get(slotId);
  assert.ok(isDeclaredArgSlot(slot));
  return slot;
}

describe("what an argument declaration may say", () => {
  test("takes a name, a unit, a default and a range together", () => {
    const callDef = declare({
      name: "seconds",
      anonymous: true,
      unit: "s",
      default: mkNumberValue(1),
      range: { min: 0, max: 60, onExceed: "clamp" },
    })();

    const argSpec = declaredSlot(callDef, 0).argSpec;
    assert.equal(argSpec.name, "seconds");
    assert.equal(argSpec.unit, "s");
    assert.deepEqual(argSpec.default, mkNumberValue(1));
    assert.deepEqual(argSpec.range, { min: 0, max: 60, onExceed: "clamp" });
  });

  test("takes derived in place of a default", () => {
    const callDef = declare({ name: "target", anonymous: true, derived: true })();

    assert.equal(declaredSlot(callDef, 0).argSpec.derived, true);
  });

  test("leaves an undeclared slot carrying none of the fields", () => {
    const callDef = declare({ anonymous: true })();

    const argSpec = declaredSlot(callDef, 0).argSpec;
    assert.equal(argSpec.default, undefined);
    assert.equal(argSpec.derived, undefined);
    assert.equal(argSpec.range, undefined);
    assert.equal(argSpec.unit, undefined);
  });
});

describe("the declarations a call def refuses", () => {
  test("refuses a slot declaring both a default and derived", () => {
    assert.throws(declare({ default: mkNumberValue(1), derived: true }), /both a default and derived/);
  });

  test("refuses a slot that is required and declares what an empty slot means", () => {
    assert.throws(
      declare({ required: true, default: mkNumberValue(1) }),
      /required and declares what an empty slot means/
    );
    assert.throws(declare({ required: true, derived: true }), /required and declares what an empty slot means/);
  });

  test("takes a required slot declaring neither", () => {
    assert.doesNotThrow(declare({ required: true, unit: "s" }));
    assert.doesNotThrow(declare({ range: { min: 0, max: 255, onExceed: "wrap" } }));
  });

  test("refuses a range carrying neither bound", () => {
    assert.throws(declare({ range: { onExceed: "clamp" } }), /range carrying neither bound/);
  });

  test("refuses a range whose min is above its max", () => {
    assert.throws(declare({ range: { min: 5, max: 1, onExceed: "clamp" } }), /min 5 is above its max 1/);
  });

  test("takes a range bounded on one side only", () => {
    assert.doesNotThrow(declare({ range: { min: 0, onExceed: "drop" } }));
    assert.doesNotThrow(declare({ range: { max: 9, onExceed: "clamp" } }));
  });

  test("refuses a range on a slot whose default is not a number", () => {
    assert.throws(
      declare({ default: mkStringValue("hello"), range: { min: 0, max: 1, onExceed: "clamp" } }),
      /range on a non-numeric slot/
    );
  });
});

describe("the names a call spec carries", () => {
  test("takes an arg name beside a differing choice name", () => {
    assert.doesNotThrow(() =>
      mkCallDef(
        bag(
          choice(param(CoreParameterId.AnonymousNumber, { name: "targeted" })),
          param(CoreParameterId.AnonymousString, { name: "target" })
        )
      )
    );
  });

  test("refuses two specs carrying the same name", () => {
    assert.throws(
      () =>
        mkCallDef(
          bag(
            param(CoreParameterId.AnonymousNumber, { name: "amount" }),
            param(CoreParameterId.AnonymousString, { name: "amount" })
          )
        ),
      /names amount twice/
    );
  });

  test("refuses an arg repeating the name of the choice around it", () => {
    const named: BrainActionCallChoiceSpec = {
      type: "choice",
      name: "pick",
      options: [param(CoreParameterId.AnonymousNumber, { name: "pick" })],
    };

    assert.throws(() => mkCallDef(bag(named)), /names pick twice/);
  });
});

describe("the slots a call def lays out", () => {
  test("lays out a call def with no optionalValue parameter as its declared slots alone", () => {
    const fast = mod("test.fast");
    const speed = param("test.speed", { name: "speed" });
    const period = param("test.period");
    const amount = param(CoreParameterId.AnonymousNumber, { anonymous: true });
    const left = param("test.left");
    const right = param("test.right");
    const near = param("test.near");
    const far = param("test.far");
    const callDef = mkCallDef(
      bag(fast, seq(speed, optional(period)), repeated(amount), choice(left, right), conditional("speed", near, far))
    );
    const group = declaredSlot(callDef, 4).choiceGroup;
    assert.notEqual(group, undefined);

    assert.deepEqual(callDef.argSlots.toArray(), [
      { kind: "declared", slotId: 0, argSpec: fast, choiceGroup: undefined, repeated: undefined },
      { kind: "declared", slotId: 1, argSpec: speed, choiceGroup: undefined, repeated: undefined },
      { kind: "declared", slotId: 2, argSpec: period, choiceGroup: undefined, repeated: undefined },
      { kind: "declared", slotId: 3, argSpec: amount, choiceGroup: undefined, repeated: true },
      { kind: "declared", slotId: 4, argSpec: left, choiceGroup: group, repeated: undefined },
      { kind: "declared", slotId: 5, argSpec: right, choiceGroup: group, repeated: undefined },
      { kind: "declared", slotId: 6, argSpec: near, choiceGroup: undefined, repeated: undefined },
      { kind: "declared", slotId: 7, argSpec: far, choiceGroup: undefined, repeated: undefined },
    ]);
  });

  test("appends a presence slot per optionalValue parameter after every declared slot, in value-slot order", () => {
    const mode = param("test.mode", { name: "mode" });
    const speed = param("test.speed", { optionalValue: true });
    const fast = mod("test.fast");
    const period = param("test.period", { optionalValue: true });
    const amount = param("test.amount");
    const left = param("test.left", { optionalValue: true });
    const right = param("test.right");
    const delay = param("test.delay", { optionalValue: true });
    const near = param("test.near", { optionalValue: true });
    const far = param("test.far", { optionalValue: true });
    const callDef = mkCallDef(
      bag(mode, speed, fast, seq(period, amount), choice(left, right), optional(delay), conditional("mode", near, far))
    );

    const declared = callDef.argSlots
      .toArray()
      .slice(0, 10)
      .map((slot) => (isDeclaredArgSlot(slot) ? slot.argSpec : undefined));
    assert.deepEqual(declared, [mode, speed, fast, period, amount, left, right, delay, near, far]);
    assert.deepEqual(callDef.argSlots.toArray().slice(10), [
      { kind: "presence", slotId: 10, presenceOf: 1 },
      { kind: "presence", slotId: 11, presenceOf: 3 },
      { kind: "presence", slotId: 12, presenceOf: 5 },
      { kind: "presence", slotId: 13, presenceOf: 7 },
      { kind: "presence", slotId: 14, presenceOf: 8 },
      { kind: "presence", slotId: 15, presenceOf: 9 },
    ]);
  });

  test("gives a presence slot no choice group, also for a parameter inside a choice", () => {
    const callDef = mkCallDef(bag(choice(param("test.left", { optionalValue: true }), param("test.right"))));

    assert.notEqual(declaredSlot(callDef, 0).choiceGroup, undefined);
    assert.deepEqual(callDef.argSlots.get(2), { kind: "presence", slotId: 2, presenceOf: 0 });
  });
});

describe("the two slot lookups", () => {
  const speed = param("test.speed", { optionalValue: true });
  const amount = param("test.amount");
  const period = param("test.period", { optionalValue: true });
  const callDef = mkCallDef(bag(speed, amount, period));

  test("finds a parameter's value slot by its tile, never its presence slot", () => {
    assert.equal(getSlotId(callDef, speed), 0);
    assert.equal(getSlotId(callDef, mkParameterTileId("test.speed")), 0);
    assert.equal(getSlotId(callDef, period), 2);
    assert.equal(getSlotId(callDef, mkParameterTileId("test.period")), 2);
    assert.throws(() => getSlotId(callDef, mkParameterTileId("test.absent")), /No arg slot found/);
  });

  test("finds the presence slot of a parameter declaring optionalValue", () => {
    assert.equal(getPresenceSlotId(callDef, speed), 3);
    assert.equal(getPresenceSlotId(callDef, mkParameterTileId("test.speed")), 3);
    assert.equal(getPresenceSlotId(callDef, period), 4);
    assert.equal(getPresenceSlotId(callDef, mkParameterTileId("test.period")), 4);
  });

  test("fails the presence lookup for a parameter not declaring optionalValue", () => {
    assert.throws(
      () => getPresenceSlotId(callDef, amount),
      /No presence slot found for tileId: tile\.parameter->test\.amount/
    );
    assert.throws(() => getPresenceSlotId(callDef, mkParameterTileId("test.absent")), /No arg slot found/);
  });
});

describe("where optionalValue may be declared", () => {
  test("refuses optionalValue on an anonymous slot", () => {
    assert.throws(
      declare({ anonymous: true, optionalValue: true }),
      /tile\.parameter->anon\.number declares optionalValue on an anonymous slot/
    );
  });

  test("refuses optionalValue on a modifier", () => {
    const fast: BrainActionCallArgSpec = { type: "arg", tileId: mkModifierTileId("test.fast"), optionalValue: true };

    assert.throws(() => mkCallDef(bag(fast)), /tile\.modifier->test\.fast declares optionalValue on a modifier/);
  });

  test("refuses optionalValue on a parameter inside a repeat", () => {
    const speed = param("test.speed", { optionalValue: true });

    assert.throws(
      () => mkCallDef(bag(repeated(speed))),
      /tile\.parameter->test\.speed declares optionalValue inside a repeat/
    );
    assert.throws(() => mkCallDef(repeated(bag(optional(speed)))), /declares optionalValue inside a repeat/);
  });

  test("takes optionalValue on a required parameter and beside a default or derived", () => {
    assert.doesNotThrow(declare({ required: true, optionalValue: true }));
    assert.doesNotThrow(declare({ default: mkNumberValue(1), optionalValue: true }));
    assert.doesNotThrow(declare({ derived: true, optionalValue: true }));
  });
});
