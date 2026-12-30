/**
 * A `Shaper({...})` config: what it compiles to, what reaches its tile, and
 * the problems the compiler reports for it. The read and produce domains
 * follow from `input` and `output` alone: neither is bit to bit, `output`
 * alone bit to value, both value to value (`docs/specs/shapers.md`, "Defining
 * shapers in ts-code"). The entry reads the context at local 0, the signal at
 * local 1 and each declared slot at local `1 + its slot id`, so `numParams` is
 * two plus the number of declared slots. Running compiled shapers in rules is
 * `shaper-run.spec.ts`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import { type BrainServices, CoreCapabilityBits, TilePlacement } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainTileShaperDef } from "@wendoo/core/brain/tiles";
import { ContextTypeIds, CoreTypeIds, mkActionTileId, TRUE_VALUE } from "@wendoo/core/runtime";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { runProgram } from "../testsupport/run-user-source.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile, UserTileProject } from "./compile.js";
import { CompileDiagCode, DescriptorDiagCode, LoweringDiagCode } from "./diag-codes.js";

/** How often `waitHere` was called. */
let waits = 0;

/** Fresh services whose `Context` has the asynchronous host method `waitHere`. */
function mkServices(): BrainServices {
  const services = __test__createBrainServices();
  services.runtime.types.addStructMethods(
    ContextTypeIds.Context,
    List.from([{ name: "waitHere", params: List.empty(), returnTypeId: CoreTypeIds.Void, isAsync: true }])
  );
  const noSlots = { callSpec: { type: "bag" as const, items: [] }, argSlots: List.empty<never>() };
  services.runtime.functions.register(6401, "Context.waitHere", true, { exec: () => void waits++ }, noSlots);
  return services;
}

const services = mkServices();

function compile(source: string) {
  return compileUserTile(source, {
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
    services,
  });
}

/** The codes of `source`'s diagnostics, in order. */
function codesOf(source: string): number[] {
  return compile(source).diagnostics.map((d) => d.code);
}

/** The shaper tile `source` compiles to. */
function shaperTile(source: string): BrainTileShaperDef {
  const compiled = compile(source);
  assert.ok(compiled.program, `diagnostics: ${JSON.stringify(compiled.diagnostics)}`);
  const metadata = buildUserTileMetadata(compiled.program, (name) => services.runtime.types.resolveByName(name));
  assert.ok(metadata, "expected tile metadata");
  assert.ok(metadata.actionTile instanceof BrainTileShaperDef, "expected a shaper tile");
  return metadata.actionTile;
}

const HEADER = `import { Shaper, param, modifier, optional, NumberType, StringType, type Context } from "wendoo";\n`;

