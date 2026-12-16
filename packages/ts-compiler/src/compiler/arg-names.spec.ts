/**
 * Names in an action's `args`. Every named `choice()` of an action has a name
 * no other choice of it has, and every `param()` and `modifier()` of an action
 * is read through an `args` property of its own: the last dot-separated
 * segment of a param's name or a modifier's id (`argPropertyName`;
 * `parameter.count` is `args.count`). Descriptor extraction walks the `args`
 * tree in source order, at every depth, and reports each repeat on the first
 * argument, the name or id, of the repeating declaration: `DuplicateChoiceName`
 * for a choice, `DuplicateArgName` for a param or modifier, whatever their
 * types and whether or not they are anonymous. A choice's name and an
 * argument's name never clash: a choice is not read through `args`.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";
import { DescriptorDiagCode } from "./diag-codes.js";
import { type ProjectCompileResult, UserTileProject } from "./project.js";
import type { CompileDiagnostic } from "./types.js";

let services: BrainServices;

/** The source of an actuator `id` whose `args` array holds `args`. */
function actuator(id: string, args: string): string {
  return `import { Actuator, type Context, choice, conditional, modifier, optional, param, repeated, seq } from "wendoo";

export default Actuator({
  id: "${id}",
  name: "${id}",
  args: [
    ${args}
  ],
  onExecute(ctx: Context, args: Record<string, unknown>): void {},
});
`;
}

/** The 1-based line and column of the `occurrence`-th (1-based) `needle` in `source`. */
function positionOf(source: string, needle: string, occurrence: number): { line: number; column: number } {
  let at = -1;
  for (let k = 0; k < occurrence; k++) {
    at = source.indexOf(needle, at + 1);
    assert.ok(at >= 0, `occurrence ${occurrence} of ${needle}`);
  }
  const before = source.slice(0, at).split("\n");
  return { line: before.length, column: before[before.length - 1].length + 1 };
}

/** The code and start position of each diagnostic. */
const placed = (diagnostics: readonly CompileDiagnostic[]) =>
  diagnostics.map((d) => ({ code: d.code, line: d.line, column: d.column }));

/** The source and the diagnostics of `args` compiled as one actuator. */
function compileArgs(args: string): { source: string; diagnostics: readonly CompileDiagnostic[] } {
  const source = actuator("names", args);
  return {
    source,
    diagnostics: compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services }).diagnostics,
  };
}

/** Assert that `args` compiles to exactly `code` at each listed occurrence of `needle`. */
function assertRepeats(args: string, code: DescriptorDiagCode, needle: string, occurrences: readonly number[]): void {
  const { source, diagnostics } = compileArgs(args);
  assert.deepEqual(
    placed(diagnostics),
    occurrences.map((occurrence) => ({ code, ...positionOf(source, needle, occurrence) }))
  );
}

describe("a choice name repeated in one action", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("the second choice of a name is reported at its name", () => {
    assertRepeats(
      `optional(choice("speed", modifier("slow", { label: "slow" }), modifier("fast", { label: "fast" }))),
    optional(choice("speed", modifier("left", { label: "left" }), modifier("right", { label: "right" })))`,
      DescriptorDiagCode.DuplicateChoiceName,
      `"speed"`,
      [2]
    );
  });

  test("a repeat at another depth is reported, inside a seq and inside the first choice's own option", () => {
    assertRepeats(
      `choice("mode", modifier("a", { label: "a" }), seq(modifier("b", { label: "b" }), choice("mode", modifier("c", { label: "c" }), modifier("d", { label: "d" })))),
    optional(seq(modifier("e", { label: "e" }), choice("mode", modifier("f", { label: "f" }), modifier("g", { label: "g" }))))`,
      DescriptorDiagCode.DuplicateChoiceName,
      `"mode"`,
      [2, 3]
    );
  });

  test("three choices of one name give two diagnostics, at the second and the third", () => {
    assertRepeats(
      `optional(choice("pace", modifier("a", { label: "a" }), modifier("b", { label: "b" }))),
    optional(choice("pace", modifier("c", { label: "c" }), modifier("d", { label: "d" }))),
    optional(choice("pace", modifier("e", { label: "e" }), modifier("f", { label: "f" })))`,
      DescriptorDiagCode.DuplicateChoiceName,
      `"pace"`,
      [2, 3]
    );
  });
});

