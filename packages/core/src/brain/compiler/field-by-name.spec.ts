/**
 * A rule finds a struct field by its name in the type of the value it reads
 * or stores into, whatever struct type the tile or variable holding the value
 * declares. An action is free to hand a rule a value of another struct type
 * than its declared one, whose fields of the same names have other ids.
 *
 * The fixture's sensor `spot` declares `Pos` and its sensor `holder` declares
 * `Holder`; each hands out whatever value the test staged. Struct types, each
 * field with its id:
 *
 * - `Pos` is `x:0, y:1`; `Flipped` is `y:0, x:1`; `Tagged` is `tag:0, x:1, y:2`.
 * - `Holder` is `pos:0, level:1`, `pos` a `Pos`; `TaggedHolder` is `tag:0, level:1,
 *   pos:2`; `FlatHolder` is `level:0, pos:1`, its `pos` a number.
 * - `Hooked` is `level:0, pos:1`, its fields read and stored by the type's hooks.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  coreModule,
  createHostActuator,
  createHostSensor,
  createWendooEnvironment,
  List,
  type ReadonlyList,
  type WendooModule,
} from "@wendoo/core";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { mkAccessorTileId, mkOperatorTileId } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  isNumberValue,
  isStructValue,
  mkCallDef,
  mkClosedStructValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  param,
  type StructValue,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  type TypeId,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";

const kPos = mkTypeId(NativeType.Struct, "ByNamePos");
const kFlipped = mkTypeId(NativeType.Struct, "ByNameFlipped");
const kTagged = mkTypeId(NativeType.Struct, "ByNameTagged");
const kHolder = mkTypeId(NativeType.Struct, "ByNameHolder");
const kTaggedHolder = mkTypeId(NativeType.Struct, "ByNameTaggedHolder");
const kFlatHolder = mkTypeId(NativeType.Struct, "ByNameFlatHolder");
const kHooked = mkTypeId(NativeType.Struct, "ByNameHooked");

function struct(typeId: TypeId, ...slots: (number | Value)[]): StructValue {
  return mkClosedStructValue(
    typeId,
    List.from(slots.map((slot) => (typeof slot === "number" ? mkNumberValue(slot) : slot)))
  );
}

/** Each struct value of the fixture whose `x` is 5 and `y` is 2. */
const kSpots: { name: string; make: () => StructValue }[] = [
  { name: "a value of the declared type", make: () => struct(kPos, 5, 2) },
  { name: "a value whose type has the same fields under other ids", make: () => struct(kFlipped, 2, 5) },
  { name: "a value with one more field, under the id `Pos` gives `x`", make: () => struct(kTagged, 77, 5, 2) },
];

/** The rows of `kSpots` as the `pos` of a `Holder` and of a `TaggedHolder`, whose `level` is 3. */
const kHolders = kSpots.flatMap(({ name, make }) => [
  { name: `${name}, in a holder of the declared type`, make: () => struct(kHolder, make(), 3) },
  { name: `${name}, in a holder of another type`, make: () => struct(kTaggedHolder, 77, 3, make()) },
]);

/** The words a test writes a rule side in: a tile of the fixture, or a number literal. */
type Word =
  | "spot"
  | "holder"
  | "$spot"
  | "$holder"
  | "$out"
  | ".x"
  | ".y"
  | ".pos"
  | ".level"
  | "="
  | "record"
  | number;

/** What one run of a brain left behind. */
interface Outcome {
  /** Every value the actuator `record` received, in order. */
  readonly recorded: number[];
  /** Every call of a hook of `Hooked`, as `get <id>` or `set <id>`, in order. */
  readonly hooks: string[];
  /** The message of every fault raised. */
  readonly faults: string[];
  /** The value of `$out` after the run; 99 before it. */
  readonly out: Value | undefined;
}

/**
 * Runs one think of a brain whose rules are the DO sides `sides`, each rule
 * the child of the one before it, with both sensors handing out `value`.
 */
