/**
 * The type of `args` in the body of a sensor, an actuator and a shaper. The
 * ambient declaration derives it from the declared `args: [...]`: one property
 * for each param and modifier at any depth, named as `argPropertyName` names it,
 * and of the type `T | undefined`, because every slot can arrive as nothing. `T`
 * is `number` for a modifier, which holds the count of its occurrences, and for a
 * param the value type its `type` names.
 *
 * The lowering binds `args.<name>` by name and reads no type, so a wrong type here
 * would be a program that compiles and misbehaves.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import { CoreTypeIds, mkClosedStructValue, mkNumberValue, NIL_VALUE, type Value } from "@wendoo/core/runtime";
import ts from "typescript";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import {
  compileEntry,
  compileUserSources,
  mkUserSourceHost,
  runProgram,
  type UserSourceHost,
  userSourceAmbient,
} from "../testsupport/run-user-source.js";
import { argPropertyName, collectArgSlots, collectParams } from "./arg-spec-utils.js";
import { extractDescriptor } from "./descriptor.js";
import { CompileDiagCode, DescriptorDiagCode } from "./diag-codes.js";
import { checkerOptions, UserTileProject } from "./project.js";
import { qualifiedClassName } from "./symbol-keys.js";

/** A host over a fresh registry, with the enum `Heading` and the struct `Spot` of two numbers. */
const mkHost = () =>
  mkUserSourceHost(({ runtime: { types } }) => {
    types.addEnumType("Heading", {
      atomId: 1024,
      symbols: List.from([
        { key: "north", label: "north", value: "north" },
        { key: "south", label: "south", value: "south" },
      ]),
      defaultKey: "north",
    });
    types.addStructType("Spot", {
      atomId: 1025,
      fields: List.from([
        { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 },
        { name: "y", typeId: CoreTypeIds.Number, fieldIndex: 1 },
      ]),
    });
  });

const host = mkHost();

const IMPORTS = `import {
  Actuator, BooleanType, BufferType, choice, conditional, type Context, Heading, modifier, NumberType,
  optional, param, repeated, Sensor, seq, Shaper, type Spot, StringType, StructType,
} from "wendoo";`;

/** The parts of an action's source a case can write otherwise. */
interface ActionParts {
  /** Module-level text; none by default. */
  above?: string;
  /** The annotation of `args`, as `: T`; none by default. */
  annotation?: string;
}

/** The source of a sensor that declares `args` and gives what `body` returns. */
function sensor(args: string, body: string, { above = "", annotation = "" }: ActionParts = {}): string {
  return `${IMPORTS}
${above}
export default Sensor({
  name: "s",
  args: [${args}],
  onExecute(ctx: Context, args${annotation}): number { ${body} },
});`;
}

/** The source of an actuator that declares `args`. */
function actuator(args: string, body: string, { above = "", annotation = "" }: ActionParts = {}): string {
  return `${IMPORTS}
${above}
export default Actuator({
  name: "a",
  args: [${args}],
  onExecute(ctx: Context, args${annotation}): void { ${body} },
});`;
}

/** The source of a shaper of the signal that declares `args`. */
function shaper(args: string, body: string, { above = "", annotation = "" }: ActionParts = {}): string {
  return `${IMPORTS}
${above}
export default Shaper({
  name: "h",
  args: [${args}],
  onSignal(ctx: Context, signal: boolean, args${annotation}): boolean { ${body} return signal; },
});`;
}

/** Asserts that `source` compiles with no diagnostic of any severity. */
function assertCompiles(source: string): void {
  const entry = compileEntry({ "entry.ts": source }, host);
  assert.ok(entry.kind === "program", JSON.stringify(entry));
  assert.deepEqual(entry.diagnostics, []);
}

/** Asserts that TypeScript rejects `source`. */
function assertTypeError(source: string): void {
  const entry = compileEntry({ "entry.ts": source }, host);
  assert.equal(entry.kind, "typescript-error", JSON.stringify(entry));
}