describe("an args property repeated in one action", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("a second param of the same name and type is reported at its name", () => {
    assertRepeats(
      `param("x", { type: "number" }),
    param("x", { type: "number" })`,
      DescriptorDiagCode.DuplicateArgName,
      `"x"`,
      [2]
    );
  });

  test("one param name in two options of a choice, each after its own modifier, is reported", () => {
    assertRepeats(
      `choice(seq(modifier("a", { label: "a" }), param("x", { type: "number" })), seq(modifier("b", { label: "b" }), param("x", { type: "number" })))`,
      DescriptorDiagCode.DuplicateArgName,
      `"x"`,
      [2]
    );
  });

  test("a repeat inside optional, repeated and conditional branches is reported", () => {
    const args = `optional(choice("c", modifier("fast", { label: "fast" }), modifier("calm", { label: "calm" }))),
    optional(repeated(modifier("fast", { label: "fast" }))),
    optional(conditional("c", param("n", { type: "number" }), param("n", { type: "number" })))`;
    const { source, diagnostics } = compileArgs(args);
    assert.deepEqual(placed(diagnostics), [
      { code: DescriptorDiagCode.DuplicateArgName, ...positionOf(source, `"fast", {`, 2) },
      { code: DescriptorDiagCode.DuplicateArgName, ...positionOf(source, `"n"`, 2) },
    ]);
  });

  test("three params of one name give two diagnostics, at the second and the third", () => {
    assertRepeats(
      `param("x", { type: "number" }),
    optional(param("x", { type: "number" })),
    optional(seq(modifier("m", { label: "m" }), param("x", { type: "number" })))`,
      DescriptorDiagCode.DuplicateArgName,
      `"x"`,
      [2, 3]
    );
  });

  test("one param name with two types is reported", () => {
    assertRepeats(
      `choice(param("x", { type: "number" }), param("x", { type: "string" }))`,
      DescriptorDiagCode.DuplicateArgName,
      `"x"`,
      [2]
    );
  });

  test("two anonymous params of one name are reported", () => {
    assertRepeats(
      `optional(choice(param("v", { type: "number", anonymous: true }), param("v", { type: "string", anonymous: true })))`,
      DescriptorDiagCode.DuplicateArgName,
      `"v"`,
      [2]
    );
  });

  test("two shared modifiers whose ids end in the same segment are reported at the second id", () => {
    const args = `optional(choice(modifier("modifier.turn.left", { label: "left" }), modifier("modifier.turn.right", { label: "right" }))),
    optional(modifier("modifier.direction.left", { label: "left" }))`;
    const { source, diagnostics } = compileArgs(args);
    assert.deepEqual(placed(diagnostics), [
      { code: DescriptorDiagCode.DuplicateArgName, ...positionOf(source, `"modifier.direction.left"`, 1) },
    ]);
  });

  test("a shared param and a param named by its last segment are reported at the second", () => {
    assertRepeats(
      `optional(param("parameter.speed", { type: "number" })),
    optional(param("speed", { type: "number" }))`,
      DescriptorDiagCode.DuplicateArgName,
      `"speed"`,
      [1]
    );
  });

  test("a shared param and a shared modifier whose last segments match are reported at the second", () => {
    assertRepeats(
      `optional(param("parameter.speed", { type: "number" })),
    optional(modifier("modifier.speed", { label: "speed" }))`,
      DescriptorDiagCode.DuplicateArgName,
      `"modifier.speed"`,
      [1]
    );
  });

  test("a param and a modifier of one name are reported at the second", () => {
    assertRepeats(
      `optional(modifier("fast", { label: "fast" })),
    optional(param("fast", { type: "number" }))`,
      DescriptorDiagCode.DuplicateArgName,
      `"fast", {`,
      [2]
    );
  });
});

