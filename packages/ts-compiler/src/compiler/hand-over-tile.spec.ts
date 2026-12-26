/**
 * What a tile gives when it hands out a struct value under its declared type:
 * the result of a sensor, of a shaper and of a user conversion, and a value
 * given to `setOutput`. Each tile is compiled and run in a brain, and its value
 * is read by a rule, by another tile and by a conversion of the host.
 *
 * TypeScript is structurally typed, so a tile declared to give a `HostVec` can
 * hold an instance of any class that has an `x` and a `y`. Two things about such
 * a value do not hold outside the tile. A host function reads the slots of its
 * own type. A getter is code of the tile's program, which a rule or another tile
 * does not have. The value is therefore handed over so:
 *
 * - Under a type the host registers, a struct of another type becomes a new value
 *   of the declared type. Each field the type declares holds what a read of it
 *   gives, and every other field of the original is kept by its name.
 * - Under a type user source declares, only an instance of a class with a getter
 *   the type names as a field becomes a new value. Any other value is itself.
 *
 * Every value here has `x` 5 and `y` 2. A brain has one page, and each line is a
 * rule written as words: `WHEN` and `DO` switch the side (`DO` at the start), a
 * tile is its file name, `out` is the named output of the tile `t`, `$v` is a
 * variable of the type under test, any other `$` name a number variable, and
 * `.x`, `=`, `+` and a number stand for themselves. The host puts a `HostVec` of
 * its own into the brain variable `own`, and into `actor` a value of the hooked type
 * `HostActor`, whose fields `x`, `y` and `id` are read from a host object.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List, type ReadonlyList } from "@wendoo/core";
import { Brain, type IBrainTileDef, mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileAccessorDef,
  BrainTileLiteralDef,
  BrainTileOperatorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  CoreOpId,
  CoreTypeIds,
  type ExecutionContext,
  isStructValue,
  mkClosedStructValue,
  mkNativeStructValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type StructTypeDef,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { jsValueOf } from "../testsupport/compare/value-text.js";
import { compileUserSources, mkUserSourceHost } from "../testsupport/run-user-source.js";
import type { UserAuthoredProgram } from "./types.js";

const kVec = mkTypeId(NativeType.Struct, "HostVec");
const kActor = mkTypeId(NativeType.Struct, "HostActor");

/** The module every tile imports: the types user source declares, and the values. */
const SHAPES = `import { StructType, type Context, type HostActor, type HostVec, type StructOf } from "wendoo";
export interface Pt { x: number; y: number }
export const Pos = StructType({ name: "pos", fields: { x: "number", y: "number" } });
export type Pos = StructOf<typeof Pos>;
export interface Wide { z: number; y: number; x: number }
export interface Box { p: Pt }
export type Fn = (n: number) => number;
export interface Holder { k: number; fn: Fn }
export interface Moves { x: number; m(n: number): number }

export class Flipped { y = 2; x = 5; k = 4; three(): number { return 3; } }
export class Computed { y = 2; k = 4; get x(): number { return 5; } three(): number { return 3; } }

export class Fills {
  y = 2;
  held = 0;
  get x(): number { if (this.held === 0) this.held = 5; return this.held; }
}
export class Spot { y = 1; x = 1; }
export class Other {
  y = 1;
  x = 1;
  constructor(other: boolean) { if (other) return new Computed() as Other; }
}

export function flipped(): Pt { return new Flipped(); }
export function wide(): Pt { const value: Wide = { z: 9, y: 2, x: 5 }; return value; }
export function computed(): Pt { const values: Pt[] = [new Computed()]; return values[0]; }
export const onExecute = (ctx: Context): Pt => computed();
export function own(ctx: Context): Pt { return ctx.brain.getVariable("own") as HostVec; }
export function actor(ctx: Context): Pt { return ctx.brain.getVariable("actor") as HostActor; }
`;

const HEAD = `import {
  Actuator, Conversion, NumberType, Sensor, Shaper, param, setOutput, type Context, type HostActor, type HostFrame, type HostVec,
} from "wendoo";
import {
  type Box, Computed, Fills, Flipped, type Fn, type Holder, type Moves, Other, Pos, Spot, type Pt, actor, computed, flipped, onExecute, own, wide,
} from "./shapes";
`;