/** Asserts that TypeScript accepts `files` and the compile of the entry reports exactly `code`. */
function assertRefused(files: Readonly<Record<string, string>>, code: number): void {
  const entry = compileEntry(files, host);
  assert.ok(entry.kind === "diagnostics", JSON.stringify(entry));
  assert.deepEqual(
    entry.diagnostics.map((d) => d.code),
    [code]
  );
}

/** The code and the place of each diagnostic the compiler reports for `source`; TypeScript's are left out. */
function diagnosticsOf(source: string) {
  const { results } = compileUserSources({ "entry.ts": source }, host);
  return results
    .get("entry.ts")
    ?.diagnostics.map(({ code, line, column, endLine, endColumn }) => ({ code, line, column, endLine, endColumn }));
}

/** The place of `text`, which `source` holds once and on one line. */
function spanIn(source: string, text: string) {
  const [before, after, ...more] = source.split(text);
  assert.ok(after !== undefined && more.length === 0, `${text} is in the source once`);
  const lines = before.split("\n");
  const column = lines[lines.length - 1].length + 1;
  return { line: lines.length, column, endLine: lines.length, endColumn: column + text.length };
}

describe("a slot of each kind admits `undefined`", () => {
  const PICK = 'choice("pick", modifier("other", { label: "o" }))';
  const kinds: Record<string, string> = {
    "a param": 'param("speed", { type: "number" })',
    "a bare value": 'param("speed", { type: "number", anonymous: true })',
    "a modifier": 'modifier("speed", { label: "s" })',
    "a repeated modifier": 'repeated(modifier("speed", { label: "s" }), { max: 3 })',
    "a param in an `optional`": 'optional(param("speed", { type: "number" }))',
    "a param in a `choice`": 'choice(modifier("other", { label: "o" }), param("speed", { type: "number" }))',
    "a param in a named `choice`":
      'choice("pick", modifier("other", { label: "o" }), param("speed", { type: "number" }))',
    "a param in a `seq`": 'seq(modifier("other", { label: "o" }), param("speed", { type: "number" }))',
    "a param in the first branch of a `conditional`": `${PICK}, conditional("pick", param("speed", { type: "number" }))`,
    "a param in the second branch of a `conditional`": `${PICK}, conditional("pick", param("text", { type: "string" }), param("speed", { type: "number" }))`,
  };
  for (const [title, args] of Object.entries(kinds)) {
    test(title, () => {
      assertCompiles(sensor(args, "const s: number | undefined = args.speed; return s ?? 0;"));
      assertTypeError(sensor(args, "const s: number = args.speed; return s;"));
    });
  }
});

describe("an annotation of `args`", () => {
  const SPEED = 'param("speed", { type: "number" })';
  const actions = { sensor, actuator, shaper };
  for (const [kind, action] of Object.entries(actions)) {
    const body = kind === "sensor" ? "return 1;" : "";
    test(`on a ${kind} has to admit \`undefined\``, () => {
      assertTypeError(action(SPEED, body, { annotation: ": { speed: number }" }));
      assertCompiles(action(SPEED, body, { annotation: ": { speed: number | undefined }" }));
      assertCompiles(action(SPEED, body, { annotation: ": { speed?: number }" }));
      assertCompiles(action(SPEED, body));
    });

    test(`on a ${kind} has to admit the count a modifier holds`, () => {
      const fast = 'modifier("fast", { label: "f" })';
      assertTypeError(action(fast, body, { annotation: ": { fast: boolean }" }));
      assertTypeError(action(fast, body, { annotation: ": { fast: boolean | undefined }" }));
      assertCompiles(action(fast, body, { annotation: ": { fast: number | undefined }" }));
    });
  }
});