describe("names that do not clash", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("a choice named as a param of the same action compiles", () => {
    const { diagnostics } = compileArgs(
      `optional(choice("speed", modifier("slow", { label: "slow" }), modifier("fast", { label: "fast" }))),
    optional(param("speed", { type: "number" }))`
    );
    assert.deepEqual(placed(diagnostics), []);
  });

  test("names that differ only in case compile", () => {
    const { diagnostics } = compileArgs(
      `optional(choice("mode", modifier("a", { label: "a" }), modifier("b", { label: "b" }))),
    optional(choice("Mode", modifier("c", { label: "c" }), modifier("d", { label: "d" }))),
    optional(param("x", { type: "number" })),
    optional(param("X", { type: "number" })),
    optional(modifier("Fast", { label: "Fast" })),
    optional(modifier("fast", { label: "fast" }))`
    );
    assert.deepEqual(placed(diagnostics), []);
  });

  test("the same names in two actions of one project compile", () => {
    const args = `optional(choice("speed", modifier("slow", { label: "slow" }), modifier("fast", { label: "fast" }))),
    optional(param("x", { type: "number" }))`;
    const result = compileProject({ "one.ts": actuator("one", args), "two.ts": actuator("two", args) });
    for (const file of ["one.ts", "two.ts"]) {
      assert.ok(result.results.get(file)?.program, file);
      assert.deepEqual(errorCodes(result, file), [], file);
    }
  });
});

/** `files` set on `project`, a new project unless one is given, and compiled with `compileAll`. */
function compileProject(files: Record<string, string>, project = newProject()) {
  project.setFiles(new Map(Object.entries(files)));
  return project.compileAll();
}

/** A project of the test namespace over `services`, with the ambient declarations of its types. */
function newProject(): UserTileProject {
  return new UserTileProject({
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: buildAmbientDeclarations(services.runtime.types) }],
    services,
  });
}

/** The codes of every diagnostic `file` has in `result`, TypeScript's included. */
function errorCodes(result: ProjectCompileResult, file: string): number[] {
  return [...(result.tsErrors.get(file) ?? []), ...(result.results.get(file)?.diagnostics ?? [])].map((d) => d.code);
}

describe("a project holding an action that repeats a name", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  const good = actuator("good", `optional(param("x", { type: "number" }))`);
  const fixed = actuator(
    "bad",
    `optional(choice("speed", modifier("slow", { label: "slow" }), modifier("fast", { label: "fast" }))),
    optional(choice("turn", modifier("left", { label: "left" }), modifier("right", { label: "right" })))`
  );
  const repeats: readonly { title: string; source: string; code: DescriptorDiagCode }[] = [
    {
      title: "a choice name",
      source: fixed.replace(`"turn"`, `"speed"`),
      code: DescriptorDiagCode.DuplicateChoiceName,
    },
    {
      title: "an argument name",
      source: fixed.replace(`"right", { label`, `"left", { label`),
      code: DescriptorDiagCode.DuplicateArgName,
    },
  ];

  for (const { title, source, code } of repeats) {
    test(`${title} repeated in a file fails only that file, and fixing it in the session compiles the file`, () => {
      const project = newProject();
      const broken = compileProject({ "good.ts": good, "bad.ts": source }, project);
      assert.deepEqual(errorCodes(broken, "bad.ts"), [code]);
      assert.equal(broken.results.get("bad.ts")?.program, undefined);
      assert.ok(broken.results.get("good.ts")?.program);
      assert.deepEqual(errorCodes(broken, "good.ts"), []);

      const mended = compileProject({ "good.ts": good, "bad.ts": fixed }, project);
      assert.ok(mended.results.get("bad.ts")?.program);
      assert.deepEqual(errorCodes(mended, "bad.ts"), []);
      assert.ok(mended.results.get("good.ts")?.program);
    });

    test(`a file that compiled and then repeats ${title} has the diagnostic and no program`, () => {
      // A diagnostic from descriptor extraction leaves the file without a
      // descriptor, so the file's last good program is not carried to it.
      const project = newProject();
      const first = compileProject({ "good.ts": good, "bad.ts": fixed }, project);
      assert.ok(first.results.get("bad.ts")?.program);

      const broken = compileProject({ "good.ts": good, "bad.ts": source }, project);
      assert.deepEqual(errorCodes(broken, "bad.ts"), [code]);
      assert.equal(broken.results.get("bad.ts")?.program, undefined);
      assert.ok(broken.results.get("good.ts")?.program);
      assert.deepEqual(errorCodes(broken, "good.ts"), []);
    });
  }
});
