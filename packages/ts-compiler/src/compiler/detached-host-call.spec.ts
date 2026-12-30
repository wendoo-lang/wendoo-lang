/**
 * The place an asynchronous host call stands in decides what it does, past any
 * `( )`, `!` or `as` around it. Where its value is dropped it starts the host
 * function and does not wait for it, in every body: it compiles to
 * `HOST_CALL_DETACHED`, which keeps no handle ("Detached host calls" in
 * `docs/specs/contracts/vm-contract.md`). These places drop a value: a whole
 * statement; the initializer and the incrementor of a `for`; the body of an arrow
 * without braces that is expected to return `void`; and the right operand of `&&`,
 * `||` or `??` and each branch of `?:`, where that whole expression is in such a
 * place. As the operand of `await` the call is waited for, and is refused in a body
 * the runtime never lets wait. In any other place it is refused.
 *
 * `Beeper` is a host struct type user code can build, with the asynchronous
 * methods `beep(tag)`, which gives a number, and `pick(tag)`, which gives a member
 * of the host's enum `Hue`, and the synchronous method `mark(tag)`. The context has
 * the same three. Each logs its name and its tag, as `beep 1`. A handle that an
 * asynchronous one is given is settled only by `runAwaiting`, so in `run` a body
 * that waited for a `beep` would not log the `mark` below it.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List, type ReadonlyList } from "@wendoo/core";
import { type BrainServices, mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices, __test__liveHandleCount } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileOperatorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  type AsyncHandle,
  ContextTypeIds,
  CoreTypeIds,
  type ExecutionContext,
  extractNumberValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  Op,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";
import { LoweringDiagCode } from "./diag-codes.js";
import type { CompileDiagnostic, UserAuthoredProgram } from "./types.js";

/** Services whose host functions write `log`, and the handles the asynchronous ones were given. */
interface Rig {
  services: BrainServices;
  log: string[];
  given: AsyncHandle[];
}