const VALUES = [
  { name: "a literal under the type", make: "({ y: 2, x: 5 })" },
  { name: "an instance of a class with the fields in another order", make: "flipped()" },
  { name: "an object with one more field, declared first", make: "wide()" },
  { name: "an instance of a class with a getter `x`", make: "computed()" },
  { name: "a value the host handed out", make: "own(ctx)" },
  { name: "a value of a hooked host type", make: "actor(ctx)" },
] as const;

/** Reads the slots of a `HostVec`, or gives nothing for a value of another type when it is `strict`. */
type HostReader = "slot" | "strict";

interface Observed {
  /** What each variable of the rules holds after the last think, as a JavaScript value. */
  values: Record<string, unknown>;
  /** The struct type of the value `$v` holds. */
  typeOfV: TypeId | undefined;
  faults: number;
}

/** Compiles `files` beside `shapes.ts`, each an entry of its own, and returns their programs by file name without `.ts`. */
function compileTiles(files: Readonly<Record<string, string>>, hostReader: HostReader = "slot") {
  const host = mkUserSourceHost((services) => {
    const number = CoreTypeIds.Number;
    services.runtime.types.addStructType("HostVec", {
      atomId: 1100,
      fields: List.from([
        { name: "x", typeId: number, fieldIndex: 0 },
        { name: "y", typeId: number, fieldIndex: 1 },
      ]),
    });
    services.runtime.types.addStructType("HostFrame", {
      atomId: 1101,
      fields: List.from([{ name: "inner", typeId: kVec, fieldIndex: 0 }]),
    });
    services.runtime.types.addStructType("HostActor", {
      atomId: 1102,
      fields: List.from([
        { name: "x", typeId: number, fieldIndex: 0 },
        { name: "y", typeId: number, fieldIndex: 1 },
        { name: "id", typeId: number, fieldIndex: 2 },
      ]),
      fieldGetter: (source, index) => mkNumberValue((source.native as number[])[index]),
    });
    services.shared.conversions.register({
      id: 7000,
      fromType: kVec,
      toType: number,
      cost: 1,
      fn: {
        exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
          const value = args.get(0);
          if (!isStructValue(value) || (hostReader === "strict" && value.typeId !== kVec)) return NIL_VALUE;
          return value.v?.get(0) ?? NIL_VALUE;
        },
      },
    });
  });
  const sources = Object.entries(files).map(([name, source]) => [`${name}.ts`, HEAD + source]);
  const result = compileUserSources({ "shapes.ts": SHAPES, ...Object.fromEntries(sources) }, host);
  assert.deepEqual([...result.tsErrors.values()].flat(), []);
  const programs: Record<string, UserAuthoredProgram> = {};
  for (const name of Object.keys(files)) {
    const compiled = result.results.get(`${name}.ts`);
    assert.ok(compiled?.program, `diagnostics of ${name}: ${JSON.stringify(compiled?.diagnostics)}`);
    assert.deepEqual(compiled.diagnostics, []);
    programs[name] = compiled.program;
  }
  return { services: host.services, programs };
}