describe("a read of `args`", () => {
  const HP = 'param("hp", { type: "number" })';

  test("with `??` gives the value or the default, each of its own type", () => {
    assertCompiles(sensor(HP, 'const y = args.hp ?? "--"; const z: number | string = y; return 1;'));
    assertTypeError(sensor(HP, 'const y = args.hp ?? "--"; return y * 2;'));
  });

  test("of a name with no slot is a TypeScript error", () => {
    assertTypeError(sensor(HP, "return args.zzz;"));
    assertTypeError(sensor("", "return args.zzz;"));
  });

  test("of any name is a TypeScript error where the config has no `args` member", () => {
    const withoutArgs = (body: string) => `import { type Context, Sensor } from "wendoo";
export default Sensor({ name: "s", onExecute(ctx: Context, args): number { ${body} } });`;
    assertTypeError(withoutArgs("const z = args.zzz; return 1;"));
    assertCompiles(withoutArgs("return 1;"));
  });

  test("of a dotted name takes its last segment alone", () => {
    const dotted = 'param("ns.sub.count", { type: "number" }), modifier("modifier.turn.left", { label: "l" })';
    assertCompiles(sensor(dotted, "const n: number | undefined = args.count ?? args.left; return n ?? 0;"));
    assertTypeError(sensor(dotted, "return args.sub ?? 0;"));
  });
});

describe("the value type of a param", () => {
  const LEVEL = "enum Level { Low, High }";
  const PAIR = 'const Pair = StructType({ name: "Pair", fields: { a: "number", b: "string" } });';
  /** `is` is a type the value has, and `isNot` one it has not. */
  const types: Record<string, { type: string; is: string; isNot: string; above?: string }> = {
    "the token `NumberType`": { type: "NumberType", is: "number", isNot: "string" },
    "the token `StringType`": { type: "StringType", is: "string", isNot: "number" },
    "the token `BooleanType`": { type: "BooleanType", is: "boolean", isNot: "number" },
    "the token `BufferType`": { type: "BufferType", is: "Buffer", isNot: "string" },
    'the name "number"': { type: '"number"', is: "number", isNot: "string" },
    'the name "string"': { type: '"string"', is: "string", isNot: "number" },
    'the name "boolean"': { type: '"boolean"', is: "boolean", isNot: "number" },
    "the name of a struct of the host": { type: '"Spot"', is: "Spot", isNot: "number" },
    "the name of an enum of the host": { type: '"Heading"', is: "Heading", isNot: "number" },
    "the binding of an enum of the host": { type: "Heading", is: "Heading", isNot: "number" },
    "the binding of an enum of user code": { type: "Level", is: "Level", isNot: "string", above: LEVEL },
    "the binding of a `StructType`": { type: "Pair", is: "{ a: number; b: string }", isNot: "number", above: PAIR },
  };
  for (const [title, { type, is, isNot, above }] of Object.entries(types)) {
    test(`named by ${title}`, () => {
      const slot = `param("v", { type: ${type} })`;
      assertCompiles(sensor(slot, `const v: ${is} | undefined = args.v; return 1;`, { above }));
      assertTypeError(sensor(slot, `const v: ${isNot} | undefined = args.v; return 1;`, { above }));
    });
  }

  test("named by an enum of numbers admits no string", () => {
    assertTypeError(sensor('param("v", { type: Level })', 'return args.v === "Low" ? 1 : 0;', { above: LEVEL }));
  });

  test('named by the name "any" is `unknown`', () => {
    const { text } = argsOf(`${PLAIN_IMPORTS}
export default Sensor({
  name: "s",
  args: [param("v", { type: "any" })],
  onExecute(ctx, args): number { return 1; },
});`);
    assert.ok(text.includes("v: unknown"), text);
  });
});

test("a repeated param is a TypeScript error", () => {
  assertTypeError(sensor('repeated(param("a", { type: "number" }))', "return 1;"));
});