function run(value: StructValue, sides: readonly (readonly Word[])[]): Outcome {
  const recorded: number[] = [];
  const hooks: string[] = [];
  const hooked = { level: mkNumberValue(3) as Value, x: 5, y: 2 };

  const record = createHostActuator({
    key: "byname.record",
    actionId: TARGET_ACTION_ID_BASE,
    fnId: TARGET_FUNC_ID_BASE,
    callDef: mkCallDef(bag(param(CoreParameterId.AnonymousNumber, { name: "value", anonymous: true }))),
    fn: {
      exec: (_ctx, args: ReadonlyList<Value>): Value => {
        const received = args.get(0);
        assert.ok(isNumberValue(received), "record receives a number");
        recorded.push(received.v);
        return VOID_VALUE;
      },
    },
  });
  const sensor = (key: string, offset: number, outputType: TypeId) =>
    createHostSensor({
      key,
      actionId: TARGET_ACTION_ID_BASE + offset,
      fnId: TARGET_FUNC_ID_BASE + offset,
      callDef: mkCallDef(bag()),
      outputType,
      writableResult: true,
      fn: { exec: (): Value => value },
    });
  const spot = sensor("byname.spot", 1, kPos);
  const holder = sensor("byname.holder", 2, kHolder);

  const module: WendooModule = {
    id: "field-by-name-spec-host",
    install(api): void {
      const define = (
        typeId: TypeId,
        name: string,
        atomId: number,
        fields: [string, TypeId][],
        hooksOfType: Partial<Parameters<typeof api.defineType>[0]> = {}
      ) =>
        api.defineType({
          coreType: NativeType.Struct,
          typeId,
          name,
          atomId,
          fields: List.from(fields.map(([field, type], fieldIndex) => ({ name: field, typeId: type, fieldIndex }))),
          accessors: true,
          ...hooksOfType,
        } as Parameters<typeof api.defineType>[0]);
      const num = CoreTypeIds.Number;
      define(kPos, "ByNamePos", 1024, [
        ["x", num],
        ["y", num],
      ]);
      define(kFlipped, "ByNameFlipped", 1025, [
        ["y", num],
        ["x", num],
      ]);
      define(kTagged, "ByNameTagged", 1026, [
        ["tag", num],
        ["x", num],
        ["y", num],
      ]);
      define(kHolder, "ByNameHolder", 1027, [
        ["pos", kPos],
        ["level", num],
      ]);
      define(kTaggedHolder, "ByNameTaggedHolder", 1028, [
        ["tag", num],
        ["level", num],
        ["pos", kPos],
      ]);
      define(kFlatHolder, "ByNameFlatHolder", 1029, [
        ["level", num],
        ["pos", num],
      ]);
      define(
        kHooked,
        "ByNameHooked",
        1030,
        [
          ["level", num],
          ["pos", kPos],
        ],
        {
          fieldGetter: (_source: StructValue, fieldId: number): Value | undefined => {
            hooks.push(`get ${fieldId}`);
            return fieldId === 0 ? hooked.level : struct(kPos, hooked.x, hooked.y);
          },
          fieldSetter: (_source: StructValue, fieldId: number, stored: Value): boolean => {
            hooks.push(`set ${fieldId}`);
            if (fieldId === 0) {
              hooked.level = stored;
              return true;
            }
            const x = isStructValue(stored) ? stored.v?.at(0) : undefined;
            if (x === undefined || !isNumberValue(x)) return false;
            hooked.x = x.v;
            return true;
          },
        }
      );
      api.registerHostActuator(record);
      api.registerHostSensor(spot);
      api.registerHostSensor(holder);
    },
  };

  const environment = createWendooEnvironment({ modules: [coreModule(), module] });
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Field By Name Brain");
  const registered = (tileId: string): IBrainTileDef => {
    const found = environment.brainServices.edit.tiles.get(tileId);
    assert.ok(found, `tile ${tileId} is registered`);
    return found;
  };
  const variable = (name: string, typeId: TypeId): IBrainTileDef => {
    const tile = new BrainTileVariableDef(`variable:byname.${name}`, name, typeId, `byname.${name}`);
    brainDef.catalog().registerTileDef(tile);
    return tile;
  };
  const words: Record<Exclude<Word, number>, IBrainTileDef> = {
    spot: spot.tile,
    holder: holder.tile,
    record: record.tile,
    $spot: variable("spot", kPos),
    $holder: variable("holder", kHolder),
    $out: variable("out", CoreTypeIds.Number),
    ".x": registered(mkAccessorTileId(kPos, "x")),
    ".y": registered(mkAccessorTileId(kPos, "y")),
    ".pos": registered(mkAccessorTileId(kHolder, "pos")),
    ".level": registered(mkAccessorTileId(kHolder, "level")),
    "=": registered(mkOperatorTileId(CoreOpId.Assign)),
  };

  let rule = (brainDef.pages().get(0) as BrainPageDef).children().get(0) as BrainRuleDef;
  sides.forEach((side, index) => {
    if (index > 0) rule = rule.appendNewRule()!;
    for (const word of side) {
      const tile =
        typeof word === "number"
          ? new BrainTileLiteralDef(CoreTypeIds.Number, word, {}, environment.brainServices)
          : words[word];
      __test__appendTile(rule.do(), tile);
    }
  });

  const errors = environment
    .linkBrain(brainDef)
    .diagnostics.toArray()
    .filter((d) => d.severity === "error")
    .map((d) => d.code);
  assert.deepEqual(errors, [], "the brain must build");
  const faults: string[] = [];
  const brain = environment.createBrain(brainDef, {
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err.message);
      },
    },
  });
  brain.startup();
  brain.setVariable("out", mkNumberValue(99));
  brain.think(16);
  return { recorded, hooks, faults, out: brain.getVariable("out") };
}

