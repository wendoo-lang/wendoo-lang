/**
 * A nested store into a value of a host struct type by the field hooks the type has:
 * a getter alone, a setter alone, or both. The host types are the file's own. Each
 * declares one field, and the store goes into a struct with the numbers `x` and
 * `y`, which starts as {x: 1, y: 2}.
 *
 * - `HostSource` has a `fieldGetter`, which hands out a copy, and no `fieldSetter`.
 *   Nothing can be put into it, so its link `spot` is neither stored back nor read
 *   again.
 * - `HostSink` has a `fieldSetter` and no `fieldGetter`. A read gives the struct the
 *   value holds, so its link `spot` is stored back and not read again.
 * - `HostDeep` has both. Its field `a` hands out a copy of a struct that holds a
 *   struct that holds the numbers, so the three links of `h.a.b.c` are read again.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import {
  CoreTypeIds,
  type ITypeRegistry,
  isStructValue,
  mkClosedStructValue,
  mkNativeStructValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  type NumberValue,
  Op,
  type StructValue,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";
import { compileEntry, mkUserSourceHost, runProgram, type UserSourceHost } from "../testsupport/run-user-source.js";

type HostType = "HostSource" | "HostSink" | "HostDeep";

const structId = (name: string) => mkTypeId(NativeType.Struct, name);
const struct = (name: string, ...fields: Value[]): Value => mkClosedStructValue(structId(name), List.from(fields));
const mkSpot = (x = 1, y = 2): Value => struct("HostSpotXY", mkNumberValue(x), mkNumberValue(y));

function structIn(value: Value): StructValue {
  assert.ok(isStructValue(value));
  return value;
}

/** A host type: the path from a value of it to the numbers, the type of its field, its hooks, and the value a run starts with. */
interface HostCase {
  path: string;
  fieldType: string;
  hooks: Pick<Parameters<ITypeRegistry["addStructType"]>[1], "fieldGetter" | "fieldSetter">;
  start: () => Value;
}

const CASES: Record<HostType, HostCase> = {
  HostSource: {
    path: "spot",
    fieldType: "HostSpotXY",
    hooks: { fieldGetter: () => mkSpot() },
    start: () => mkNativeStructValue(structId("HostSource"), {}),
  },
  HostSink: {
    path: "spot",
    fieldType: "HostSpotXY",
    hooks: {
      fieldSetter: (source, fieldId, value) => {
        source.v!.set(fieldId, value);
        return true;
      },
    },
    start: () => struct("HostSink", mkSpot()),
  },
  HostDeep: {
    path: "a.b.c",
    fieldType: "HostOuter",
    hooks: {
      fieldGetter: (source) => {
        const [x, y] = source.native as [number, number];
        return struct("HostOuter", struct("HostInner", mkSpot(x, y)));
      },
      fieldSetter: (source, _fieldId, value) => {
        const inner = structIn(structIn(value).v!.get(0));
        const spot = structIn(inner.v!.get(0));
        const numbers = spot.v!.toArray().map((each) => (each as NumberValue).v);
        (source.native as number[]).splice(0, 2, ...numbers);
        return true;
      },
    },
    start: () => mkNativeStructValue(structId("HostDeep"), [1, 2]),
  },
};

/** A host that registers, of the three types, `type` alone, so the tests of a store are those for it. */
function mkHost(type: HostType): UserSourceHost {
  return mkUserSourceHost(({ runtime: { types } }) => {
    let atomId = 1500;
    const add = (name: string, fields: Record<string, TypeId>, hooks: HostCase["hooks"] = {}): void => {
      types.addStructType(name, {
        atomId: atomId++,
        fields: List.from(
          Object.entries(fields).map(([field, typeId], fieldIndex) => ({ name: field, typeId, fieldIndex }))
        ),
        ...hooks,
      });
    };
    add("HostSpotXY", { x: CoreTypeIds.Number, y: CoreTypeIds.Number });
    add("HostInner", { c: structId("HostSpotXY") });
    add("HostOuter", { b: structId("HostInner") });
    const { path, fieldType, hooks } = CASES[type];
    add(type, { [path.split(".")[0]]: structId(fieldType) }, hooks);
  });
}