describe("a Shaper config compiles to a shaper program", () => {
  test("a body with no annotations and neither input nor output is bit to bit", () => {
    const compiled = compile(`${HEADER}
export default Shaper({
  name: "flip",
  onSignal(ctx, signal) {
    return !signal;
  },
});
`);
    assert.deepStrictEqual(compiled.diagnostics, []);
    const program = compiled.program;
    assert.ok(program, "expected a program");
    assert.equal(program.kind, "shaper");
    assert.equal(program.key, `${TEST_PROJECT_NAMESPACE}:user.shaper.${program.id}`);
    assert.deepStrictEqual(program.shaper, { reads: "bit", produces: "bit" });
    assert.equal(program.outputType, CoreTypeIds.Boolean);
    assert.equal(program.isAsync, false);
    assert.deepStrictEqual(
      program.callDef.argSlots.toArray().map((slot) => [slot.kind, slot.slotId]),
      [["signal", 0]]
    );
    const entry = program.functions.get(program.entryFuncId);
    assert.ok(entry, "expected the entry");
    assert.equal(entry.numParams, 2);
    assert.notEqual(entry.injectCtxTypeIdx, undefined, "the entry receives the context");
  });

  test("output alone is bit to value", () => {
    const compiled = compile(`${HEADER}
export default Shaper({
  name: "as-number",
  output: NumberType,
  onSignal(ctx, signal) {
    return signal ? 1 : 0;
  },
});
`);
    assert.deepStrictEqual(compiled.diagnostics, []);
    assert.deepStrictEqual(compiled.program?.shaper, {
      reads: "bit",
      produces: "value",
      outputType: CoreTypeIds.Number,
    });
    assert.equal(compiled.program?.outputType, CoreTypeIds.Number);
  });

  test("input and output are value to value, and the signal is of the input type", () => {
    const compiled = compile(`${HEADER}
export default Shaper({
  name: "length",
  input: StringType,
  output: NumberType,
  onSignal(ctx, value) {
    return value.length;
  },
});
`);
    assert.deepStrictEqual(compiled.diagnostics, []);
    assert.deepStrictEqual(compiled.program?.shaper, {
      reads: "value",
      inputType: CoreTypeIds.String,
      produces: "value",
      outputType: CoreTypeIds.Number,
    });
  });

  test("an async onSignal makes the shaper asynchronous", () => {
    const compiled = compile(`${HEADER}
export default Shaper({
  name: "later",
  async onSignal(ctx: Context, signal: boolean): Promise<boolean> {
    await ctx.waitHere();
    return signal;
  },
});
`);
    assert.deepStrictEqual(compiled.diagnostics, []);
    assert.equal(compiled.program?.isAsync, true);
  });

  test("a synchronous onSignal calling an asynchronous API starts it and reports nothing", () => {
    const { diagnostics, program } = compile(`${HEADER}
export default Shaper({
  name: "sync-wait",
  onSignal(ctx: Context, signal: boolean): boolean {
    ctx.waitHere();
    return signal;
  },
});
`);
    assert.deepStrictEqual(diagnostics, []);
    assert.ok(program, "expected a program");
    waits = 0;
    const outcome = runProgram(program, { host: { services, ambient: "" }, args: [TRUE_VALUE] });
    assert.deepEqual([outcome, waits], [{ kind: "value", value: TRUE_VALUE }, 1]);
  });

  test("an expression-bodied arrow onSignal compiles", () => {
    const compiled = compile(`${HEADER}
export default Shaper({ name: "flip-arrow", onSignal: (ctx, signal) => !signal });
`);
    assert.deepStrictEqual(compiled.diagnostics, []);
    assert.equal(compiled.program?.functions.get(compiled.program.entryFuncId)?.numParams, 2);
  });

  test("hand-annotated args compile, and the declared slots follow the signal slot", () => {
    const compiled = compile(`${HEADER}
export default Shaper({
  name: "nudge",
  input: NumberType,
  output: NumberType,
  args: [optional(param("n", { type: NumberType, anonymous: true })), param("by", { type: NumberType })],
  onSignal(ctx: Context, value: number, args: { n?: number; by?: number }): number {
    return value + (args.n ?? 0) + (args.by ?? 0);
  },
});
`);
    assert.deepStrictEqual(compiled.diagnostics, []);
    const program = compiled.program;
    assert.ok(program, "expected a program");
    assert.deepStrictEqual(
      program.callDef.argSlots.toArray().map((slot) => [slot.kind, slot.slotId]),
      [
        ["signal", 0],
        ["declared", 1],
        ["declared", 2],
      ]
    );
    assert.equal(program.functions.get(program.entryFuncId)?.numParams, 4);
    const entryDebug = program.debugMetadata?.functions.find((fn) => fn.compiledFuncId === program.entryFuncId);
    assert.deepStrictEqual(
      entryDebug?.locals
        .filter((local) => local.storageKind === "parameter")
        .map((local) => [local.name, local.slotIndex]),
      [
        ["ctx", 0],
        ["value", 1],
        ["n", 2],
        ["by", 3],
      ]
    );
  });
});

describe("a compiled shaper's tile", () => {
  test("is a shaper tile of area shaper carrying its user identity and the user-tile capability", () => {
    const compiled = compile(`${HEADER}
export default Shaper({
  name: "flip",
  onSignal(ctx, signal) {
    return !signal;
  },
});
`);
    const program = compiled.program;
    assert.ok(program, "expected a program");
    const tile = shaperTile(`${HEADER}
export default Shaper({
  id: ${JSON.stringify(program.id)},
  name: "flip",
  onSignal(ctx, signal) {
    return !signal;
  },
});
`);
    assert.equal(tile.tileId, mkActionTileId("shaper", program.key));
    assert.deepStrictEqual(tile.userIdentity, { namespace: TEST_PROJECT_NAMESPACE, actionId: program.id });
    assert.equal(tile.capabilities().get(CoreCapabilityBits.UserTile), 1);
    assert.deepStrictEqual(tile.signature, { reads: "bit", produces: "bit" });
  });

  test("a bit producer stands on a WHEN side, a value producer on either side", () => {
    const bit = shaperTile(`${HEADER}
export default Shaper({ name: "flip", onSignal(ctx, signal) { return !signal; } });
`);
    const value = shaperTile(`${HEADER}
export default Shaper({ name: "count", output: NumberType, onSignal(ctx, signal) { return 1; } });
`);
    assert.equal(bit.placement, TilePlacement.WhenSide);
    assert.equal(value.placement, TilePlacement.EitherSide);
  });

  test("canRepeat true reaches the tile; absent, the tile does not repeat", () => {
    const repeating = shaperTile(`${HEADER}
export default Shaper({ name: "again", canRepeat: true, onSignal(ctx, signal) { return signal; } });
`);
    const plain = shaperTile(`${HEADER}
export default Shaper({ name: "once-only", onSignal(ctx, signal) { return signal; } });
`);
    assert.equal(repeating.canRepeat, true);
    assert.equal(plain.canRepeat, false);
  });

  test("a declared consumesWhenResult reaches the tile", () => {
    const tile = shaperTile(`${HEADER}
export default Shaper({ name: "reader", consumesWhenResult: NumberType, onSignal(ctx, signal) { return signal; } });
`);
    assert.equal(tile.consumesWhenResult(), CoreTypeIds.Number);
  });
});