/** Asserts that `sides` run over `value` without a fault and record `expected`. */
function assertRecords(value: StructValue, sides: readonly (readonly Word[])[], expected: number[]): void {
  const { recorded, faults } = run(value, sides);
  assert.deepEqual({ recorded, faults }, { recorded: expected, faults: [] });
}

describe("a rule finds a field of a value by its name", () => {
  for (const { name, make } of kSpots) {
    test(`read from the sensor: ${name}`, () => {
      assertRecords(
        make(),
        [
          ["record", "spot", ".x"],
          ["record", "spot", ".y"],
        ],
        [5, 2]
      );
    });

    test(`read through a variable: ${name}`, () => {
      assertRecords(
        make(),
        [
          ["$spot", "=", "spot"],
          ["record", "$spot", ".x"],
          ["record", "$spot", ".y"],
        ],
        [5, 2]
      );
    });

    test(`stored into through the sensor: ${name}`, () => {
      const value = make();
      const expected = make();
      const { recorded, faults } = run(value, [
        ["spot", ".x", "=", 9],
        ["record", "spot", ".x"],
        ["record", "spot", ".y"],
      ]);
      const slotOfX = expected.v!.toArray().findIndex((slot) => isNumberValue(slot) && slot.v === 5);
      expected.v!.set(slotOfX, mkNumberValue(9));
      assert.deepEqual({ recorded, faults }, { recorded: [9, 2], faults: [] });
      assert.deepEqual(value.v!.toArray(), expected.v!.toArray(), "the store reaches the field `x` alone");
    });

    test(`stored into through a variable: ${name}`, () => {
      assertRecords(
        make(),
        [
          ["$spot", "=", "spot"],
          ["$spot", ".x", "=", 9],
          ["record", "$spot", ".x"],
          ["record", "$spot", ".y"],
        ],
        [9, 2]
      );
    });
  }
});

describe("a rule finds each link of a chain by its name", () => {
  for (const { name, make } of kHolders) {
    test(`read: ${name}`, () => {
      assertRecords(
        make(),
        [
          ["record", "holder", ".pos", ".x"],
          ["record", "holder", ".pos", ".y"],
          ["record", "holder", ".level"],
        ],
        [5, 2, 3]
      );
    });

    test(`written back: ${name}`, () => {
      assertRecords(
        make(),
        [
          ["$holder", "=", "holder"],
          ["$holder", ".pos", ".x", "=", 9],
          ["record", "$holder", ".pos", ".x"],
          ["record", "$holder", ".pos", ".y"],
          ["record", "$holder", ".level"],
        ],
        [9, 2, 3]
      );
    });
  }

  test("a link that holds no struct where the declared type has one reads as nothing, with no fault", () => {
    const { out, faults } = run(struct(kFlatHolder, 3, 5), [["$out", "=", "holder", ".pos", ".x"]]);
    assert.deepEqual({ out, faults }, { out: NIL_VALUE, faults: [] });
  });
});

describe("a value of a hooked type has its hooks called with the ids of its own type", () => {
  test("a read calls the getter", () => {
    const { recorded, hooks, faults } = run(struct(kHooked), [["record", "holder", ".level"]]);
    assert.deepEqual({ recorded, hooks, faults }, { recorded: [3], hooks: ["get 0"], faults: [] });
  });

  test("a store calls the setter", () => {
    const { recorded, hooks, faults } = run(struct(kHooked), [
      ["holder", ".level", "=", 9],
      ["record", "holder", ".level"],
    ]);
    assert.deepEqual({ recorded, hooks, faults }, { recorded: [9], hooks: ["set 0", "get 0"], faults: [] });
  });

  test("a write-back calls the getter for the link, then the setter", () => {
    const { recorded, hooks, faults } = run(struct(kHooked), [
      ["holder", ".pos", ".x", "=", 9],
      ["record", "holder", ".pos", ".x"],
    ]);
    assert.deepEqual({ recorded, hooks, faults }, { recorded: [9], hooks: ["get 1", "set 1", "get 1"], faults: [] });
  });
});
