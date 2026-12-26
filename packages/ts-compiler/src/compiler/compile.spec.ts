import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { compileUserTile } from "./compile.js";
import { CompileDiagCode, DescriptorDiagCode, LoweringDiagCode, ValidatorDiagCode } from "./diag-codes.js";
import type { ExtractedOptional, ExtractedParam } from "./types.js";

const VALID_SENSOR_SOURCE = `
import { Sensor, type Context, param, optional } from "wendoo";

export default Sensor({
  name: "is-close",
  args: [
    optional(param("distance", { type: "number", default: 5 })),
  ],
  onExecute(ctx: Context, args: { distance: number | undefined }): boolean {
    return args.distance! < 10;
  },
});
`;

let services: BrainServices;

describe("compileUserTile", () => {
  before(() => {
    services = __test__createBrainServices();
  });
  test("valid sensor source produces zero diagnostics", () => {
    const result = compileUserTile(VALID_SENSOR_SOURCE, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
  });

  test("calling nonexistent engine method produces a diagnostic", () => {
    const source = `
import { type Context } from "wendoo";

function doStuff(ctx: Context): void {
  ctx.engine.nonExistent();
}
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0, "expected at least one diagnostic");
    const msg = result.diagnostics[0].message;
    assert.ok(msg.includes("nonExistent"), `expected diagnostic to mention 'nonExistent', got: ${msg}`);
  });

  test("wrong argument type produces a diagnostic", () => {
    const source = `
import { type Context } from "wendoo";

function doStuff(ctx: Context): void {
  ctx.brain.setVariable(123, "value");
}
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0, "expected at least one diagnostic");
  });

  test("diagnostics include line and column info", () => {
    const source = `
import { type Context } from "wendoo";

function doStuff(ctx: Context): void {
  ctx.engine.nonExistent();
}
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    const diag = result.diagnostics[0];
    assert.ok(typeof diag.line === "number", "expected line number");
    assert.ok(typeof diag.column === "number", "expected column number");
  });

  test("empty source produces missing default export diagnostic", () => {
    const result = compileUserTile("", { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0, "expected at least one diagnostic");
    assert.ok(
      result.diagnostics.some((d) => d.code === DescriptorDiagCode.MissingDefaultExport),
      "expected diagnostic about missing default export"
    );
  });
});

describe("AST validation", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("class expression produces diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

const Foo = class {
  bar(): number { return 42; }
};

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean { return true; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(result.diagnostics.some((d) => d.code === ValidatorDiagCode.ClassExpressionsNotSupported));
  });

  test("var declaration produces diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

var x = 1;

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean { return true; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(result.diagnostics.some((d) => d.code === ValidatorDiagCode.VarNotAllowed));
  });

  test("for...in over anonymous object type produces lowering diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

function visit(obj: { a: number }): void {
  for (const k in obj) {}
}

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean {
    return true;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    expectDiagnostic(result.diagnostics, LoweringDiagCode.ForInOnUnsupportedType);
  });

  test("eval reference produces diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean {
    eval("1+1");
    return true;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(result.diagnostics.some((d) => d.code === CompileDiagCode.TypeScriptError));
  });

  test("computed property name produces diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean {
    const key = "x";
    const obj = { [key]: 1 };
    return true;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(result.diagnostics.some((d) => d.code === ValidatorDiagCode.ComputedPropertyNamesNotSupported));
  });

  test("enum declaration passes validation", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Direction {
  Up = "north",
  Down = "south",
}

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean {
    return Direction.Up === Direction.Up;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
  });

  test("heterogeneous enum declaration produces diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Mixed {
  A = "a",
  B = 1,
}

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean {
    return true;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(result.diagnostics.some((d) => d.code === CompileDiagCode.InvalidEnumDeclaration));
  });

  test("enum object usage produces explicit diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Direction {
  Up = "north",
}

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean {
    const ref = Direction;
    return ref !== undefined;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    expectDiagnostic(result.diagnostics, LoweringDiagCode.EnumObjectUsageNotSupported);
  });

  test("let and const pass validation", () => {
    const result = compileUserTile(VALID_SENSOR_SOURCE, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
  });

  test("switch statement passes validation", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test",
  onExecute(ctx: Context): number {
    switch (1) {
      case 1:
        return 10;
      default:
        return 20;
    }
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
  });

  test("unsupported type reference in annotation produces diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

function foo(x: Object): void {}

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean { return true; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(result.diagnostics.some((d) => d.code === ValidatorDiagCode.UnsupportedTypeReference));
  });

  for (const typeName of ["Object", "Function", "CallableFunction", "NewableFunction", "IArguments", "RegExp"]) {
    test(`type reference to ${typeName} produces diagnostic`, () => {
      const source = `
import { Sensor, type Context } from "wendoo";

let x: ${typeName};

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean { return true; },
});
`;
      const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
      assert.ok(
        result.diagnostics.some((d) => d.code === ValidatorDiagCode.UnsupportedTypeReference),
        `expected UnsupportedTypeReference for ${typeName}`
      );
    });
  }

  test("unsupported type name used as variable name does not produce UnsupportedTypeReference", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

const IArguments = 42;

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean { return true; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(!result.diagnostics.some((d) => d.code === ValidatorDiagCode.UnsupportedTypeReference));
  });

  // A member name names a member of a type or an object; it references no
  // variable, so a member may share its name with a forbidden global or an
  // unsupported type. Each case declares members named `window` and
  // `RegExp` in one position.
  const memberNamePositions: { position: string; declaration: string }[] = [
    { position: "a type literal's property", declaration: "let o: { window: number; RegExp: number } | undefined;" },
    { position: "a type literal's method", declaration: "let o: { window(): number; RegExp(): number } | undefined;" },
    { position: "an interface's property", declaration: "interface Pane { window: number; RegExp: number }" },
    { position: "an interface's method", declaration: "interface Pane { window(): number; RegExp(): number }" },
    {
      position: "a class's field and accessors",
      declaration:
        "class Pane { window = 1; get RegExp(): number { return this.window; } set RegExp(v: number) { this.window = v; } }",
    },
    {
      position: "an object literal's accessors",
      declaration: "const o = { get window(): number { return 1; }, set RegExp(v: number) {} };",
    },
    { position: "an enum member", declaration: "enum Pane { window, RegExp }" },
    {
      position: "a binding pattern's property name",
      declaration: "const { window: w, RegExp: r } = { window: 1, RegExp: 2 };",
    },
    { position: "a named tuple member", declaration: "type Pair = [window: number, RegExp: number];" },
    {
      position: "the right side of a qualified type name",
      declaration: "enum Pane { window, RegExp }\nlet v: Pane.window | Pane.RegExp | undefined;",
    },
    {
      position: "the right side of a type query's qualified name",
      declaration: "const o = { window: 1, RegExp: 2 };\ntype T = typeof o.window | typeof o.RegExp;",
    },
  ];
  for (const { position, declaration } of memberNamePositions) {
    test(`a member named after a forbidden global or an unsupported type in ${position} is not reported as either`, () => {
      const source = `
import { Sensor, type Context } from "wendoo";

${declaration}

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean { return true; },
});
`;
      const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
      const validatorCodes = result.diagnostics
        .map((d) => d.code)
        .filter(
          (code) =>
            code === ValidatorDiagCode.ForbiddenGlobalAccess || code === ValidatorDiagCode.UnsupportedTypeReference
        );
      assert.deepStrictEqual(validatorCodes, []);
    });
  }

  test("an args annotation declaring a member named window compiles", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

export default Sensor({
  name: "test",
  args: [param("step", { type: "number" }), param("window", { type: "number" })],
  onExecute(ctx: Context, args: { step: number | undefined; window?: number }): number {
    return args.step! + (args.window ?? 0);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
  });

  // A binding element without a property name declares a local of its own
  // name, as a variable declaration does; with one, the name after the colon
  // is the local.
  test("a binding element declaring a local named after a forbidden global is accepted", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

const o = { Symbol: 1, x: 2 };
const { Symbol } = o;
const { x: Promise } = o;

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean { return true; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(!result.diagnostics.some((d) => d.code === ValidatorDiagCode.ForbiddenGlobalAccess));
  });

  // A shorthand property reads the variable it names, so it is a reference,
  // and the validator judges a reference by its name: a shorthand named after
  // a forbidden global is refused even where it reads a local of that name.
  test("a shorthand property named window is refused as a forbidden global reference", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

const window = 1;
const o = { window };

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean { return true; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.some((d) => d.code === ValidatorDiagCode.ForbiddenGlobalAccess));
  });
});

describe("descriptor extraction", () => {
  test("valid sensor extracts correct descriptor", () => {
    const result = compileUserTile(VALID_SENSOR_SOURCE, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.descriptor);
    assert.equal(result.descriptor.kind, "sensor");
    assert.equal(result.descriptor.name, "is-close");
    assert.equal(result.descriptor.returnType, "boolean");
    assert.equal(result.descriptor.args.length, 1);
    assert.equal(result.descriptor.args[0].kind, "optional");
    const arg0 = (result.descriptor.args[0] as ExtractedOptional).item as ExtractedParam;
    assert.equal(arg0.kind, "param");
    assert.equal(arg0.name, "distance");
    assert.equal(arg0.type, "number");
    assert.equal(arg0.defaultValue, 5);
    assert.equal(arg0.anonymous, false);
    assert.equal(result.descriptor.execIsAsync, false);
    assert.ok(result.descriptor.onExecuteNode);
    assert.equal(result.descriptor.onPageEnteredNode, null);
  });

  test("actuator with async exec extracts async flag", () => {
    const source = `