describe("the problems a Shaper config can have", () => {
  test("input with no output", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({ name: "half", input: NumberType, onSignal(ctx, value) { return true; } });
`),
      [DescriptorDiagCode.ShaperInputWithoutOutput]
    );
  });

  test("a signal parameter annotated number on a shaper with no input", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({ name: "wrong-read", onSignal(ctx: Context, signal: number): boolean { return true; } });
`),
      [CompileDiagCode.ShaperSignalTypeMismatch]
    );
  });

  test("an unannotated signal against an input named by a string, which types nothing", () => {
    // A type name string gives TypeScript no type to infer `signal` from, so
    // it is the default boolean; the compiler reports it against the input.
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({ name: "by-name", input: "number", output: "number", onSignal(ctx, value) { return 1; } });
`),
      [CompileDiagCode.ShaperSignalTypeMismatch]
    );
  });

  test("an input named by a string with a signal annotated of that type compiles", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({
  name: "by-name-annotated",
  input: "number",
  output: "number",
  onSignal(ctx: Context, value: number): number { return value; },
});
`),
      []
    );
  });

  test("a shaper with no output returning a number", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({ name: "wrong-bit", onSignal(ctx: Context, signal: boolean): number { return 1; } });
`),
      [CompileDiagCode.ShaperReturnTypeMismatch]
    );
  });

  test("a return of another type than an output named by a string", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({
  name: "wrong-value",
  input: "number",
  output: "string",
  onSignal(ctx: Context, value: number): number { return value; },
});
`),
      [CompileDiagCode.ShaperReturnTypeMismatch]
    );
  });

  test("a value producer may return undefined beside its output type", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({
  name: "positive",
  input: NumberType,
  output: NumberType,
  onSignal(ctx: Context, value: number): number | undefined { return value > 0 ? value : undefined; },
});
`),
      []
    );
  });

  test("a bit producer returning undefined, beside boolean or alone", () => {
    // A bit producer's return reaches the next bit shaper's `signal`, typed
    // boolean, so it is judged as written.
    for (const body of [
      "onSignal(ctx: Context, signal: boolean): boolean | undefined { return signal ? true : undefined; }",
      "onSignal(ctx, signal) { return undefined; }",
    ]) {
      assert.deepStrictEqual(
        codesOf(`${HEADER}
export default Shaper({ name: "maybe-bit", ${body} });
`),
        [CompileDiagCode.ShaperReturnTypeMismatch],
        body
      );
    }
  });

  // A body that returns no value is of TypeScript's `void`, which no shaper
  // produces. A bit producer's declaration types its return by what the body
  // returns, so the compiler reports it; a value producer's `output` token
  // types its return, so TypeScript does.
  const noReturnBodies: { shape: string; config: string; code: number }[] = [
    {
      shape: "a bit producer",
      config: "onSignal(ctx, signal) { const x = 1; }",
      code: CompileDiagCode.ShaperReturnTypeMismatch,
    },
    {
      shape: "an async bit producer",
      config: "async onSignal(ctx: Context, signal: boolean) { await ctx.waitHere(); }",
      code: CompileDiagCode.ShaperReturnTypeMismatch,
    },
    {
      shape: "a value producer",
      config: "output: NumberType, onSignal(ctx, signal) { const x = 1; }",
      code: CompileDiagCode.TypeScriptError,
    },
  ];
  for (const { shape, config, code } of noReturnBodies) {
    test(`a body with no return statement on ${shape} is reported`, () => {
      assert.deepStrictEqual(
        codesOf(`${HEADER}
export default Shaper({ name: "no-return", ${config} });
`),
        [code]
      );
    });
  }

  test("a value producer whose body returns only undefined compiles", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({ name: "never", output: NumberType, onSignal(ctx, signal) { return undefined; } });
`),
      []
    );
  });

  test("an onSignal returning a Promise without async", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
async function later(ctx: Context): Promise<boolean> {
  await ctx.waitHere();
  return true;
}

export default Shaper({
  name: "promise-sync",
  onSignal(ctx: Context, signal: boolean): Promise<boolean> {
    return later(ctx);
  },
});
`),
      [CompileDiagCode.ShaperPromiseWithoutAsync]
    );
  });

  test("an onSignal returning a union holding a Promise without async", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
async function later(ctx: Context): Promise<boolean> {
  await ctx.waitHere();
  return true;
}

export default Shaper({
  name: "promise-union",
  onSignal(ctx: Context, signal: boolean): boolean | Promise<boolean> {
    return signal ? true : later(ctx);
  },
});
`),
      [CompileDiagCode.ShaperPromiseWithoutAsync]
    );
  });

  test("an async onSignal is judged by what its Promise resolves to", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({
  name: "async-count",
  output: NumberType,
  async onSignal(ctx: Context, signal: boolean): Promise<number> {
    await ctx.waitHere();
    return 1;
  },
});
`),
      []
    );
  });

  test("a missing onSignal", () => {
    // TypeScript reports the missing member too.
    const codes = codesOf(`${HEADER}
export default Shaper({ name: "no-body" });
`);
    assert.ok(codes.includes(DescriptorDiagCode.OnExecuteRequired), `codes: ${codes}`);
  });

  test("an onSignal that is not a function", () => {
    const codes = codesOf(`${HEADER}
export default Shaper({ name: "not-a-body", onSignal: 5 });
`);
    assert.ok(codes.includes(DescriptorDiagCode.OnExecuteMustBeFunction), `codes: ${codes}`);
  });

  test("a destructured parameter", () => {
    const diagnostics = compile(`${HEADER}
export default Shaper({
  name: "destructured",
  args: [param("by", { type: NumberType })],
  onSignal(ctx: Context, signal: boolean, { by }: { by?: number }): boolean { return signal; },
});
`).diagnostics;
    expectDiagnostic(diagnostics, LoweringDiagCode.DestructuringInOnExecuteNotSupported);
  });

  test("canRepeat that is not a boolean literal", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
const yes = 1 > 0;
export default Shaper({ name: "maybe", canRepeat: yes, onSignal(ctx, signal) { return signal; } });
`),
      [DescriptorDiagCode.CanRepeatMustBeBoolean]
    );
  });

  test("an input or output that is neither a type name nor a reference", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({ name: "paren", output: ("number"), onSignal(ctx, signal) { return 1; } });
`),
      [DescriptorDiagCode.ShaperTypeMustBeNameOrRef]
    );
  });

  test("an input or output that names no known type", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({
  name: "unknown",
  output: "no-such-type",
  onSignal(ctx: Context, signal: boolean): number { return 1; },
});
`),
      [CompileDiagCode.UnresolvedTypeReference]
    );
  });

  // `any`, `void`, the nil type and a list of `any` (`AnyList`) are
  // refused at the member: no `onSignal` signature reads or returns a value
  // of one, so the body check could only report its own signature.
  const unusableTypes: { member: "input" | "output"; type: string }[] = [
    { member: "input", type: "any" },
    { member: "input", type: "void" },
    { member: "input", type: "nil" },
    { member: "input", type: "AnyList" },
    { member: "output", type: "any" },
    { member: "output", type: "void" },
    { member: "output", type: "nil" },
    { member: "output", type: "AnyList" },
  ];
  for (const { member, type } of unusableTypes) {
    test(`an ${member} naming ${type}`, () => {
      const config =
        member === "input"
          ? `input: "${type}", output: NumberType, onSignal(ctx, value) { return 1; }`
          : `output: "${type}", onSignal(ctx, signal) { return undefined; }`;
      assert.deepStrictEqual(
        codesOf(`${HEADER}
export default Shaper({ name: "unusable", ${config} });
`),
        [CompileDiagCode.ShaperTypeUnusable]
      );
    });
  }

  test("a signal annotated against a token input is a TypeScript error", () => {
    assert.deepStrictEqual(
      codesOf(`${HEADER}
export default Shaper({
  name: "token-mismatch",
  input: NumberType,
  output: NumberType,
  onSignal(ctx: Context, value: string): number { return 1; },
});
`),
      [CompileDiagCode.TypeScriptError]
    );
  });
});

