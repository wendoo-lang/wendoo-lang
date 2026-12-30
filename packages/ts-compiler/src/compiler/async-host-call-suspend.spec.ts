import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List, type ReadonlyList } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import type { ExecutionContext } from "@wendoo/core/runtime";
import { type AsyncHandle, ContextTypeIds, CoreTypeIds, extractStringValue, type Value } from "@wendoo/core/runtime";
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";
import { LoweringDiagCode } from "./diag-codes.js";
import type { CompileDiagnostic, UserAuthoredProgram } from "./types.js";

let services: BrainServices;

/** The texts `scrollText` was called with, in order. */
const scrolled: string[] = [];

function compile(source: string) {
  const ambientSource = buildAmbientDeclarations(services.runtime.types);
  return compileUserTile(source, {
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
    services,
  });
}

/** Returns the source text spanned by a diagnostic whose range is on a single line. */
function spannedText(source: string, diag: CompileDiagnostic): string {
  const line = source.split("\n")[diag.line! - 1];
  return line.slice(diag.column! - 1, diag.endColumn! - 1);
}

/**
 * What `scrollText` is called with in each step of a brain whose page 0 is the one rule
 * `DO [the actuator of program]`: the start of the brain with a first think, and the
 * change to an empty page 1 with a second.
 */
function runSteps(program: UserAuthoredProgram | undefined): string[][] {
  assert.ok(program, "expected a program");
  registerUserTile(program, services);
  const metadata = buildUserTileMetadata(program, (name) => services.runtime.types.resolveByName(name));
  assert.ok(metadata, "expected tile metadata");
  const brainDef = new BrainDef(services);
  const page = brainDef.appendNewPage();
  assert.ok(page.success && brainDef.appendNewPage().success, "expected two pages");
  const rule = (page.value.page as BrainPageDef).children().get(0) as BrainRuleDef;
  __test__appendTile(rule.do(), metadata.actionTile as never);
  const brain = brainDef.compile();
  brain.initialize();
  scrolled.length = 0;
  brain.startup();
  brain.think(1000);
  const first = scrolled.splice(0);
  brain.requestPageChange(1);
  brain.think(2000);
  return [first, scrolled.splice(0)];
}

describe("a call of an async host function, by the body it is in", () => {
  before(() => {
    services = __test__createBrainServices();

    const { types, functions } = services.runtime;

    const hasScrollText = (() => {
      const def = types.get(ContextTypeIds.Context);
      const methods = def && "methods" in def ? (def as { methods?: List<{ name: string }> }).methods : undefined;
      return methods?.some((m) => m.name === "scrollText") ?? false;
    })();
    if (!hasScrollText) {
      types.addStructMethods(
        ContextTypeIds.Context,
        List.from([
          {
            name: "scrollText",
            params: List.from([{ name: "text", typeId: CoreTypeIds.String }]),
            returnTypeId: CoreTypeIds.Void,
            isAsync: true,
          },
        ])
      );
    }

    if (!functions.get("Context.scrollText")) {
      functions.register(
        6201,
        "Context.scrollText",
        true,
        {
          exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>, _handle: AsyncHandle) => {
            scrolled.push(extractStringValue(args.get(1))!);
          },
        },
        { callSpec: { type: "bag", items: [] }, argSlots: List.empty<never>() }
      );
    }
  });

  test("synchronous onExecute calling an async host fn compiles clean and starts it", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "sync-scroll",
  onExecute(ctx: Context): void {
    ctx.scrollText("hi");
  },
});
`;
    const result = compile(source);
    assert.deepStrictEqual(result.diagnostics, []);
    assert.deepEqual(runSteps(result.program), [["hi"], []]);
  });

  test("async onExecute awaiting an async host fn is diagnostic-free", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "async-scroll",
  async onExecute(ctx: Context): Promise<void> {
    await ctx.scrollText("hi");
  },
});
`;
    const result = compile(source);
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
  });

  test("onPageEntered calling an async host fn compiles clean and starts it", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "page-entered-scroll",
  onPageEntered(ctx: Context): void {
    ctx.scrollText("hi");
  },
  onExecute(ctx: Context): void {},
});
`;
    const result = compile(source);
    assert.deepStrictEqual(result.diagnostics, []);
    assert.deepEqual(runSteps(result.program), [["hi"], []]);
  });

  test("onPageExited calling an async host fn compiles clean and starts it", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "page-exited-scroll",
  onPageExited(ctx: Context): void {
    ctx.scrollText("hi");
  },
  onExecute(ctx: Context): void {},
});
`;
    const result = compile(source);
    assert.deepStrictEqual(result.diagnostics, []);
    assert.deepEqual(runSteps(result.program), [[], ["hi"]]);
  });

  // An `onExecute` can return a promise, so the arrow returns the value of its body and does not drop it.
  test("onExecute written as an arrow without braces, whose body is the call, is refused", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({ name: "arrow-scroll", onExecute: (ctx: Context) => ctx.scrollText("hi") });
`;
    const { diagnostics } = compile(source);
    const diag = expectDiagnostic(diagnostics, LoweringDiagCode.AsyncResultUsedWithoutAwait);
    assert.equal(spannedText(source, diag), `ctx.scrollText("hi")`);
  });

  test("`.then` on an async result is rejected even in an async body", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "then-scroll",
  async onExecute(ctx: Context): Promise<void> {
    ctx.scrollText("hi").then(() => {});
  },
});
`;
    const result = compile(source);
    const diag = expectDiagnostic(result.diagnostics, LoweringDiagCode.UnsupportedAsyncResultMethod);
    assert.equal(spannedText(source, diag), `ctx.scrollText("hi").then(() => {})`);
    assert.equal(diag.severity, "error");
    assert.equal(result.diagnostics.length, 1);
  });

  test("`.catch` on an async result is rejected", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "catch-scroll",
  async onExecute(ctx: Context): Promise<void> {
    ctx.scrollText("hi").catch(() => {});
  },
});
`;
    const result = compile(source);
    const diag = expectDiagnostic(result.diagnostics, LoweringDiagCode.UnsupportedAsyncResultMethod);
    assert.equal(diag.severity, "error");
    assert.equal(spannedText(source, diag), `ctx.scrollText("hi").catch(() => {})`);
  });

  test("a discarded async call in an async body warns but still compiles", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "floating-scroll",
  async onExecute(ctx: Context): Promise<void> {
    ctx.scrollText("hi");
  },
});
`;
    const result = compile(source);
    const diag = expectDiagnostic(result.diagnostics, LoweringDiagCode.UnawaitedAsyncCall);
    assert.equal(diag.severity, "warning");
    assert.equal(spannedText(source, diag), `ctx.scrollText("hi")`);
    assert.ok(result.program, "warning must not suppress the program");
  });

  test("awaiting the async call clears the discarded-result warning", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "awaited-scroll",
  async onExecute(ctx: Context): Promise<void> {
    await ctx.scrollText("hi");
  },
});
`;
    const result = compile(source);
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);
  });
});