/** Compiles the tiles of `files` and runs `thinks` thinks of the brain of `rules`; `typeName` names the type of `$v`. */
function run(
  files: Readonly<Record<string, string>>,
  rules: readonly string[],
  { typeName = "HostVec", hostReader, thinks = 3 }: { typeName?: string; hostReader?: HostReader; thinks?: number } = {}
): Observed {
  const { services, programs } = compileTiles(files, hostReader);
  const { types } = services.runtime;
  const words = new Map<string, IBrainTileDef>();
  const typeOf = new Map<string, TypeId>();
  for (const [name, program] of Object.entries(programs)) {
    registerUserTile(program, services);
    if (program.kind === "conversion") continue;
    const metadata = buildUserTileMetadata(program, (type) => types.resolveByName(type));
    assert.ok(metadata, `tile metadata of ${name}`);
    words.set(name, metadata.actionTile);
    if (program.outputType !== undefined) typeOf.set(name, program.outputType);
    for (const output of metadata.outputTiles) words.set("out", output);
  }
  const typeId = types.resolveByName(typeName) ?? types.resolveByName(`test-project:/shapes.ts::${typeName}`);
  assert.ok(typeId, `the type ${typeName}`);
  typeOf.set("$v", typeId);
  typeOf.set("out", typeId);
  words.set("=", new BrainTileOperatorDef(CoreOpId.Assign, {}, services));
  words.set("+", new BrainTileOperatorDef(CoreOpId.Add, {}, services));

  const variables = new Set<string>();
  const wordOf = (word: string, before: string | undefined): IBrainTileDef => {
    if (word.startsWith(".")) {
      const owner = typeOf.get(before ?? "");
      const field = (types.get(owner ?? "") as StructTypeDef | undefined)?.fields.find((f) => f.name === word.slice(1));
      assert.ok(owner && field, `"${word}" follows a struct that has the field`);
      typeOf.set(word, field.typeId);
      return new BrainTileAccessorDef(owner, field.name, field.typeId);
    }
    const known = words.get(word);
    if (known) return known;
    if (!word.startsWith("$")) return new BrainTileLiteralDef(CoreTypeIds.Number, Number(word), {}, services);
    const name = word.slice(1);
    const tile = new BrainTileVariableDef(mkVariableTileId(name), name, typeOf.get(word) ?? CoreTypeIds.Number, name);
    variables.add(name);
    words.set(word, tile);
    return tile;
  };

  const brainDef = new BrainDef(services);
  const appended = brainDef.appendNewPage();
  assert.ok(appended.success, "expected a page");
  const page = appended.value.page as BrainPageDef;
  rules.forEach((line, index) => {
    const rule = index === 0 ? (page.children().get(0) as BrainRuleDef) : page.appendNewRule();
    let side = rule.do();
    let before: string | undefined;
    for (const word of line.split(" ")) {
      if (word === "WHEN" || word === "DO") {
        side = word === "WHEN" ? rule.when() : rule.do();
      } else {
        __test__appendTile(side, wordOf(word, before) as never);
        before = word;
      }
    }
  });

  let faults = 0;
  const brain = new Brain(brainDef, services);
  brain.initialize(undefined, {
    onFiberFault: () => {
      faults += 1;
    },
  });
  brain.setVariable("own", mkClosedStructValue(kVec, List.from<Value>([mkNumberValue(5), mkNumberValue(2)])));
  brain.setVariable("actor", mkNativeStructValue(kActor, [5, 2, 7]));
  brain.startup();
  for (let i = 1; i <= thinks; i++) brain.think(i * 16);
  const v = brain.getVariable("v");
  return {
    values: Object.fromEntries([...variables].map((name) => [name, jsValueOf(brain.getVariable(name), types)])),
    typeOfV: v !== undefined && isStructValue(v) ? v.typeId : undefined,
    faults,
  };
}

/** The way a value `V` leaves a tile `t` under the type `T`, and the rules that put it into `$v`. */
interface Exit {
  name: string;
  tile: (type: string, ref: string, make: string) => string;
  rules: readonly string[];
  /** Other tiles the rules use. */
  beside?: Readonly<Record<string, (type: string, ref: string) => string>>;
}

const ONE = (): string => `export default Sensor({ name: "one", onExecute(ctx: Context): number { return 1; } });`;
const GIVES_LITERAL = (type: string, ref: string): string =>
  `export default Sensor({ name: "mk", returnType: ${ref}, onExecute(ctx: Context): ${type} { return { x: 1, y: 1 }; } });`;

/** The exits, each written for a type `type` that a config names as `ref`. */
const EXITS: readonly Exit[] = [
  {
    name: "a sensor's `return`",
    tile: (type, ref, make) =>
      `export default Sensor({ name: "t", returnType: ${ref}, onExecute(ctx: Context): ${type} { return ${make}; } });`,
    rules: ["$v = t"],
  },
  {
    name: "a sensor's `return` in a branch",
    tile: (type, ref, make) =>
      `export default Sensor({ name: "t", returnType: ${ref}, onExecute(ctx: Context): ${type} {
  for (let i = 0; i < 3; i++) { if (i === 1) return ${make}; }
  return { x: 0, y: 0 };
} });`,
    rules: ["$v = t"],
  },
  {
    name: "a sensor's expression body",
    tile: (type, ref, make) =>
      `export default Sensor({ name: "t", returnType: ${ref}, onExecute: (ctx: Context): ${type} => ${make} });`,
    rules: ["$v = t"],
  },
  {
    name: "an `async` sensor's `return`",
    tile: (type, ref, make) =>
      `export default Sensor({ name: "t", returnType: ${ref}, async onExecute(ctx: Context): Promise<${type}> { return ${make}; } });`,
    rules: ["$v = t"],
  },
  {
    name: "the `return` of a sensor whose signature allows `undefined`",
    tile: (type, ref, make) =>
      `export default Sensor({ name: "t", returnType: ${ref}, onExecute(ctx: Context): ${type} | undefined { return ${make}; } });`,
    rules: ["$v = t"],
  },
  {
    name: "a shaper's `return`",
    tile: (type, ref, make) =>
      `export default Shaper({ name: "t", input: ${ref}, output: ${ref}, onSignal(ctx: Context, v: ${type}): ${type} { return ${make}; } });`,
    rules: ["$v = mk t"],
    beside: { mk: GIVES_LITERAL },
  },
  {
    name: "a user conversion's `return`",
    tile: (type, ref, make) =>
      `export default Conversion({ from: NumberType, to: ${ref}, cost: 1, convert(n: number): ${type} { return ${make}; } });`,
    rules: ["$v = one"],
    beside: { one: ONE },
  },
  {
    name: "`setOutput`",
    tile: (type, ref, make) =>
      `export default Sensor({ name: "t", outputs: [{ name: "out", type: ${ref} }], onExecute(ctx: Context): boolean {
  const value: ${type} = ${make}; setOutput(ctx, "out", value); return true;
} });`,
    rules: ["WHEN t DO $v = out"],
  },
];