describe("a run of a tile that does not annotate `args`", () => {
  /** What the sensor of `args` and `body` gives with `slots` in its slots. */
  function run(args: string, body: string, slots: readonly Value[]): Value | undefined {
    const entry = compileEntry({ "entry.ts": sensor(args, body) }, host);
    assert.ok(entry.kind === "program", JSON.stringify(entry));
    const outcome = runProgram(entry.program, { host, args: slots });
    assert.ok(outcome.kind === "value", JSON.stringify(outcome));
    return outcome.value;
  }

  test("reads a number param with `??`", () => {
    const hp = 'param("hp", { type: "number" })';
    assert.deepEqual(run(hp, "return (args.hp ?? 5) + 1;", [mkNumberValue(2)]), mkNumberValue(3));
    assert.deepEqual(run(hp, "return (args.hp ?? 5) + 1;", [NIL_VALUE]), mkNumberValue(6));
  });

  test("reads a modifier in an `if`", () => {
    const fast = 'optional(modifier("fast", { label: "f" }))';
    assert.deepEqual(run(fast, "if (args.fast) { return 1; } return 0;", [mkNumberValue(1)]), mkNumberValue(1));
    assert.deepEqual(run(fast, "if (args.fast) { return 1; } return 0;", [NIL_VALUE]), mkNumberValue(0));
  });

  test("reads a struct param through `?.`", () => {
    const at = 'param("at", { type: "Spot" })';
    const typeId = host.services.runtime.types.resolveByName("Spot");
    assert.ok(typeId !== undefined);
    const spot = mkClosedStructValue(typeId, List.from<Value>([mkNumberValue(3), mkNumberValue(4)]));
    assert.deepEqual(run(at, "return args.at?.y ?? -1;", [spot]), mkNumberValue(4));
    assert.deepEqual(run(at, "return args.at?.y ?? -1;", [NIL_VALUE]), mkNumberValue(-1));
  });
});

/**
 * The property names and the text of the type TypeScript gives the `args`
 * parameter of `source`, and the names the compiler gives its slots.
 */
function argsOf(source: string): { properties: string[]; text: string; slots: string[] } {
  const files: Record<string, string> = { "/ambient.d.ts": userSourceAmbient(), "/entry.ts": source };
  const compilerHost: ts.CompilerHost = {
    fileExists: (name) => name in files,
    readFile: (name) => files[name],
    getSourceFile: (name, version) =>
      name in files ? ts.createSourceFile(name, files[name], version, true) : undefined,
    getDefaultLibFileName: () => "/lib.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
  };
  const program = ts.createProgram(["/ambient.d.ts", "/entry.ts"], checkerOptions, compilerHost);
  const sourceFile = program.getSourceFile("/entry.ts");
  assert.ok(sourceFile);
  assert.deepEqual(
    ts.getPreEmitDiagnostics(program).map((d) => d.code),
    []
  );
  const checker = program.getTypeChecker();
  const { descriptor, diagnostics } = extractDescriptor(sourceFile, checker);
  assert.ok(descriptor, JSON.stringify(diagnostics));
  const parameter = descriptor.onExecuteNode.parameters.at(-1);
  assert.ok(parameter);
  const type = checker.getTypeAtLocation(parameter);
  return {
    properties: checker.getPropertiesOfType(type).map((property) => property.name),
    text: checker.typeToString(type, parameter),
    slots: collectArgSlots(descriptor.args, 0).map((slot) => argPropertyName(slot.spec)),
  };
}

const PLAIN_IMPORTS =
  'import { Actuator, choice, conditional, modifier, optional, param, repeated, Sensor, seq, Shaper } from "wendoo";';

test("the properties of `args` are the names the compiler gives the slots", () => {
  const args = `
    param("speed", { type: "number" }),
    param("parameter.count", { type: "number" }),
    param("target", { type: "string", anonymous: true }),
    modifier("modifier.turn.left"),
    repeated(modifier("ns.fast", { label: "f" }), { max: 3 }),
    optional(param("ns.deep.dist", { type: "number" })),
    choice("pick", modifier("red", { label: "r" }), seq(modifier("ns.blue", { label: "b" }), param("tone", { type: "string" }))),
    conditional("pick", optional(choice(param("a", { type: "number" }), param("ns.b", { type: "boolean" }))), repeated(modifier("c", { label: "c" }))),
    optional(seq(param("d", { type: "number" }), optional(repeated(modifier("ns.e", { label: "e" })))))`;
  const sources = [
    `${PLAIN_IMPORTS}\nexport default Sensor({ name: "s", args: [${args}], onExecute(ctx, args): number { return 1; } });`,
    `${PLAIN_IMPORTS}\nexport default Actuator({ name: "a", args: [${args}], onExecute(ctx, args) {} });`,
    `${PLAIN_IMPORTS}\nexport default Shaper({ name: "h", args: [${args}], onSignal(ctx, signal, args) { return signal; } });`,
  ];
  for (const source of sources) {
    const { properties, slots } = argsOf(source);
    assert.equal(slots.length, 14);
    assert.deepEqual([...properties].sort(), [...slots].sort());
  }
});