/** What a run of a store shows. */
interface Seen {
  /** The two numbers at the path of the type as one, 12 as it starts. */
  spot: number;
  /** The `INSTANCE_OF` instructions of the function that holds the store. */
  tests: number;
  /** The names of the generated functions for a link under a key that is not certain. */
  generated: string[];
}

/** Runs `store`, a store on `h`, a value of the type `type` held under an interface of user code. */
function run(type: HostType, store: string): Seen {
  const host = mkHost(type);
  const { path, start } = CASES[type];
  const entry = compileEntry(
    {
      "entry.ts": `import { Sensor, param, type Context, type HostSpotXY, type HostOuter, type ${type} } from "wendoo";
interface HasSpot { spot: HostSpotXY }
interface HasDeep { a: HostOuter }
function give(): number { return 5; }
function store(h: ${type === "HostDeep" ? "HasDeep" : "HasSpot"}): void { ${store} }
export default Sensor({
  name: "host hooks",
  args: [param("h", { type: "${type}" })],
  onExecute(ctx: Context, args: { h: ${type} | undefined }): number {
    store(args.h!);
    return args.h!.${path}.x * 10 + args.h!.${path}.y;
  },
});
`,
    },
    host
  );
  assert.ok(entry.kind === "program", `expected a program: ${JSON.stringify(entry)}`);
  assert.deepEqual(entry.diagnostics, []);
  const outcome = runProgram(entry.program, { host, args: [start()] });
  assert.ok(outcome.kind === "value" && outcome.value?.t === NativeType.Number, JSON.stringify(outcome));
  const functions = entry.program.functions.toArray();
  const holds = functions.find(({ name }) => name === "store");
  assert.ok(holds, "the program has the function store");
  return {
    spot: outcome.value.v,
    tests: holds.code.toArray().filter(({ op }) => op === Op.INSTANCE_OF).length,
    generated: functions
      .map(({ name }) => name ?? "")
      .filter((name) => ["<store-back>", "<hands-out-copy>"].includes(name)),
  };
}

describe("a nested store into a host type with a field getter and no field setter", () => {
  /** TypeScript gives 52, 52, 88 and 52. */
  for (const store of [
    "h.spot.x = 5;",
    "h.spot.x = give();",
    "h.spot.x = h.spot.y = 8;",
    'const k: string = "spot"; h[k as "spot"].x = give();',
  ]) {
    test(`${store} changes the copy alone, and nothing tests for the type`, () => {
      assert.deepEqual(run("HostSource", store), { spot: 12, tests: 0, generated: [] });
    });
  }
});

describe("a nested store into a host type with a field setter and no field getter", () => {
  test("a store the right side makes through the link is kept, and each of the two stores has the one test of its store back", () => {
    assert.deepEqual(run("HostSink", "h.spot.x = h.spot.y = 8;"), { spot: 88, tests: 2, generated: [] });
  });

  /** TypeScript gives 78, the struct the right side put in the field. */
  test("limit: a struct the right side puts in the field is lost to the struct read before it ran", () => {
    assert.deepEqual(run("HostSink", "h.spot.x = (h.spot = { x: 7, y: 8 }).y;"), { spot: 82, tests: 1, generated: [] });
  });
});

describe("a nested store into a host type with both field hooks", () => {
  /** The outer store has a test for the second read and one for its store back, and the inner store one for its store back. */
  test("three links beneath the host object are read again: both stores are kept", () => {
    assert.deepEqual(run("HostDeep", "h.a.b.c.x = (h.a.b.c.y = 8);"), { spot: 88, tests: 3, generated: [] });
  });
});