/** Reads the argument it is given, a value another tile gave. */
const READ = (type: string, ref: string, expression = "args.p!.x + 7", above = ""): string =>
  `${above}export default Sensor({ name: "read", args: [param("p", { type: ${ref}, anonymous: true })], onExecute(ctx: Context, args: { p: ${type} | undefined }): number { return ${expression}; } });`;

/** The types a value is handed over under: one the host registers, and one user source declares. */
const DECLARED_TYPES = [
  { name: "a host type", type: "HostVec", ref: '"HostVec"' },
  { name: "a `StructType`", type: "Pos", ref: "Pos" },
] as const;

for (const { name: typeName, type, ref } of DECLARED_TYPES) {
  for (const { name: exit, tile, rules, beside = {} } of EXITS) {
    describe(`${exit}, under ${typeName}`, () => {
      for (const { name, make } of VALUES) {
        // `convert` has no context to read a brain variable with.
        if (exit === "a user conversion's `return`" && make.endsWith("(ctx)")) continue;
        const files = {
          t: tile(type, ref, make),
          ...Object.fromEntries(Object.entries(beside).map(([file, source]) => [file, source(type, ref)])),
        };

        test(`${name}: a rule and another tile read its fields`, () => {
          const observed = run({ ...files, read: READ(type, ref) }, [...rules, "$n = $v .x + 7", "$m = read $v"], {
            typeName: type,
          });
          assert.deepEqual([observed.values.n, observed.values.m, observed.faults], [12, 12, 0]);
        });

        if (type === "HostVec") {
          test(`${name}: a conversion of the host reads it as an operand`, () => {
            for (const hostReader of ["slot", "strict"] as const) {
              const observed = run(files, [...rules, "$n = $v + 7"], { hostReader });
              assert.deepEqual([observed.values.n, observed.faults], [12, 0], hostReader);
            }
          });
        }
      }
    });
  }
}

describe("a sensor's declared type is found from each way it is written", () => {
  const forms = [
    { name: "an annotation alone, of a host type", type: "HostVec", config: "", signature: "HostVec" },
    { name: "an annotation alone, of an interface of another module", type: "Pt", config: "", signature: "Pt" },
    { name: "an annotation alone, of a `StructType` of another module", type: "Pos", config: "", signature: "Pos" },
    { name: "`returnType` alone", type: "HostVec", config: 'returnType: "HostVec",', signature: undefined },
    {
      name: "`returnType` of a host type over another signature",
      type: "HostVec",
      config: 'returnType: "HostVec",',
      signature: "Pt",
    },
    {
      name: "`returnType` of a `StructType` over another signature",
      type: "Pos",
      config: "returnType: Pos,",
      signature: "HostVec",
    },
  ];
  for (const { name, type, config, signature } of forms) {
    test(`${name}: a new value is of the type the tile publishes`, () => {
      const body = `onExecute(ctx: Context)${signature ? `: ${signature}` : ""} { return computed(); }`;
      const observed = run(
        { t: `export default Sensor({ name: "t", ${config} ${body} });` },
        ["$v = t", "$n = t .x + 7"],
        {
          typeName: type,
        }
      );
      assert.deepEqual([observed.values.n, observed.faults], [12, 0]);
      assert.equal(
        observed.typeOfV,
        type === "HostVec" ? kVec : mkTypeId(NativeType.Struct, `test-project:/shapes.ts::${type}`)
      );
    });
  }

  test("`to` of a conversion whose signature is another type", () => {
    const source = `export default Conversion({ from: NumberType, to: "HostVec", cost: 1, convert(n: number): Pt { return computed(); } });`;
    const observed = run({ t: source, one: ONE() }, ["$v = one", "$n = $v .x + 7"]);
    assert.deepEqual([observed.values.n, observed.typeOfV, observed.faults], [12, kVec, 0]);
  });

  test("`returnType` names a type of the tile's module, and the body is a function of another module", () => {
    const observed = run(
      {
        t: `interface Local { x: number; y: number }
export default Sensor({ name: "t", returnType: "Local", onExecute });`,
      },
      ["$n = t .x + 7"]
    );
    assert.deepEqual([observed.values.n, observed.faults], [12, 0]);
  });
});