function mkRig(): Rig {
  const services = __test__createBrainServices();
  const log: string[] = [];
  const { types, functions } = services.runtime;
  const given: AsyncHandle[] = [];
  types.addEnumType("Hue", {
    atomId: 1025,
    symbols: List.from([
      { key: "red", label: "red", value: "r" },
      { key: "blue", label: "blue", value: "b" },
    ]),
    defaultKey: "red",
  });
  const tag = List.from([{ name: "tag", typeId: CoreTypeIds.Number }]);
  const methods = List.from([
    { name: "beep", params: tag, returnTypeId: CoreTypeIds.Number, isAsync: true },
    { name: "pick", params: tag, returnTypeId: mkTypeId(NativeType.Enum, "Hue"), isAsync: true },
    { name: "mark", params: tag, returnTypeId: CoreTypeIds.Void, isAsync: false },
  ]);
  types.addStructMethods(ContextTypeIds.Context, methods);
  types.addStructType("Beeper", {
    atomId: 1024,
    fields: List.from([{ name: "id", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
    methods,
  });
  const noSlots = { callSpec: { type: "bag" as const, items: [] }, argSlots: List.empty<never>() };
  const logCall = (name: string, args: ReadonlyList<Value>) => {
    log.push(`${name} ${extractNumberValue(args.get(1))}`);
  };
  const start = (name: string) => (_ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle) => {
    logCall(name, args);
    given.push(handle);
  };
  const mark = (_ctx: ExecutionContext, args: ReadonlyList<Value>) => {
    logCall("mark", args);
    return VOID_VALUE;
  };
  for (const [index, owner] of ["Context", "Beeper"].entries()) {
    functions.register(6251 + index * 3, `${owner}.beep`, true, { exec: start("beep") }, noSlots);
    functions.register(6252 + index * 3, `${owner}.pick`, true, { exec: start("pick") }, noSlots);
    functions.register(6253 + index * 3, `${owner}.mark`, false, { exec: mark }, noSlots);
  }
  return { services, log, given };
}

function compile({ services }: Rig, source: string) {
  return compileUserTile(source, {
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
    services,
  });
}

/** Compiles `source`, which reports the codes `expected`, and registers it. */
function register(rig: Rig, source: string, expected: readonly number[] = []): UserAuthoredProgram {
  const { program, diagnostics } = compile(rig, source);
  assert.deepEqual(
    diagnostics.map(({ code }) => code),
    expected,
    JSON.stringify(diagnostics)
  );
  assert.ok(program, "expected a program");
  registerUserTile(program, rig.services);
  return program;
}

function tileOf(rig: Rig, program: UserAuthoredProgram) {
  const metadata = buildUserTileMetadata(program, (name) => rig.services.runtime.types.resolveByName(name));
  assert.ok(metadata, "expected tile metadata");
  return metadata.actionTile;
}

/** The host calls of `program` that start an asynchronous function, by opcode. */
function asyncCallsOf(program: UserAuthoredProgram): { detached: number; waiting: number } {
  const ops = program.functions.toArray().flatMap((fn) => fn.code.toArray().map(({ op }) => op));
  return {
    detached: ops.filter((op) => op === Op.HOST_CALL_DETACHED).length,
    waiting: ops.filter((op) => op === Op.HOST_CALL_ASYNC).length,
  };
}

const HEADER = 'import { Actuator, Hue, param, System, type Beeper, type Context } from "wendoo";\n';

/** An actuator of the config members `members`, below the module-level text `above`. */
function actuator(members: string, above = ""): string {
  return `${HEADER}${above}\nexport default Actuator({ name: "under test", ${members} });\n`;
}

/** An actuator whose plain, or `async`, `onExecute` is `body`. */
function withBody(body: string, isAsync = false, above = ""): string {
  const head = isAsync ? "async onExecute(ctx: Context): Promise<void>" : "onExecute(ctx: Context): void";
  return actuator(`${head} { ${body} }`, above);
}

/** A class with a method named as the host's, beside which a call of `beep` tests the class of its receiver. */
const BESIDE = "class K { beep(tag: number): number { return tag; } }";

/** `make(is)` gives a beeper, `box(is)` a box that holds one, and `full(is)` one whose field is never nothing; each gives nothing where `is` is false. */
const MAKE = `interface Box { b?: Beeper }
interface Full { b: Beeper }
function make(is: boolean): Beeper | undefined { const b = { id: 1 } as Beeper; return is ? b : undefined; }
function box(is: boolean): Box | undefined { return is ? { b: make(true) } : undefined; }
function full(is: boolean): Full | undefined { return is ? { b: { id: 1 } as Beeper } : undefined; }`;

/**
 * Runs two thinks of a brain whose page 0 is the one rule `DO [source's actuator]`,
 * changes to the empty page 1, and runs a third. Returns what each logged, the
 * start of the brain with the first, and the handles the brain holds at the end.
 */
function run(source: string, expected: readonly number[] = []): { thinks: string[][]; handles: number } {
  const rig = mkRig();
  const program = register(rig, source, expected);
  assert.equal(asyncCallsOf(program).waiting, 0, "no call of the program allocates a handle");

  const brainDef = new BrainDef(rig.services);
  const pages = [brainDef.appendNewPage(), brainDef.appendNewPage()].map((appended) => {
    assert.ok(appended.success, "expected a page");
    return appended.value.page as BrainPageDef;
  });
  __test__appendTile((pages[0]!.children().get(0) as BrainRuleDef).do(), tileOf(rig, program) as never);

  const brain = brainDef.compile();
  brain.initialize();
  brain.startup();
  const thinks: string[][] = [];
  for (const time of [1000, 2000, 3000]) {
    if (time === 3000) brain.requestPageChange(1);
    brain.think(time);
    thinks.push(rig.log.splice(0));
  }
  return { thinks, handles: __test__liveHandleCount(brain) };
}

/**
 * Runs three thinks of a brain that is the one rule `DO [source's actuator]`, whose
 * `onExecute` is `async`, and returns what each logged. After each think every handle
 * given is settled with the number 7. The body starts in the second think, and one
 * that waits there goes on in the third.
 */
function runAwaiting(source: string): string[][] {
  const rig = mkRig();
  const program = register(rig, source);
  const brainDef = new BrainDef(rig.services);
  const appended = brainDef.appendNewPage();
  assert.ok(appended.success, "expected a page");
  const rule = (appended.value.page as BrainPageDef).children().get(0) as BrainRuleDef;
  __test__appendTile(rule.do(), tileOf(rig, program) as never);
  const brain = brainDef.compile();
  brain.initialize();
  brain.startup();
  return [1000, 2000, 3000].map((time) => {
    brain.think(time);
    for (const handle of rig.given.splice(0)) handle.resolve(mkNumberValue(7));
    return rig.log.splice(0);
  });
}

const EMPTY_BODY = "onExecute(ctx: Context): void {}";
const BEEPER = "const b = { id: 1 } as Beeper;";

describe("a discarded asynchronous host call starts the host function, and the body goes on", () => {
  /** Each case: the source, and what each of the three thinks of `run` logs. */
  const CASES: Readonly<Record<string, readonly [source: string, thinks: string[][]]>> = {
    "in a plain `onExecute`": [withBody("ctx.beep(1); ctx.mark(2);"), [["beep 1", "mark 2"], ["beep 1", "mark 2"], []]],
    "in `onPageEntered`": [
      actuator(`onPageEntered(ctx: Context): void { ctx.beep(1); ctx.mark(2); }, ${EMPTY_BODY}`),
      [["beep 1", "mark 2"], [], []],
    ],
    "in an `onPageEntered` declared `async`, which is not told to wait": [
      actuator(`async onPageEntered(ctx: Context): Promise<void> { ctx.beep(1); ctx.mark(2); }, ${EMPTY_BODY}`),
      [["beep 1", "mark 2"], [], []],
    ],
    "in `onPageExited`": [
      actuator(`onPageExited(ctx: Context): void { ctx.beep(1); ctx.mark(2); }, ${EMPTY_BODY}`),
      [[], [], ["beep 1", "mark 2"]],
    ],
    "in module-level code": [actuator(EMPTY_BODY, `${BEEPER} b.beep(1); b.mark(2);`), [["beep 1", "mark 2"], [], []]],
    "in a helper function": [
      withBody("help(ctx, 1); ctx.mark(2);", false, "function help(c: Context, n: number): void { c.beep(n); }"),
      [["beep 1", "mark 2"], ["beep 1", "mark 2"], []],
    ],
    "in a closure": [
      withBody("[1, 3].forEach((n) => { ctx.beep(n); }); ctx.mark(2);"),
      [["beep 1", "beep 3", "mark 2"], ["beep 1", "beep 3", "mark 2"], []],
    ],
    "in a method, a constructor and a setter of a class": [
      withBody(
        "const k = new K(ctx); k.go(ctx); k.tag = 5; ctx.mark(2);",
        false,
        `class K { c: Context; constructor(c: Context) { this.c = c; c.beep(3); } go(c: Context): void { c.beep(4); }
          get tag(): number { return 0; } set tag(n: number) { this.c.beep(n); } }`
      ),
      [["beep 3", "beep 4", "beep 5", "mark 2"], ["beep 3", "beep 4", "beep 5", "mark 2"], []],
    ],
    "in a branch, a loop and a `switch`": [
      withBody(
        "if (ctx.time > 0) ctx.beep(1); for (let i = 2; i < 4; i++) ctx.beep(i); switch (1) { case 1: ctx.beep(4); break; } ctx.mark(5);"
      ),
      [["beep 1", "beep 2", "beep 3", "beep 4", "mark 5"], ["beep 1", "beep 2", "beep 3", "beep 4", "mark 5"], []],
    ],
    "behind `( )`, `!` and `as`": [
      withBody("(ctx.beep(1)); ctx.beep(2)!; (ctx.beep(3) as unknown); ctx.mark(4);"),
      [["beep 1", "beep 2", "beep 3", "mark 4"], ["beep 1", "beep 2", "beep 3", "mark 4"], []],
    ],
  };
  for (const [title, [source, thinks]] of Object.entries(CASES)) {
    test(title, () => {
      assert.deepEqual(run(source), { thinks, handles: 0 });
    });
  }

  test("in a System's `init`, `think` and method", () => {
    const system = `const Sys = System({
      name: "sys",
      state: { n: 0 },
      init(ctx: Context) { ctx.beep(1); ctx.mark(2); },
      think(ctx: Context) { ctx.beep(3); ctx.mark(4); },
      poke(ctx: Context) { ctx.beep(5); ctx.mark(6); },
    });`;
    const { thinks, handles } = run(withBody("Sys.poke(ctx);", false, system));
    const logged = thinks.map((lines) => [...lines].sort());
    assert.deepEqual(logged, [
      ["beep 1", "beep 3", "beep 5", "mark 2", "mark 4", "mark 6"],
      ["beep 3", "beep 5", "mark 4", "mark 6"],
      ["beep 3", "mark 4"],
    ]);
    assert.equal(handles, 0);
  });

  test("in the `convert` of a conversion", () => {
    const rig = mkRig();
    register(
      rig,
      `import { BufferType, Conversion, NumberType, type Beeper } from "wendoo";
export default Conversion({
  id: "convbeeps0000001",
  from: NumberType,
  to: BufferType,
  cost: 2,
  convert(value: number): Buffer { ${BEEPER} b.beep(value); b.mark(value + 1); return Buffer.from([value]); },
});
`
    );
    const reader = register(
      rig,
      `import { param, Sensor, type Context } from "wendoo";
export default Sensor({
  name: "first byte",
  args: [param("bytes", { type: "buffer", anonymous: true })],
  onExecute(ctx: Context, args: { bytes: Buffer | undefined }): number { return args.bytes!.get(0); },
});
`
    );
    const brainDef = new BrainDef(rig.services);
    const appended = brainDef.appendNewPage();
    assert.ok(appended.success, "expected a page");
    const rule = (appended.value.page as BrainPageDef).children().get(0) as BrainRuleDef;
    const variable = new BrainTileVariableDef(mkVariableTileId("byte"), "byte", CoreTypeIds.Number, "byte");
    for (const tile of [
      variable,
      new BrainTileOperatorDef("assign", {}, rig.services),
      tileOf(rig, reader),
      new BrainTileLiteralDef(CoreTypeIds.Number, 7, {}, rig.services),
    ]) {
      __test__appendTile(rule.do(), tile as never);
    }
    const brain = brainDef.compile();
    brain.initialize();
    brain.startup();
    brain.think(1000);
    assert.deepEqual(rig.log, ["beep 7", "mark 8"]);
    assert.equal(extractNumberValue(brain.getVariable(variable.varName)), 7);
    assert.equal(__test__liveHandleCount(brain), 0);
  });

  // The body runs in a fiber of its own, from the think after the one that dispatches it.
  test("in an `async onExecute`, with the warning, and holds no handle", () => {
    const source = withBody("ctx.beep(1); ctx.mark(2);", true);
    assert.deepEqual(run(source, [LoweringDiagCode.UnawaitedAsyncCall]), {
      thinks: [[], ["beep 1", "mark 2"], []],
      handles: 0,
    });
  });
});

describe("a discarded call behind a cast that converts its value starts the host function, and the next statement runs", () => {
  // The cast from `Hue` to `string` tests the value of the call for a member of the enum.
  const pick = (object: string): string => `((${object}.pick(1) as Hue | Promise<Hue>) as Hue as string);`;
  const BOTH = ["pick 1", "mark 2"];

  test("in a plain `onExecute`", () => {
    assert.deepEqual(run(withBody(`${pick("ctx")} ctx.mark(2);`)), { thinks: [BOTH, BOTH, []], handles: 0 });
  });

  test("in an `async onExecute`", () => {
    const source = withBody(`${pick("ctx")} ctx.mark(2);`, true);
    assert.deepEqual(run(source, [LoweringDiagCode.UnawaitedAsyncCall]), { thinks: [[], BOTH, []], handles: 0 });
  });

  test("in a helper called inside an expression, whose other operand is kept", () => {
    const above = `function help(c: Context): number { ${pick("c")} c.mark(2); return 1; }`;
    const logged = [...BOTH, "mark 11"];
    assert.deepEqual(run(withBody("ctx.mark(10 + help(ctx));", false, above)), {
      thinks: [logged, logged, []],
      handles: 0,
    });
  });

  test("in module-level code", () => {
    const source = actuator(EMPTY_BODY, `${BEEPER} ${pick("b")} b.mark(2);`);
    assert.deepEqual(run(source), { thinks: [BOTH, [], []], handles: 0 });
  });
});

describe("a nil that is pushed and dropped at once", () => {
  test("is not emitted after a discarded call", () => {
    const program = register(mkRig(), withBody("ctx.beep(1);"));
    const ops = program.functions
      .get(program.entryFuncId)!
      .code.toArray()
      .map(({ op }) => op);
    assert.equal(ops.includes(Op.POP), false);
    assert.equal(ops.filter((op) => op === Op.HOST_CALL_DETACHED).length, 1);
  });

  test("is emitted for the statement `undefined;`, where the debugger can stop", () => {
    const program = register(mkRig(), withBody("undefined;"));
    const code = program.functions.get(program.entryFuncId)!.code.toArray();
    const pop = code.findIndex(({ op }) => op === Op.POP);
    assert.ok(pop > 0, "the statement has its two instructions");
    const debug = program.debugMetadata!.functions.find((fn) => fn.compiledFuncId === program.entryFuncId)!;
    assert.equal(debug.spans[debug.pcToSpanIndex[pop - 1]!]!.isStatementBoundary, true);
  });
});

describe("the warning on a discarded call is given where `await` is legal", () => {
  /** Each case: an actuator, and whether the call in it is warned about. */
  const CASES: Readonly<Record<string, readonly [source: string, isWarned: boolean]>> = {
    "an `async` helper function": [
      withBody("", false, "async function f(c: Context): Promise<void> { c.beep(1); }"),
      true,
    ],
    "a plain helper function": [withBody("", false, "function f(c: Context): void { c.beep(1); }"), false],
    "an `async` closure in a plain `onExecute`": [withBody("const f = async () => { ctx.beep(1); };"), true],
    "a plain closure in an `async onExecute`": [withBody("const f = () => { ctx.beep(1); };", true), false],
    "the end of a `?.` chain in an `async onExecute`": [
      withBody("const c = ctx as Context | undefined; c?.beep(1);", true),
      true,
    ],
    "an `async onExecute`, beside a class with a method of the name": [withBody("ctx.beep(1);", true, BESIDE), true],
    "an `async think` of a System, which never waits": [
      withBody(
        "",
        false,
        'const Sys = System({ name: "sys", state: { n: 0 }, async think(ctx: Context) { ctx.beep(1); } });'
      ),
      false,
    ],
  };
  for (const [title, [source, isWarned]] of Object.entries(CASES)) {
    test(title, () => {
      const { program, diagnostics } = compile(mkRig(), source);
      assert.deepEqual(
        diagnostics.map(({ code, severity }) => [code, severity]),
        isWarned ? [[LoweringDiagCode.UnawaitedAsyncCall, "warning"]] : []
      );
      assert.ok(program, "expected a program");
      assert.deepEqual(asyncCallsOf(program), { detached: 1, waiting: 0 });
    });
  }
});

describe("a discarded call at the end of a `?.` chain starts when its receiver is present", () => {
  const CASES: Readonly<Record<string, readonly [body: string, started: string[]]>> = {
    "a receiver that is present": ["make(true)?.beep(1); ctx.mark(2);", ["beep 1", "mark 2"]],
    "a receiver that is absent": ["make(false)?.beep(1); ctx.mark(2);", ["mark 2"]],
    "a present root further up the chain": ["box(true)?.b!.beep(1); ctx.mark(2);", ["beep 1", "mark 2"]],
    "an absent root further up the chain": ["box(false)?.b!.beep(1); ctx.mark(2);", ["mark 2"]],
    "two links, the first absent": ["box(false)?.b?.beep(1); ctx.mark(2);", ["mark 2"]],
    "a chain behind `( )` and `!`": ["(make(true)?.beep(1))!; ctx.mark(2);", ["beep 1", "mark 2"]],
  };
  for (const [title, [body, started]] of Object.entries(CASES)) {
    for (const [beside, above] of [
      ["", MAKE],
      [", beside a class with a method of the name", `${MAKE}\n${BESIDE}`],
    ] as const) {
      test(`${title}${beside}`, () => {
        assert.deepEqual(run(withBody(body, false, above)), { thinks: [started, started, []], handles: 0 });
      });
    }
  }

  test("an argument is not evaluated where the receiver is absent", () => {
    const above = `${MAKE}\nfunction tag(c: Context): number { c.mark(9); return 1; }`;
    const { thinks } = run(withBody("make(false)?.beep(tag(ctx)); make(true)?.beep(tag(ctx));", false, above));
    assert.deepEqual(thinks[0], ["mark 9", "beep 1"]);
  });
});

describe("an awaited call at the end of a `?.` chain is waited for where its receiver is present", () => {
  const PRESENT = [[], ["beep 1"], ["mark 7"]];
  /** The body does not wait. The rule dispatches it again in the third think, to start in the fourth. */
  const ABSENT = [[], ["mark 8"], []];
  const CASES: Readonly<Record<string, readonly [chain: string, thinks: string[][]]>> = {
    "`a?.f()`, present": ["make(true)?.beep(1)", PRESENT],
    "`a?.f()`, absent": ["make(false)?.beep(1)", ABSENT],
    "`a?.b.f()`, present": ["full(true)?.b.beep(1)", PRESENT],
    "`a?.b.f()`, absent": ["full(false)?.b.beep(1)", ABSENT],
    "`a?.b!.f()`, present": ["box(true)?.b!.beep(1)", PRESENT],
    "`a?.b!.f()`, absent": ["box(false)?.b!.beep(1)", ABSENT],
    "an argument, with the receiver absent": ["make(false)?.beep(tag(ctx))", ABSENT],
  };
  const ABOVE = `${MAKE}\nfunction tag(c: Context): number { c.mark(9); return 1; }`;
  for (const [title, [chain, thinks]] of Object.entries(CASES)) {
    for (const [beside, above] of [
      ["", ABOVE],
      [", beside a class with a method of the name", `${ABOVE}\n${BESIDE}`],
    ] as const) {
      test(`${title}${beside}`, () => {
        assert.deepEqual(runAwaiting(withBody(`ctx.mark((await ${chain}) ?? 8);`, true, above)), thinks);
      });
    }
  }
});

test("a discarded call beside a class with a method of the name starts the host function, or calls the method", () => {
  const above = `let calls = 0; class K { id = 2; beep(tag: number): number { calls += 1; return tag; } mark(tag: number): void {} }`;
  const body = `${BEEPER} b.beep(1); const k = (new K() as K | Beeper) as Beeper; k.beep(3); ctx.mark(calls); calls = 0;`;
  assert.deepEqual(run(withBody(body, false, above)), {
    thinks: [["beep 1", "mark 1"], ["beep 1", "mark 1"], []],
    handles: 0,
  });
});

/** The text `diagnostic` spans in `source`, on one line. */
function spanned(source: string, diagnostic: CompileDiagnostic): string {
  return source.split("\n")[diagnostic.line! - 1]!.slice(diagnostic.column! - 1, diagnostic.endColumn! - 1);
}

describe("a call whose value an expression drops starts the host function when the expression reaches it", () => {
  const ABOVE =
    "function yes(c: Context): boolean { return c.time > 0; } function maybe(is: boolean): number | undefined { return is ? 1 : undefined; }";
  /** Each case: a body, how many calls of `beep` it holds, and what a run of it logs. */
  const CASES: Readonly<Record<string, readonly [body: string, calls: number, logged: string[]]>> = {
    "the right side of `&&`, reached": ["yes(ctx) && ctx.beep(1);", 1, ["beep 1"]],
    "the right side of `&&`, not reached": ["!yes(ctx) && ctx.beep(1);", 1, []],
    "the right side of `||`, reached": ["!yes(ctx) || ctx.beep(1);", 1, ["beep 1"]],
    "the right side of `||`, not reached": ["yes(ctx) || ctx.beep(1);", 1, []],
    "the right side of `??`, reached": ["maybe(false) ?? ctx.beep(1);", 1, ["beep 1"]],
    "the right side of `??`, not reached": ["maybe(true) ?? ctx.beep(1);", 1, []],
    "the first branch of `?:`": ["yes(ctx) ? ctx.beep(1) : ctx.beep(2);", 2, ["beep 1"]],
    "the second branch of `?:`": ["!yes(ctx) ? ctx.beep(1) : ctx.beep(2);", 2, ["beep 2"]],
    "`?:` inside `&&`, the first branch": ["yes(ctx) && (yes(ctx) ? ctx.beep(1) : ctx.beep(2));", 2, ["beep 1"]],
    "`?:` inside `&&`, the second branch": ["yes(ctx) && (!yes(ctx) ? ctx.beep(1) : ctx.beep(2));", 2, ["beep 2"]],
    "`?:` inside `&&`, not reached": ["!yes(ctx) && (yes(ctx) ? ctx.beep(1) : ctx.beep(2));", 2, []],
    "the initializer and the incrementor of a `for`": [
      "let i = 0; for (ctx.beep(1); i < 2; ctx.beep(2)) { i += 1; ctx.mark(i); }",
      2,
      ["beep 1", "mark 1", "beep 2", "mark 2", "beep 2"],
    ],
    "`&&` in the incrementor of a `for`": ["let i = 0; for (; i < 2; i > 1 && ctx.beep(i)) { i += 1; }", 1, ["beep 2"]],
  };
  for (const [title, [body, calls, logged]] of Object.entries(CASES)) {
    const all = [...logged, "mark 9"];
    test(`${title}, in a plain body`, () => {
      assert.deepEqual(run(withBody(`${body} ctx.mark(9);`, false, ABOVE)), { thinks: [all, all, []], handles: 0 });
    });

    test(`${title}, in an \`async\` body, with the warning`, () => {
      const warnings = Array(calls).fill(LoweringDiagCode.UnawaitedAsyncCall);
      assert.deepEqual(run(withBody(`${body} ctx.mark(9);`, true, ABOVE), warnings), {
        thinks: [[], all, []],
        handles: 0,
      });
    });
  }

  /** Each case: a body with an arrow without braces that is expected to return `void`. */
  const ARROWS: Readonly<Record<string, readonly [body: string, logged: string[]]>> = {
    "the callback of `forEach`": ["[1, 2].forEach((x) => ctx.beep(x));", ["beep 1", "beep 2"]],
    "`&&` in the callback of `forEach`": ["[1, 2].forEach((x) => x > 1 && ctx.beep(x));", ["beep 2"]],
    "an arrow assigned to a variable of a type that returns `void`": [
      "let h: () => void = () => {}; h = () => ctx.beep(1); h();",
      ["beep 1"],
    ],
    "an arrow of a type that returns `void`": ["const f: () => void = () => ctx.beep(1); f();", ["beep 1"]],
  };
  for (const [title, [body, logged]] of Object.entries(ARROWS)) {
    // The arrow is not `async`, so an `await` in it is no TypeScript and nothing warns.
    for (const isAsync of [false, true]) {
      test(`${title}, in ${isAsync ? "an `async`" : "a plain"} body`, () => {
        const all = [...logged, "mark 9"];
        assert.deepEqual(run(withBody(`${body} ctx.mark(9);`, isAsync)), {
          thinks: [isAsync ? [] : all, all, []],
          handles: 0,
        });
      });
    }
  }

  test("an `async` arrow of a type that returns `void`, with the warning", () => {
    const source = withBody("const f: () => void = async () => ctx.beep(1); f(); ctx.mark(9);");
    assert.deepEqual(run(source, [LoweringDiagCode.UnawaitedAsyncCall]).thinks[0], ["beep 1", "mark 9"]);
  });
});

describe("a use of the result without `await` is refused", () => {
  const ABOVE = "function take(p: unknown): void {} let stored: unknown;";
  /** Bodies that use the value of `ctx.beep(1)` with no `await`. */
  const USES: Readonly<Record<string, string>> = {
    "a variable's initializer": "const p = ctx.beep(1);",
    "an assignment": "let p: unknown; p = ctx.beep(1);",
    "a store to a module variable": "stored = ctx.beep(1);",
    "an argument": "take(ctx.beep(1));",
    "a condition of `if`": "if (ctx.beep(1) as unknown) { ctx.mark(2); }",
    "a condition of `?:`": "const n = (ctx.beep(1) as unknown) ? 1 : 2;",
    "a condition of `?:` whose value is dropped": "(ctx.beep(1) as unknown) ? ctx.mark(1) : ctx.mark(2);",
    "the left side of `&&`": "(ctx.beep(1) as unknown) && ctx.mark(2);",
    "a stored branch of `?:`": "const p = ctx.time > 0 ? ctx.beep(1) : undefined;",
    "the stored right side of `&&`": "const p = ctx.time > 0 && ctx.beep(1);",
    "the condition of a `for`": "for (; ctx.beep(1) as unknown; ) {}",
    "the `return` of a closure": "const f = () => { return ctx.beep(1); };",
    "the callback of a list method that tests its value": "[1].some((n) => ctx.beep(1) as unknown);",
    "the body of an arrow of no given type": "const g = () => ctx.beep(1);",
    "behind `( )` and `!`": "const p = (ctx.beep(1))!;",
  };
  for (const [title, body] of Object.entries(USES)) {
    for (const isAsync of [false, true]) {
      test(`${title}, in ${isAsync ? "an `async`" : "a plain"} body`, () => {
        const source = withBody(body, isAsync, ABOVE);
        const { program, diagnostics } = compile(mkRig(), source);
        const diagnostic = expectDiagnostic(diagnostics, LoweringDiagCode.AsyncResultUsedWithoutAwait);
        assert.equal(spanned(source, diagnostic), "ctx.beep(1)");
        assert.equal(diagnostic.severity, "error");
        assert.equal(program, undefined);
      });
    }
  }

  // The value of `h = arrow` is the arrow under its own type, `() => Promise<number>`, and not under that of `h`.
  for (const [title, use] of [
    ["stored", "const q = (h = () => ctx.beep(1)); const r: unknown = q(); if (r) ctx.mark(1); else ctx.mark(0);"],
    ["passed on", "take(h = () => ctx.beep(1));"],
  ] as const) {
    test(`an arrow whose assignment to a type that returns \`void\` is itself ${title}`, () => {
      const above = "function take(f: () => Promise<number>): void {}";
      const { program, diagnostics } = compile(mkRig(), withBody(`let h: () => void = () => {}; ${use}`, false, above));
      expectDiagnostic(diagnostics, LoweringDiagCode.AsyncResultUsedWithoutAwait);
      assert.equal(diagnostics.length, 1, JSON.stringify(diagnostics));
      assert.equal(program, undefined);
    });
  }

  // No list type holds promises, so the call of `map` is refused before its callback is lowered.
  test("the callback of `map` is refused with the code of a list whose type is unknown", () => {
    for (const isAsync of [false, true]) {
      const { program, diagnostics } = compile(mkRig(), withBody("[1].map((n) => ctx.beep(1));", isAsync));
      expectDiagnostic(diagnostics, LoweringDiagCode.CannotDetermineMapResultListType);
      assert.equal(program, undefined);
    }
  });

  test("beside a class with a method of the name", () => {
    const source = withBody("const p = ctx.beep(1);", false, BESIDE);
    const { diagnostics } = compile(mkRig(), source);
    const diagnostic = expectDiagnostic(diagnostics, LoweringDiagCode.AsyncResultUsedWithoutAwait);
    assert.equal(spanned(source, diagnostic), "ctx.beep(1)");
    assert.equal(diagnostics.length, 1);
  });

  test("in a page handler", () => {
    const source = actuator(`onPageEntered(ctx: Context): void { const p = ctx.beep(1); }, ${EMPTY_BODY}`);
    const { diagnostics } = compile(mkRig(), source);
    expectDiagnostic(diagnostics, LoweringDiagCode.AsyncResultUsedWithoutAwait);
    assert.equal(diagnostics.length, 1);
  });

  test("the `return` of an `async onExecute`", () => {
    const source = `import { Sensor, type Context } from "wendoo";
export default Sensor({ name: "s", async onExecute(ctx: Context): Promise<number> { return ctx.beep(1); } });
`;
    expectDiagnostic(compile(mkRig(), source).diagnostics, LoweringDiagCode.AsyncResultUsedWithoutAwait);
  });

  test("a call at the end of a `?.` chain", () => {
    const source = withBody("const c: Context | undefined = ctx; const p = c?.beep(1);", true);
    expectDiagnostic(compile(mkRig(), source).diagnostics, LoweringDiagCode.AsyncResultUsedWithoutAwait);
  });

  test("`.then` and `.catch`, in a plain body, have a code of their own", () => {
    for (const call of ["ctx.beep(1).then(() => {});", "ctx.beep(1).catch(() => {});"]) {
      const { diagnostics } = compile(mkRig(), withBody(call));
      expectDiagnostic(diagnostics, LoweringDiagCode.UnsupportedAsyncResultMethod);
      assert.equal(diagnostics.length, 1, call);
    }
  });
});

describe("`await` in a body that never waits is refused at the `await`", () => {
  const SOURCES: Readonly<Record<string, string>> = {
    "an `async onPageEntered`": actuator(
      `async onPageEntered(ctx: Context): Promise<void> { await ctx.beep(1); }, ${EMPTY_BODY}`
    ),
    "an `async onPageExited`": actuator(
      `async onPageExited(ctx: Context): Promise<void> { await ctx.beep(1); }, ${EMPTY_BODY}`
    ),
    "an `async onPageEntered`, beside a class with a method of the name": actuator(
      `async onPageEntered(ctx: Context): Promise<void> { await ctx.beep(1); }, ${EMPTY_BODY}`,
      BESIDE
    ),
    "an `async onPageEntered`, at the end of a `?.` chain": actuator(
      `async onPageEntered(ctx: Context): Promise<void> { const c = ctx as Context | undefined; await c?.beep(1); }, ${EMPTY_BODY}`
    ),
    "an `async think` of a System": withBody(
      "",
      false,
      'const Sys = System({ name: "sys", state: { n: 0 }, async think(ctx: Context) { await ctx.beep(1); } });'
    ),
  };
  for (const [title, source] of Object.entries(SOURCES)) {
    test(title, () => {
      const { program, diagnostics } = compile(mkRig(), source);
      const diagnostic = expectDiagnostic(diagnostics, LoweringDiagCode.AwaitInBodyThatCannotWait);
      assert.match(spanned(source, diagnostic), /^await (ctx\.|c\?\.)beep\(1\)$/);
      assert.equal(diagnostics.length, 1, JSON.stringify(diagnostics));
      assert.equal(program, undefined);
    });
  }
});
