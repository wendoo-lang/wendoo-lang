import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { mkTypeId, NativeType } from "@wendoo/core/runtime";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";

let services: BrainServices;

let nextTypeAtomId = 1024;
function mkTestAtomId(): number {
  return nextTypeAtomId++;
}

describe("buildAmbientDeclarations", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("generates plain interface for user-creatable struct", () => {
    const types = services.runtime.types;
    const vecId = mkTypeId(NativeType.Struct, "Vector2");
    if (!types.get(vecId)) {
      types.addStructType("Vector2", {
        atomId: mkTestAtomId(),
        fields: List.from([
          { name: "x", typeId: mkTypeId(NativeType.Number, "number"), fieldIndex: 0 },
          { name: "y", typeId: mkTypeId(NativeType.Number, "number"), fieldIndex: 1 },
        ]),
      });
    }

    const ambient = buildAmbientDeclarations(services.runtime.types);
    assert.ok(ambient.includes("export interface Vector2 {"), "should contain Vector2 interface");
    assert.ok(ambient.includes("x: number;"), "should contain x field");
    assert.ok(ambient.includes("y: number;"), "should contain y field");
    const vec2Start = ambient.indexOf("export interface Vector2 {");
    const vec2End = ambient.indexOf("}", vec2Start);
    const vec2Block = ambient.slice(vec2Start, vec2End + 1);
    assert.ok(!vec2Block.includes("readonly __brand"), "user-creatable struct should not have brand");
    assert.ok(ambient.includes("Vector2: Vector2;"), "should have WendooTypeMap entry");
  });

  test("generates branded interface for native-backed struct", () => {
    const types = services.runtime.types;
    const actorRefId = mkTypeId(NativeType.Struct, "ActorRef");
    if (!types.get(actorRefId)) {
      types.addStructType("ActorRef", {
        atomId: mkTestAtomId(),
        fields: List.from([
          { name: "id", typeId: mkTypeId(NativeType.Number, "number"), fieldIndex: 0 },
          { name: "energy pct", typeId: mkTypeId(NativeType.Number, "number"), fieldIndex: 1 },
        ]),
        fieldGetter: () => undefined,
      });
    }

    const ambient = buildAmbientDeclarations(services.runtime.types);
    assert.ok(ambient.includes("export interface ActorRef {"), "should contain ActorRef interface");
    assert.ok(ambient.includes("readonly __brand: unique symbol;"), "native-backed should have brand");
    assert.ok(ambient.includes("readonly id: number;"), "fields should be readonly");
    assert.ok(ambient.includes('readonly "energy pct": number;'), "spaced field name should be quoted");
    assert.ok(ambient.includes("ActorRef: ActorRef;"), "should have WendooTypeMap entry");
  });

  test("branded struct prevents object literal assignment (TS type error)", () => {
    const ambient = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, type ActorRef } from "wendoo";

export default Sensor({
  name: "test-brand",
  onExecute(ctx: Context): boolean {
    const a: ActorRef = { id: 1, "energy pct": 0.5 };
    return true;
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambient }],
      services,
    });
    assert.ok(result.diagnostics.length > 0, "should have diagnostics due to brand mismatch");
  });

  test("native-backed struct param compiles to LOAD_LOCAL/STORE_LOCAL", () => {
    const ambient = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, param, type ActorRef, type Context } from "wendoo";

export default Sensor({
  name: "test-param-assign",
  args: [
    param("target", { type: "ActorRef" }),
  ],
  onExecute(ctx: Context, args: { target: ActorRef | undefined }): number {
    let t: ActorRef = args.target!;
    return 1;
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambient }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program, "expected program to be produced");
  });

  test("struct fields referencing other struct types resolve correctly", () => {
    const types = services.runtime.types;
    const posId = mkTypeId(NativeType.Struct, "Position");
    if (!types.get(posId)) {
      types.addStructType("Position", {
        atomId: mkTestAtomId(),
        fields: List.from([
          { name: "x", typeId: mkTypeId(NativeType.Number, "number"), fieldIndex: 0 },
          { name: "y", typeId: mkTypeId(NativeType.Number, "number"), fieldIndex: 1 },
        ]),
      });
    }
    const entityId = mkTypeId(NativeType.Struct, "Entity");
    if (!types.get(entityId)) {
      types.addStructType("Entity", {
        atomId: mkTestAtomId(),
        fields: List.from([
          { name: "name", typeId: mkTypeId(NativeType.String, "string"), fieldIndex: 0 },
          { name: "pos", typeId: posId, fieldIndex: 1 },
        ]),
      });
    }

    const ambient = buildAmbientDeclarations(services.runtime.types);
    assert.ok(ambient.includes("export interface Entity {"), "should contain Entity interface");
    assert.ok(ambient.includes("pos: Position;"), "struct field should reference Position type");
  });

  test("strongly-typed number adds WendooTypeMap entry", () => {
    const types = services.runtime.types;
    const healthId = mkTypeId(NativeType.Number, "health");
    if (!types.get(healthId)) {
      types.addNumberType("health", mkTestAtomId());
    }

    const ambient = buildAmbientDeclarations(services.runtime.types);
    assert.ok(ambient.includes("health: number;"), "should map health to number");
  });

  test("enum type generates an enum of its keys and values", () => {
    const types = services.runtime.types;
    const dirId = mkTypeId(NativeType.Enum, "Direction");
    if (!types.get(dirId)) {
      types.addEnumType("Direction", {
        atomId: mkTestAtomId(),
        symbols: List.from([
          { key: "north", label: "North", value: "north" },
          { key: "south", label: "South", value: "south" },
          { key: "east", label: "East", value: "east" },
        ]),
        defaultKey: "north",
      });
    }

    const ambient = buildAmbientDeclarations(services.runtime.types);
    assert.ok(
      ambient.includes('export enum Direction { north = "north", south = "south", east = "east" }'),
      "should generate an enum with a member for each key"
    );
    assert.ok(ambient.includes("Direction: Direction;"), "should have WendooTypeMap entry");
  });

  test("the members of an enum type are declared by key, each with its value", () => {
    const cases: [name: string, members: [key: string, value: string | number][], declared: string][] = [
      [
        "NumberValued",
        [
          ["idle", 0],
          ["fast", 2.5],
        ],
        "{ idle = 0, fast = 2.5 }",
      ],
      [
        "QuotedKeys",
        [
          ["two words", "w"],
          ["", "e"],
          ['q"', "q"],
        ],
        '{ "two words" = "w", "" = "e", "q\\"" = "q" }',
      ],
      // TypeScript takes no name for an enum member that is written as a finite number is.
      [
        "NumericKeys",
        [
          ["1", "one"],
          ["-1", "minus"],
          ["1.5", "half"],
          ["01", "padded"],
          ["NaN", "none"],
          ["Infinity", "high"],
          ["-Infinity", "low"],
        ],
        '{ "01" = "padded", NaN = "none", Infinity = "high", "-Infinity" = "low" }',
      ],
      [
        "ValuesNotFinite",
        [
          ["none", Number.NaN],
          ["high", Number.POSITIVE_INFINITY],
          ["low", Number.NEGATIVE_INFINITY],
        ],
        "{ none = 0 / 0, high = 1 / 0, low = -1 / 0 }",
      ],
      // Inside the enum the name NaN is its member, so a value is never written as a name.
      [
        "ValuesBesideTheirNames",
        [
          ["none", Number.NaN],
          ["NaN", 1],
          ["Infinity", Number.POSITIVE_INFINITY],
        ],
        "{ none = 0 / 0, NaN = 1, Infinity = 1 / 0 }",
      ],
      ["NoMembers", [], "{  }"],
    ];
    for (const [name, members, declared] of cases) {
      const types = __test__createBrainServices().runtime.types;
      types.addEnumType(name, {
        atomId: mkTestAtomId(),
        symbols: List.from(members.map(([key, value]) => ({ key, label: key, value }))),
        defaultKey: members[0]?.[0],
      });
      const ambient = buildAmbientDeclarations(types);
      assert.ok(
        ambient.includes(`export enum ${name} ${declared}`),
        `${name}: ${ambient.match(/export enum .*/)?.[0]}`
      );
    }
  });

  test("list type generates Array alias", () => {
    const types = services.runtime.types;
    const listId = mkTypeId(NativeType.List, "NumberList");
    if (!types.get(listId)) {
      types.addListType("NumberList", {
        atomId: mkTestAtomId(),
        elementTypeId: mkTypeId(NativeType.Number, "number"),
      });
    }

    const ambient = buildAmbientDeclarations(services.runtime.types);
    assert.ok(ambient.includes("export type NumberList = Array<number>;"), "should generate Array type alias");
    assert.ok(ambient.includes("NumberList: NumberList;"), "should have WendooTypeMap entry");
  });

  test("core types are not duplicated in WendooTypeMap", () => {
    const ambient = buildAmbientDeclarations(services.runtime.types);
    const matches = ambient.match(/boolean: boolean;/g);
    assert.equal(matches?.length, 1, "boolean should appear exactly once in WendooTypeMap");
  });

  test("buffer joins WendooTypeMap exactly once under its lowercase registry key", () => {
    const ambient = buildAmbientDeclarations(services.runtime.types);
    const matches = ambient.match(/buffer: Buffer;/g);
    assert.equal(matches?.length, 1, "buffer should appear exactly once in WendooTypeMap");
  });

  test("BufferConstructor exposes the isBuffer type guard", () => {
    const ambient = buildAmbientDeclarations(services.runtime.types);
    assert.ok(
      ambient.includes("isBuffer(arg: unknown): arg is Buffer;"),
      "ambient should declare Buffer.isBuffer as a Buffer type guard"
    );
  });

  test("function type emits arrow syntax in typeDefToTs", () => {
    const types = services.runtime.types;
    const fnId = types.getOrCreateFunctionType({
      paramTypeIds: List.from([mkTypeId(NativeType.Number, "number")]),
      returnTypeId: mkTypeId(NativeType.Number, "number"),
    });
    const def = types.get(fnId)!;
    assert.ok(def);
    assert.equal(def.autoInstantiated, true);
    const ambient = buildAmbientDeclarations(services.runtime.types);
    assert.ok(!ambient.includes(def.name), "auto-instantiated function types should not appear in ambient output");
  });

  test("SensorConfig and ActuatorConfig accept metadata fields", () => {
    const sensorSource = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "meta-sensor",
  label: "Meta Sensor",
  icon: "./meta-sensor.svg",
  docs: "./meta-sensor.md",
  tags: ["test", "meta"],
  onExecute(ctx: Context): number {
    return 1;
  },
});
`;
    const sensorResult = compileUserTile(sensorSource, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    const sensorErrors = sensorResult.diagnostics.filter((d) => d.severity === "error");
    assert.deepStrictEqual(sensorErrors, []);
    assert.ok(sensorResult.program);

    const actuatorSource = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "meta-actuator",
  label: "Meta Actuator",
  icon: "./meta-actuator.svg",
  docs: "./meta-actuator.md",
  tags: ["test"],
  onExecute(ctx: Context): void {},
});
`;
    const actuatorResult = compileUserTile(actuatorSource, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    const actuatorErrors = actuatorResult.diagnostics.filter((d) => d.severity === "error");
    assert.deepStrictEqual(actuatorErrors, []);
    assert.ok(actuatorResult.program);
  });
});