/** A sensor `t` declared to give a `Pt`, with the classes of `above`. */
const givesPt = (make: string, above = ""): string =>
  `${above}export default Sensor({ name: "t", onExecute(ctx: Context): Pt { return ${make}; } });`;

/** The generated functions of a program that make the value handed over, by the type each makes it for. */
function handOverFunctions(program: UserAuthoredProgram): string[] {
  return program.functions
    .toArray()
    .map(({ name }) => name ?? "")
    .filter((name) => name.startsWith("<hand-over:"));
}

describe("a value handed over under a type user source declares", () => {
  test("instances of two classes with a getter, by turns", () => {
    const above = `class ComputedY { x = 6; get y(): number { return 8; } }
let turn = 0;
function next(): Pt { turn = turn + 1; const a = turn % 2 === 1 ? ((new Computed() as Computed | Pt) as Pt) : ((new ComputedY() as ComputedY | Pt) as Pt); return a; }
`;
    const source = { t: givesPt("next()", above) };
    const rules = ["$v = t", "$n = $v .x", "$m = $v .y"];
    const first = run(source, rules, { typeName: "Pt", thinks: 1 });
    const second = run(source, rules, { typeName: "Pt", thinks: 2 });
    assert.deepEqual([first.values.n, first.values.m, first.faults], [5, 2, 0]);
    assert.deepEqual([second.values.n, second.values.m, second.faults], [6, 8, 0]);
  });

  test("an instance of a class with a setter `x` and no getter: a rule reads nothing, as the tile does", () => {
    const above =
      "class SetOnly { y = 2; set x(v: number) { this.y = v; } }\nfunction made(): Pt { const a: Pt = new SetOnly(); return a; }\n";
    const observed = run({ t: givesPt("made()", above) }, ["$v = t", "$n = $v .x", "$m = $v .y"], { typeName: "Pt" });
    assert.deepEqual([observed.values.n, observed.values.m, observed.faults], [undefined, 2, 0]);
  });

  test("an instance of a class without a getter the type names is handed over as itself", () => {
    const tiles = {
      t: `export default Sensor({ name: "t", returnType: Pos, onExecute(ctx: Context): Pos { return flipped(); } });`,
      read: READ("Pos", "Pos", "(args.p! as unknown) instanceof Flipped ? 1 : 0"),
    };
    const observed = run(tiles, ["$n = read t"], { typeName: "Pos" });
    assert.deepEqual([observed.values.n, observed.faults], [1, 0]);
  });

  test("a program gets a function that makes the new value only for a class with a getter the type names", () => {
    const only = (above: string, make = "new K()"): string[] => {
      const source = `import { Sensor, type Context } from "wendoo";
interface Pt { x: number; y: number }
${above}
export default Sensor({ name: "t", onExecute(ctx: Context): Pt { return ${make}; } });`;
      const host = mkUserSourceHost();
      const program = compileUserSources({ "entry.ts": source }, host).results.get("entry.ts")?.program;
      assert.ok(program);
      return handOverFunctions(program);
    };
    assert.equal(
      only(
        "class K { y = 2; get x(): number { return 5; } }\nfunction made(): Pt { const a: Pt = new K(); return a; }",
        "made()"
      ).length,
      1
    );
    assert.deepEqual(only("class K { y = 2; x = 5; }"), []);
    assert.deepEqual(only("class K { y = 2; x = 5; get w(): number { return 1; } }"), []);
    assert.deepEqual(only("", "{ x: 5, y: 2 }"), []);
  });
});