test("the text of the type of `args` holds its properties and none of the helper types that derive it", () => {
  const { text } = argsOf(`${PLAIN_IMPORTS}
export default Sensor({
  name: "s",
  args: [param("speed", { type: "number" }), optional(repeated(modifier("ns.fast", { label: "f" })))],
  onExecute(ctx, args): number { return 1; },
});`);
  assert.ok(text.includes("speed: number | undefined"), text);
  assert.ok(text.includes("fast: number | undefined"), text);
  const helperTypes = [
    "ArgSlots",
    "ArgSpec",
    "ParamSpec",
    "ModifierSpec",
    "OptionalSpec",
    "RepeatedSpec",
    "ArgName",
    "ArgValue",
    "MergeSlots",
    "SlotsOf",
  ];
  for (const name of helperTypes) {
    assert.match(userSourceAmbient(), new RegExp(`(interface|type) ${name}<`), `${name} is declared`);
    assert.ok(!text.includes(name), `${name} in ${text}`);
  }
});

/**
 * A builder's type arguments are what gives `args` its properties, so ones written
 * by hand can state a property no slot has.
 */
describe("type arguments written by hand on an argument builder", () => {
  const N = 'param("n", { type: "number" })';
  const M = 'modifier("m", { label: "m" })';
  const builders: Record<string, { args: (typeArguments: string) => string; typeArguments: string }> = {
    param: { args: (t) => `param${t}("n", { type: "number" })`, typeArguments: '<"n" | "z", "number">' },
    modifier: { args: (t) => `modifier${t}("m", { label: "m" })`, typeArguments: '<"m" | "z">' },
    optional: { args: (t) => `optional${t}(${N})`, typeArguments: "<{ z: number }>" },
    repeated: { args: (t) => `repeated${t}(${M})`, typeArguments: "<{ z: number }>" },
    choice: { args: (t) => `choice${t}(${N}, ${M})`, typeArguments: "<{ z: number }>" },
    seq: { args: (t) => `seq${t}(${N}, ${M})`, typeArguments: "<{ z: number }>" },
    conditional: {
      args: (t) => `choice("c", ${M}), conditional${t}("c", ${N})`,
      typeArguments: "<{ z: number }>",
    },
    "param inside optional": {
      args: (t) => `optional(param${t}("n", { type: "number" }))`,
      typeArguments: '<"n" | "z", "number">',
    },
  };
  for (const [title, { args, typeArguments }] of Object.entries(builders)) {
    test(`are refused at the first of them: ${title}`, () => {
      const source = sensor(args(typeArguments), "return 1;");
      const [first] = typeArguments.slice(1, -1).split(",");
      assert.deepEqual(diagnosticsOf(source), [
        { code: DescriptorDiagCode.ArgSpecTypeArguments, ...spanIn(source, first) },
      ]);
    });

    test(`left out, compile: ${title}`, () => {
      assertCompiles(sensor(args(""), "return 1;"));
    });
  }
});