describe("a sensor-only member or onExecute on a Shaper config", () => {
  // Each is a TypeScript error from the declaration. The file
  // contributes the shaper's tile definition, which none of these reaches.
  const members: { member: string; text: string }[] = [
    { member: "headOnly", text: "headOnly: true," },
    { member: "presenceGated", text: "presenceGated: true," },
    { member: "outputs", text: `outputs: [{ name: "level", type: NumberType }],` },
    { member: "returnType", text: "returnType: NumberType," },
    { member: "onExecute", text: "onExecute(ctx: Context): boolean { return true; }," },
  ];
  for (const { member, text } of members) {
    test(`${member} is a TypeScript error, and the definition is the bit-to-bit shaper's alone`, () => {
      const compiled = compile(`${HEADER}
export default Shaper({
  id: "shaper-with-${member}",
  name: "extra",
  ${text}
  onSignal(ctx: Context, signal: boolean): boolean { return signal; },
});
`);
      assert.deepStrictEqual(
        compiled.diagnostics.map((d) => d.code),
        [CompileDiagCode.TypeScriptError]
      );
      const definition = compiled.definition;
      assert.ok(definition, "expected the tile definition");
      assert.equal(definition.kind, "shaper");
      assert.deepStrictEqual(definition.shaper, { reads: "bit", produces: "bit" });
      assert.equal(definition.headOnly, undefined);
      assert.equal(definition.presenceGated, undefined);
      assert.equal(definition.outputs, undefined);
      assert.equal(definition.outputType, CoreTypeIds.Boolean);
    });
  }
});