describe("a value handed over under a class", () => {
  test("the new value is no instance of the class", () => {
    const t = `export default Sensor({ name: "t", onExecute(ctx: Context): Spot { return computed(); } });`;
    const observed = run({ t }, ["$v = t", "$n = $v .x + 7"], { typeName: "Spot" });
    assert.deepEqual([observed.values.n, observed.faults], [12, 0]);
    assert.notEqual(observed.typeOfV, mkTypeId(NativeType.Struct, "test-project:/shapes.ts::Spot"));
  });

  // The constructor of `Other` returns an instance of another class, so `new Other(true)` is no `Other`.
  const forms = [
    { name: "`new`", body: "onExecute(ctx: Context): Other { return new Other(true); }" },
    { name: "`new` in parentheses", body: "onExecute(ctx: Context): Other { return (new Other(true)); }" },
    { name: "`new` behind a cast", body: "onExecute(ctx: Context): Other { return new Other(true) as Other; }" },
    { name: "`new` as an expression body", body: "onExecute: (ctx: Context): Other => new Other(true)" },
  ];
  for (const { name, body } of forms) {
    test(`${name} of a class whose constructor returns another object: a rule reads the object's getter`, () => {
      const observed = run({ t: `export default Sensor({ name: "t", ${body} });` }, ["$v = t", "$n = $v .x + 7"], {
        typeName: "Other",
      });
      assert.deepEqual([observed.values.n, observed.faults], [12, 0]);
    });
  }
});

test("the factory of a `StructType` given an instance with a getter gives a value whose field a rule reads", () => {
  const t = `export default Sensor({ name: "t", returnType: Pos, onExecute(ctx: Context): Pos { return Pos(computed()); } });`;
  const observed = run({ t }, ["$v = t", "$n = $v .x + 7"], { typeName: "Pos" });
  assert.deepEqual([observed.values.n, observed.faults], [12, 0]);
});

describe("the new value keeps the other fields of the original", () => {
  test("a field a getter of the original fills is as the original holds it after the hand-over", () => {
    const tiles = {
      t: `export default Sensor({ name: "t", onExecute(ctx: Context): HostVec { const a: HostVec = new Fills(); return a; } });`,
      read: READ("HostVec", '"HostVec"', "(args.p! as Fills).held"),
    };
    const observed = run(tiles, ["$n = read t"]);
    assert.deepEqual([observed.values.n, observed.faults], [5, 0]);
  });

  for (const { name: typeName, type, ref } of DECLARED_TYPES) {
    test(`another tile reads a field that ${typeName} does not name`, () => {
      const tiles = {
        t: `export default Sensor({ name: "t", returnType: ${ref}, onExecute(ctx: Context): ${type} { return computed(); } });`,
        read: READ(type, ref, "(args.p! as Computed).k"),
      };
      const observed = run(tiles, ["$n = read t"], { typeName: type });
      assert.deepEqual([observed.values.n, observed.faults], [4, 0]);
    });
  }
});

describe("an instance of a class returned with no cast", () => {
  for (const { name: typeName, type, ref } of DECLARED_TYPES) {
    test(`under ${typeName}: a rule and another tile read its getter`, () => {
      const t = `export default Sensor({ name: "t", returnType: ${ref}, onExecute(ctx: Context): ${type} { return new Computed(); } });`;
      const observed = run({ t, read: READ(type, ref) }, ["$v = t", "$n = $v .x + 7", "$m = read $v"], {
        typeName: type,
      });
      assert.deepEqual([observed.values.n, observed.values.m, observed.faults], [12, 12, 0]);
    });
  }

  test("under a host type: a conversion of the host reads it as an operand", () => {
    const t = `export default Sensor({ name: "t", onExecute(ctx: Context): HostVec { return new Computed(); } });`;
    for (const hostReader of ["slot", "strict"] as const) {
      const observed = run({ t }, ["$v = t", "$n = $v + 7"], { hostReader });
      assert.deepEqual([observed.values.n, observed.typeOfV, observed.faults], [12, kVec, 0], hostReader);
    }
  });
});

/**
 * One tile `t` gives an object with a function in a field, or an instance under an
 * interface with a method, and the tile `read` calls it. The program of `read` has
 * functions and a class of its own before the call.
 */