describe("a param typed by a string that names a type of the project", () => {
  const BODY = "const v = args.v; return 1;";
  const POINT = 'const Point = StructType({ name: "Point", fields: { x: "number" } });';
  const declarations: Record<string, string> = {
    "an interface": "interface Point { x: number }",
    "a class": "class Point { x: number = 1; }",
    "a `StructType`": POINT,
    "an enum": "enum Point { A, B }",
  };
  const bare = 'param("v", { type: "Point" })';

  for (const [title, above] of Object.entries(declarations)) {
    test(`is refused for ${title} of the same file`, () => {
      assertRefused({ "entry.ts": sensor(bare, BODY, { above }) }, CompileDiagCode.ParameterUnresolvedType);
    });

    test(`is refused for ${title} of the same file under its qualified name`, () => {
      const qualified = `param("v", { type: "${qualifiedClassName(TEST_PROJECT_NAMESPACE, "/entry.ts", "Point")}" })`;
      assertRefused({ "entry.ts": sensor(qualified, BODY, { above }) }, CompileDiagCode.ParameterUnresolvedType);
    });

    test(`is refused for ${title} of an imported module`, () => {
      const files = (name: string) => ({
        "defs.ts": `import { StructType } from "wendoo";\nexport ${above}`,
        "entry.ts": sensor(`param("v", { type: "${name}" })`, BODY, { above: 'import { Point } from "./defs";' }),
      });
      assertRefused(files("Point"), CompileDiagCode.ParameterUnresolvedType);
      const qualified = qualifiedClassName(TEST_PROJECT_NAMESPACE, "/defs.ts", "Point");
      assertRefused(files(qualified), CompileDiagCode.ParameterUnresolvedType);
    });
  }

  test("is refused at any depth, in an actuator and in a shaper", () => {
    const nested = `optional(choice(modifier("m", { label: "m" }), seq(${bare})))`;
    const above = declarations["an interface"];
    assertRefused({ "entry.ts": actuator(nested, "", { above }) }, CompileDiagCode.ParameterUnresolvedType);
    assertRefused({ "entry.ts": shaper(nested, "", { above }) }, CompileDiagCode.ParameterUnresolvedType);
  });

  test("is refused as a shared parameter where the param is one", () => {
    const above = declarations["an interface"];
    const shared = 'param("parameter.v", { type: "Point" })';
    assertRefused({ "entry.ts": sensor(shared, BODY, { above }) }, CompileDiagCode.SharedParameterUnresolvedType);
    const anonymous = 'param("parameter.v", { type: "Point", anonymous: true })';
    assertRefused({ "entry.ts": sensor(anonymous, BODY, { above }) }, CompileDiagCode.ParameterUnresolvedType);
  });
});

describe("a param typed by the binding of a type of the project", () => {
  const POINT = 'const Point = StructType({ name: "Point", fields: { x: "number" } });';

  /** The registered types of the params of `files`, which compile with no diagnostic. */
  function paramTypes(files: Readonly<Record<string, string>>): string[] {
    const entry = compileEntry(files, host);
    assert.ok(entry.kind === "program", JSON.stringify(entry));
    assert.deepEqual(entry.diagnostics, []);
    return collectParams(entry.program.args).map((param) => param.type);
  }

  test("compiles for a `StructType` and an enum, and carries the qualified name", () => {
    for (const above of [POINT, "enum Point { A, B }"]) {
      const source = sensor('param("v", { type: Point })', "const v = args.v; return 1;", { above });
      assert.deepEqual(paramTypes({ "entry.ts": source }), [
        qualifiedClassName(TEST_PROJECT_NAMESPACE, "/entry.ts", "Point"),
      ]);
    }
  });

  test("compiles for an imported `StructType` on a shared parameter", () => {
    const param = 'param("parameter.v", { type: Point })';
    const files = {
      "defs.ts": `import { StructType } from "wendoo";\nexport ${POINT}`,
      "entry.ts": sensor(param, "return args.v?.x ?? 0;", { above: 'import { Point } from "./defs";' }),
    };
    assert.deepEqual(paramTypes(files), [qualifiedClassName(TEST_PROJECT_NAMESPACE, "/defs.ts", "Point")]);
  });
});