describe("a shaper file with a TypeScript error", () => {
  const good = `${HEADER}
export default Shaper({
  id: "kept-shaper",
  name: "kept",
  input: NumberType,
  output: NumberType,
  onSignal(ctx, value) {
    return value + 1;
  },
});
`;
  const broken = good.replace("return value + 1;", 'const oops: number = "text";\n    return value + oops;');

  test("keeps running its last good program", () => {
    const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
    project.setFiles(new Map([["kept.ts", good]]));
    const first = project.compileAll().results.get("kept.ts")?.program;
    assert.ok(first, "expected the first program");
    project.setFiles(new Map([["kept.ts", broken]]));
    const second = project.compileAll();
    assert.ok((second.tsErrors.get("kept.ts") ?? []).length > 0, "the edit is a TypeScript error");
    assert.equal(second.results.get("kept.ts")?.program, first);
  });

  test("with no good program yet, contributes its tile definition", () => {
    const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
    project.setFiles(new Map([["kept.ts", broken]]));
    const result = project.compileAll().results.get("kept.ts");
    assert.equal(result?.program, undefined);
    assert.deepStrictEqual(result?.definition?.shaper, {
      reads: "value",
      inputType: CoreTypeIds.Number,
      produces: "value",
      outputType: CoreTypeIds.Number,
    });
    assert.equal(result?.definition?.callDef.argSlots.get(0)?.kind, "signal");
  });

  test("with no good program yet, its tile definition carries canRepeat and consumesWhenResult", () => {
    const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
    project.setFiles(
      new Map([
        [
          "kept.ts",
          broken.replace('name: "kept",', 'name: "kept",\n  canRepeat: true,\n  consumesWhenResult: NumberType,'),
        ],
      ])
    );
    const definition = project.compileAll().results.get("kept.ts")?.definition;
    assert.ok(definition, "expected the tile definition");
    assert.equal(definition.canRepeat, true);
    assert.equal(definition.consumesWhenResult, CoreTypeIds.Number);
  });
});

describe("a shaper's last good program", () => {
  const MOOD = `export enum Mood {
  Calm,
  Cross,
}
`;
  // The body never reads its signal, so the input type stands only on the
  // shaper's signature.
  const SHAPE = `import { Shaper, NumberType } from "wendoo";
import { Mood } from "./mood";

export default Shaper({
  id: "mood-input-shaper",
  name: "mood input",
  input: Mood,
  output: NumberType,
  onSignal(ctx, value: Mood) {
    return 1;
  },
});
`;

  test("is not kept when its input type does not resolve", () => {
    const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
    project.setFiles(
      new Map([
        ["mood.ts", MOOD],
        ["shape.ts", SHAPE],
      ])
    );
    assert.ok(project.compileAll().results.get("shape.ts")?.program, "expected the first program");
    // The host clears the user types between two passes, so the pass removes
    // no Mood to register again for the blocked shaper's last good program.
    services.runtime.types.removeUserTypes();
    project.updateFile("shape.ts", `${SHAPE}\nconst bad: number = "s";\n`);
    const result = project.compileAll().results.get("shape.ts");
    assert.equal(result?.program, undefined);
  });
});