describe("a function that leaves its tile in a value is called by another tile", () => {
  const FILL = `function f1(): number { return 1; } function f2(): number { return f1() + 1; }
class Z { a = 1; m(n: number): number { return -f2(); } go(n: number): number { return -2; } other(n: number): number { return -3; } }
function z(): number { return new Z().m(1); }
`;
  const METHODS = `class M { a = 5; k = 5; m(n: number): number { return n + this.k * 10; } bare(n: number): number { return n + 60; } lacks(n: number): number { return n + this.a; } go(n: number): number { return this.other(n); } other(n: number): number { return n + 900; } }
`;
  const gives = (type: string, make: string, above = METHODS): string =>
    `${above}export default Sensor({ name: "t", onExecute(ctx: Context): ${type} { ${make} } });`;
  const reads = (type: string, use: string): string =>
    `${FILL}export default Sensor({ name: "read", onExecute(ctx: Context): number { const p = (ctx.brain.getVariable("v") as HostVec | ${type}) as ${type}; ${use} } });`;
  const observe = (type: string, t: string, use: string): [value: unknown, faults: number] => {
    const observed = run({ t, read: reads(type, use) }, ["$v = t", "$n = read"], { typeName: type, thinks: 1 });
    return [observed.values.n, observed.faults];
  };

  for (const [title, make, use, expected] of [
    ["a closure", "const f: Fn = (n: number): number => n + 40; return { k: 1, fn: f };", "return p.fn(3);", 43],
    ["a method that reads a field of the value", "return { k: 7, fn: new M().m };", "return p.fn(3);", 73],
    ["a method that reads no this", "return { k: 7, fn: new M().bare };", "return p.fn(3);", 63],
    ["a method that reads a field the value lacks", "return { k: 7, fn: new M().lacks };", "return p.fn(3) ?? -1;", -1],
    [
      "a method called with nothing as this",
      "return { k: 7, fn: new M().m };",
      "const f = p.fn; return f(3) ?? -5;",
      -5,
    ],
  ] as const) {
    test(`in a function field: ${title}`, () => {
      assert.deepEqual(observe("Holder", gives("Holder", make), use), [expected, 0]);
    });
  }

  /**
   * The class has a getter the type names, so the value becomes a new one, which holds
   * what a read of each member gives.
   */
  const HANDED = "class M { get x(): number { return 5; } m(n: number): number { return n + this.x * 10; } }\n";
  test("an instance with a getter and a method the type names", () => {
    const t = gives("Moves", "return new M();", HANDED);
    assert.deepEqual(observe("Moves", t, "return p.m(3) * 100 + p.x;"), [5305, 0]);
  });
  test("an instance with a getter the type names: a field of its own under the method's name is the one held", () => {
    const make = "const o = new M(); o.m = (n: number): number => n + 200; return o;";
    assert.deepEqual(observe("Moves", gives("Moves", make, HANDED), "return p.m(3);"), [203, 0]);
  });

  // A limit: the instance leaves the tile as itself, and the program of `read` does not have its class.
  test("an instance without a getter the type names has no method in a program without its class, and a call faults", () => {
    const above = "class M { x = 5; m(n: number): number { return n + this.x * 10; } }\n";
    const t = gives("Moves", "return new M();", above);
    assert.deepEqual(observe("Moves", t, "return p.m(3);"), [0, 1]);
    assert.deepEqual(observe("Moves", t, "return p.x;"), [5, 0]);
  });
});