describe("a param typed by a string, checked when the config is read", () => {
  const READS = "return (args.v ?? 0) + 1;";
  const UNREAD = "return 1;";
  const PRIVATE = CompileDiagCode.ParameterUnresolvedType;

  /** Whether TypeScript rejects the entry of `source`, the codes the compiler reports, and whether it has a program. */
  function report(source: string, on: UserSourceHost = host): { tsError: boolean; codes: number[]; program: boolean } {
    const result = compileUserSources({ "entry.ts": source }, on);
    const entry = result.results.get("entry.ts");
    assert.equal(entry?.definition, undefined);
    return {
      tsError: result.tsErrors.size > 0,
      codes: entry?.diagnostics.map((d) => d.code) ?? [],
      program: entry?.program !== undefined,
    };
  }

  const typed = (type: string, name = "v") => `param("${name}", { type: "${type}" })`;
  const withId = (source: string) => source.replace('name: "s"', 'id: "tile-id", name: "s"');

  /** `tsError` says that TypeScript rejects the use of the slot, whose type is `unknown`. */
  const refused: Record<string, { source: string; tsError?: true; code?: number }> = {
    "a misspelled name, read by the body": { source: sensor(typed("nubmer"), READS), tsError: true },
    "a misspelled name of a tile with an `id`": { source: withId(sensor(typed("nubmer"), READS)), tsError: true },
    "an interface of the file, compared by the body": {
      source: sensor(typed("Pt"), "return args.v === undefined ? 0 : 1;", { above: "interface Pt { x: number }" }),
    },
    '"function"': { source: sensor(typed("function"), UNREAD) },
    '"void"': { source: sensor(typed("void"), UNREAD) },
    '"unknown"': { source: sensor(typed("unknown"), UNREAD) },
    '"nil"': { source: sensor(typed("nil"), UNREAD) },
    "a misspelled name of a shared parameter": {
      source: sensor(typed("nubmer", "parameter.v"), UNREAD),
      code: CompileDiagCode.SharedParameterUnresolvedType,
    },
  };
  for (const [title, { source, tsError = false, code = PRIVATE }] of Object.entries(refused)) {
    test(`is refused for ${title}`, () => {
      assert.deepEqual(report(source), { tsError, codes: [code], program: false });
    });
  }

  const accepted: Record<string, string> = {
    '"any", narrowed with `typeof`': sensor(typed("any"), 'return typeof args.v === "number" ? args.v : 0;'),
    "a struct of the host": sensor(typed("Spot"), "return args.v?.x ?? 0;"),
    "an enum of the host": sensor(typed("Heading"), "return args.v === Heading.north ? 1 : 0;"),
    '"buffer"': sensor(typed("buffer"), "const v: Buffer | undefined = args.v; return 1;"),
    '"AnyList"': sensor(typed("AnyList"), "return args.v?.length ?? 0;"),
  };
  for (const [title, source] of Object.entries(accepted)) {
    test(`compiles for ${title}`, () => {
      assert.deepEqual(report(source), { tsError: false, codes: [], program: true });
    });
  }

  test("is refused for a type another project registers on the same services, bare and qualified", () => {
    const shared = mkHost();
    const other = new UserTileProject({
      projectNamespace: "other",
      ambientFiles: [{ path: "ambient.d.ts", content: shared.ambient }],
      services: shared.services,
    });
    other.setFiles(new Map([["entry.ts", sensor("", UNREAD, { above: "interface Point { x: number }" })]]));
    other.compileAll();
    const qualified = qualifiedClassName("other", "/entry.ts", "Point");
    assert.ok(shared.services.runtime.types.resolveByName(qualified) !== undefined);
    for (const name of ["Point", qualified]) {
      assert.deepEqual(report(sensor(typed(name), UNREAD), shared), {
        tsError: false,
        codes: [PRIVATE],
        program: false,
      });
    }
  });

  test("is refused for a list type registered on demand, before and after its registration", () => {
    const own = mkHost();
    const name = "List<struct:<Spot>>";
    const types = own.services.runtime.types;
    const refusal = { tsError: false, codes: [PRIVATE], program: false };
    assert.equal(types.resolveByName(name), undefined);
    assert.deepEqual(report(sensor(typed(name), UNREAD), own), refusal);
    assert.ok(report(sensor("", "const xs: Spot[] = []; return xs.length;"), own).program);
    assert.ok(types.resolveByName(name) !== undefined);
    assert.deepEqual(report(sensor(typed(name), UNREAD), own), refusal);
  });

  test("is refused alike in the first and the second compile of a project", () => {
    const own = mkHost();
    const project = new UserTileProject({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: own.ambient }],
      services: own.services,
    });
    const above = "interface Pt { x: number }";
    project.setFiles(new Map([["entry.ts", sensor(typed("Pt"), "const v = args.v; return 1;", { above })]]));
    const codes = () =>
      project
        .compileAll()
        .results.get("entry.ts")
        ?.diagnostics.map((d) => d.code);
    assert.deepEqual(codes(), [PRIVATE]);
    assert.deepEqual(codes(), [PRIVATE]);
  });

  test("is refused at the string, for a plain and for a shared parameter", () => {
    const args = `
    param("n", { type: "nubmer" }),
    optional(param("parameter.count", { anonymous: false, type: "nmber" }))`;
    const source = sensor(args, UNREAD);
    assert.deepEqual(diagnosticsOf(source), [
      { code: PRIVATE, ...spanIn(source, '"nubmer"') },
      { code: CompileDiagCode.SharedParameterUnresolvedType, ...spanIn(source, '"nmber"') },
    ]);
  });

  test("leaves a tile that compiled before its last good program", () => {
    const own = mkHost();
    const project = new UserTileProject({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: own.ambient }],
      services: own.services,
    });
    project.setFiles(new Map([["entry.ts", withId(sensor(typed("number"), READS))]]));
    const good = project.compileAll().results.get("entry.ts")?.program;
    assert.ok(good);
    project.setFiles(new Map([["entry.ts", withId(sensor(typed("nubmer"), READS))]]));
    const entry = project.compileAll().results.get("entry.ts");
    assert.deepEqual(
      entry?.diagnostics.map((d) => d.code),
      [PRIVATE]
    );
    assert.equal(entry?.program, good);
  });
});