import { Actuator, type Context, param, optional } from "wendoo";

export default Actuator({
  name: "flee",
  args: [
    optional(param("speed", { type: "number", default: 1 })),
  ],
  async onExecute(ctx: Context, args: { speed: number | undefined }): Promise<void> {
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.descriptor);
    assert.equal(result.descriptor.kind, "actuator");
    assert.equal(result.descriptor.name, "flee");
    assert.equal(result.descriptor.execIsAsync, true);
    assert.equal(result.descriptor.returnType, undefined);
  });

  test("onPageEntered inside descriptor is detected", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean { return true; },
  onPageEntered(ctx: Context): void {},
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.descriptor);
    assert.ok(result.descriptor.onPageEnteredNode !== null, "expected onPageEnteredNode to be present");
  });

  test("multiple params are extracted correctly", () => {
    const source = `
import { Sensor, type Context, param, optional } from "wendoo";

export default Sensor({
  name: "multi-param",
  args: [
    optional(param("range", { type: "number", default: 10 })),
    param("label", { type: "string" }),
    optional(param("active", { type: "boolean", default: true })),
  ],
  onExecute(ctx: Context, args: { range: number | undefined; label: string | undefined; active: boolean | undefined }): number {
    return 0;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.descriptor);
    assert.equal(result.descriptor.args.length, 3);

    assert.equal(result.descriptor.args[0].kind, "optional");
    const mp0 = (result.descriptor.args[0] as ExtractedOptional).item as ExtractedParam;
    assert.equal(mp0.kind, "param");
    assert.equal(mp0.name, "range");
    assert.equal(mp0.type, "number");
    assert.equal(mp0.defaultValue, 10);
    assert.equal(mp0.anonymous, false);

    assert.equal(result.descriptor.args[1].kind, "param");
    const mp1 = result.descriptor.args[1] as ExtractedParam;
    assert.equal(mp1.name, "label");
    assert.equal(mp1.type, "string");
    assert.equal(mp1.anonymous, false);

    assert.equal(result.descriptor.args[2].kind, "optional");
    const mp2 = (result.descriptor.args[2] as ExtractedOptional).item as ExtractedParam;
    assert.equal(mp2.kind, "param");
    assert.equal(mp2.name, "active");
    assert.equal(mp2.type, "boolean");
    assert.equal(mp2.defaultValue, true);
    assert.equal(mp2.anonymous, false);
  });

  test("missing name produces diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  onExecute(ctx: Context): boolean { return true; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(result.diagnostics.some((d) => d.code === CompileDiagCode.TypeScriptError));
  });

  test("sensor missing return type annotation produces diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test",
  onExecute(ctx: Context) { return true; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(result.diagnostics.some((d) => d.code === DescriptorDiagCode.SensorReturnTypeRequired));
  });

  test("missing onExecute produces diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test",
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(result.diagnostics.some((d) => d.code === CompileDiagCode.TypeScriptError));
  });

  test("descriptor without onPageEntered has null node", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test",
  onExecute(ctx: Context): boolean { return true; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.descriptor);
    assert.equal(result.descriptor.onPageEnteredNode, null);
  });

  test("actuator with no args extracts empty args list", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "simple",
  onExecute(ctx: Context): void {},
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.descriptor);
    assert.equal(result.descriptor.kind, "actuator");
    assert.equal(result.descriptor.args.length, 0);
  });

  test("anonymous param extracts anonymous flag", () => {
    const source = `
import { Actuator, type Context, param, optional } from "wendoo";

export default Actuator({
  name: "chase",
  args: [
    param("target", { type: "number", anonymous: true }),
    optional(param("speed", { type: "number", default: 1 })),
  ],
  onExecute(ctx: Context, args: { target: number | undefined; speed: number | undefined }): void {},
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.descriptor);
    assert.equal(result.descriptor.args.length, 2);

    assert.equal(result.descriptor.args[0].kind, "param");
    const ap0 = result.descriptor.args[0] as ExtractedParam;
    assert.equal(ap0.name, "target");
    assert.equal(ap0.type, "number");
    assert.equal(ap0.anonymous, true);

    assert.equal(result.descriptor.args[1].kind, "optional");
    const ap1 = (result.descriptor.args[1] as ExtractedOptional).item as ExtractedParam;
    assert.equal(ap1.kind, "param");
    assert.equal(ap1.name, "speed");
    assert.equal(ap1.type, "number");
    assert.equal(ap1.anonymous, false);
    assert.equal(ap1.defaultValue, 1);
  });

  test("omitted args produces empty args list", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "no-params",
  onExecute(ctx: Context): boolean { return true; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.descriptor);
    assert.equal(result.descriptor.args.length, 0);
  });
});