/** What a rule, or another tile, does not find in the value a tile gave. */
describe("limits of a value a tile hands out", () => {
  // Under a host type every struct of another type becomes a new value; under a `StructType` an instance with a getter does.
  const lost = [
    { type: "HostVec", ref: '"HostVec"', make: "flipped()", cls: "Flipped" },
    { type: "HostVec", ref: '"HostVec"', make: "computed()", cls: "Computed" },
    { type: "Pos", ref: "Pos", make: "computed()", cls: "Computed" },
  ];
  for (const { type, ref, make, cls } of lost) {
    const t = `export default Sensor({ name: "t", returnType: ${ref}, onExecute(ctx: Context): ${type} { return ${make}; } });`;

    test(`a ${cls} given under ${type} is no instance of the class in another tile that has it`, () => {
      const read = READ(type, ref, `(args.p! as unknown) instanceof ${cls} ? 1 : 0`);
      const observed = run({ t, read }, ["$n = read t"], { typeName: type });
      assert.deepEqual([observed.values.n, observed.faults], [0, 0]);
    });

    test(`a method of a ${cls} given under ${type} is not there in another tile that has the class, and a call faults`, () => {
      const read = READ(type, ref, `(args.p! as ${cls}).three()`);
      const observed = run({ t, read }, ["$n = read t"], { typeName: type, thinks: 1 });
      // A number variable no rule has set holds 0; the method would give 3.
      assert.deepEqual([observed.values.n, observed.faults], [0, 1]);
    });
  }

  for (const make of ["flipped()", "computed()"]) {
    test(`an output holds ${make} as it is at \`setOutput\`, and not what the tile changes after it`, () => {
      const t = `export default Sensor({ name: "t", outputs: [{ name: "out", type: "HostVec" }], onExecute(ctx: Context): boolean {
  const v: HostVec = ${make}; setOutput(ctx, "out", v); v.y = 50; return true;
} });`;
      const observed = run({ t }, ["WHEN t DO $n = out .y"]);
      assert.deepEqual([observed.values.n, observed.faults], [2, 0]);
    });
  }

  test("a field of a hooked original that the type does not name is not there in another tile", () => {
    const tiles = {
      t: `export default Sensor({ name: "t", returnType: "HostVec", onExecute(ctx: Context): HostVec { return actor(ctx); } });`,
      read: READ("HostVec", '"HostVec"', "(args.p! as HostActor).id ?? -1"),
    };
    const observed = run(tiles, ["$n = read t"]);
    assert.deepEqual([observed.values.n, observed.faults], [-1, 0]);
  });

  test("a value cast to a host type it shares no field with is handed over as a value of the type that holds nothing", () => {
    for (const make of ["actor(ctx)", "flipped()"]) {
      const t = `export default Sensor({ name: "t", returnType: "HostFrame", onExecute(ctx: Context): HostFrame { return (${make} as Pt | HostFrame) as HostFrame; } });`;
      const observed = run({ t }, ["$v = t", "$n = $v .inner .x"], { typeName: "HostFrame" });
      assert.equal(observed.typeOfV, mkTypeId(NativeType.Struct, "HostFrame"), make);
      assert.deepEqual([observed.values.n, observed.faults], [undefined, 0], make);
    }
  });

  test("a getter that faults, faults the tile that hands the value over", () => {
    const above = `class Faulty { y = 2; get x(): number { const o = (undefined as Pt | undefined) as Pt; o.x = 1; return 5; } }
function faulty(): HostVec { const a: HostVec = new Faulty(); return a; }
`;
    const t = `${above}export default Sensor({ name: "t", onExecute(ctx: Context): HostVec { return faulty(); } });`;
    const observed = run({ t }, ["$v = t"], { thinks: 1 });
    assert.deepEqual([observed.values.v, observed.faults], [undefined, 1]);
  });

  test("an instance with a getter held inside the value has no such field for a rule", () => {
    const t = `export default Sensor({ name: "t", onExecute(ctx: Context): Box { return { p: computed() }; } });`;
    const observed = run({ t }, ["$n = t .p .x", "$m = t .p .y"]);
    assert.deepEqual([observed.values.n, observed.values.m, observed.faults], [undefined, 2, 0]);
  });

  test("`ctx.brain.setVariable` names no type: another tile gets the instance itself, and a rule finds no field for its getter", () => {
    const tiles = {
      put: `export default Actuator({ name: "put", onExecute(ctx: Context): void { ctx.brain.setVariable("v", computed() as HostVec); } });`,
      read: READ("HostVec", '"HostVec"', "(args.p! as unknown) instanceof Computed ? 1 : 0"),
    };
    const observed = run(tiles, ["put", "$n = read $v", "$m = $v .x"]);
    assert.deepEqual([observed.values.n, observed.values.m, observed.faults], [1, undefined, 0]);
  });

  test("`ctx.rule.setVariable` names no type: the variable holds the instance itself", () => {
    const t = `export default Sensor({ name: "t", onExecute(ctx: Context): number {
  ctx.rule.setVariable("q", computed() as HostVec);
  return (ctx.rule.getVariable("q") as unknown) instanceof Computed ? 1 : 0;
} });`;
    const observed = run({ t }, ["$n = t"]);
    assert.deepEqual([observed.values.n, observed.faults], [1, 0]);
  });
});