/**
 * TypeScript types the slot by the host's type of the name, so the param has to be
 * registered under that type too, whatever the file declares under the name.
 */
describe("a param typed by a host type whose name the file declares again", () => {
  /** The registered type of the param `v` of a sensor whose file holds `above`. */
  function paramType(above: string, type: string, body: string): string[] {
    const entry = compileEntry(
      {
        "entry.ts": `import { Heading as HostHeading, param, Sensor, StructType } from "wendoo";
${above}
export default Sensor({ name: "s", args: [param("v", { type: ${type} })], onExecute(ctx, args): number { ${body} } });`,
      },
      host
    );
    assert.ok(entry.kind === "program", JSON.stringify(entry));
    return collectParams(entry.program.args).map((param) => param.type);
  }

  const declarations: Record<string, string> = {
    "a `StructType`": 'const Spot = StructType({ name: "Spot", fields: { z: "string" } });',
    "a class": 'class Spot { z: string = ""; }',
    "an enum": "enum Spot { A }",
  };
  for (const [title, above] of Object.entries(declarations)) {
    test(`by a string, beside ${title} of the name`, () => {
      assert.deepEqual(paramType(above, '"Spot"', "return args.v?.x ?? 0;"), ["Spot"]);
    });
  }

  test("by an enum's binding under another name, beside an enum of the name", () => {
    const body = "return args.v === HostHeading.north ? 1 : 0;";
    assert.deepEqual(paramType("enum Heading { A, B }", "HostHeading", body), ["Heading"]);
  });
});

describe("a shaper given type arguments", () => {
  /** The source of a shaper of numbers with the param `by`, and `typeArguments` written by hand. */
  const scale = (typeArguments: string) => `import { NumberType, param, Shaper } from "wendoo";
export default Shaper${typeArguments}({
  name: "h",
  input: NumberType,
  output: NumberType,
  args: [param("by", { type: "number" })],
  onSignal(ctx, signal, args) { return signal * (args.by ?? 1); },
});`;

  test("by hand does not infer its argument list, so a declared argument is a TypeScript error", () => {
    assertTypeError(scale("<number, number>"));
  });

  test("by inference compiles", () => {
    assertCompiles(scale(""));
  });
});
