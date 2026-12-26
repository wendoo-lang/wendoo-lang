/**
 * The constructs outside the subset of TypeScript the compiler accepts, and the
 * spellings beside them that stay legal.
 *
 * The compiler chooses code by a value's static type, so it refuses the
 * constructs with which an author can make that type say anything: the type
 * `any`, a cast TypeScript cannot check, and `declare` of anything but a type
 * alias, an interface or a class field. For the same reason it refuses the
 * comments that silence TypeScript, for the line after them or for a whole file.
 * It also refuses the spelling `<T>x` of a cast: `x as T` is the one spelling.
 * Each file of the program but the ambient ones is walked before any entry is
 * extracted or lowered, and a file that holds one is a failed file, as a file
 * with a TypeScript error is.
 *
 * A source here carries its expected diagnostics: a mark such as `@any@` stands
 * directly before the construct that is refused, is taken out before the
 * compile, and names the code expected at that place (see `MARKS`). A source
 * without a mark is expected to have no diagnostic.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import { mkNumberValue, mkStringValue, mkTypeId, NativeType, type Value } from "@wendoo/core/runtime";
import ts from "typescript";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { RowHost } from "../testsupport/compare/host-services.js";
import {
  compileEntry,
  compileUserSources,
  mkUserSourceHost,
  runProgram,
  type UserSourceHost,
} from "../testsupport/run-user-source.js";
import { CompileDiagCode, ValidatorDiagCode } from "./diag-codes.js";
import type { DependencyMount } from "./extension-mounts.js";
import { type ProjectCompileResult, UserTileProject } from "./project.js";

type Files = Readonly<Record<string, string>>;

const MARKS: Readonly<Record<string, number>> = {
  any: ValidatorDiagCode.AnyNotSupported,
  cast: ValidatorDiagCode.UncheckedCastNotSupported,
  angle: ValidatorDiagCode.AngleBracketCastNotSupported,
  declare: ValidatorDiagCode.DeclareNotSupported,
  /** Stands before a comment; in a block comment of several lines, before the text of its last line. */
  silence: ValidatorDiagCode.SilencingCommentNotSupported,
  /**
   * Stands before the specifier of an import, a type or a call written `import("...")` or the
   * path of a `/// <reference path>` line, through which a failed file is reached.
   */
  imports: CompileDiagCode.ImportedFileHasErrors,
  /** Stands before the string that types a param and names no type of the host. */
  param: CompileDiagCode.ParameterUnresolvedType,
};

/** A diagnostic as `code@line:column`. */
const placed = (code: number, line?: number, column?: number) => `${code}@${line}:${column}`;

/** `marked` without its marks, and the diagnostic each mark stands for, in source order. */
function readMarks(marked: string): { source: string; expected: string[] } {
  const expected: string[] = [];
  let source = "";
  let from = 0;
  for (const mark of marked.matchAll(/@([a-z]+)@/g)) {
    assert.ok(mark[1] in MARKS, mark[0]);
    source += marked.slice(from, mark.index);
    from = mark.index + mark[0].length;
    const lines = source.split("\n");
    expected.push(placed(MARKS[mark[1]], lines.length, lines[lines.length - 1].length + 1));
  }
  return { source: source + marked.slice(from), expected };
}

/** `files` without their marks. */
function sourcesOf(files: Files): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([path, marked]) => [path, readMarks(marked).source]));
}

/** Asserts that the compiler reports for each file of `result` what the marks of `files` say, and nothing else. */
function assertMarked(result: ProjectCompileResult, files: Files): void {
  const found: Record<string, string[]> = {};
  const expected: Record<string, string[]> = {};
  for (const [path, marked] of Object.entries(files)) {
    expected[path] = readMarks(marked).expected.sort();
    found[path] = (result.results.get(path)?.diagnostics ?? []).map((d) => placed(d.code, d.line, d.column)).sort();
  }
  assert.deepEqual(found, expected);
  for (const path of result.results.keys()) assert.ok(path in files, path);
}

/** Asserts that TypeScript accepts `files`, that the compiler reports what their marks say, and that a file with one has no program. */
function assertRefused(files: Files): void {
  const result = compileUserSources(sourcesOf(files));
  assert.deepEqual([...result.tsErrors], []);
  assertMarked(result, files);
  for (const [path, marked] of Object.entries(files)) {
    if (readMarks(marked).expected.length > 0) assert.equal(result.results.get(path)?.program, undefined, path);
  }
}

/** Asserts that `source`, alone or the `entry.ts` of files, compiles with no diagnostic and that its run, given `args`, gives `value`. */
function assertRuns(source: string | Files, value: number, args: readonly Value[] = []): void {
  const entry = compileEntry(typeof source === "string" ? { "entry.ts": source } : source);
  assert.ok(entry.kind === "program", JSON.stringify(entry));
  assert.deepEqual(entry.diagnostics, []);
  assert.deepEqual(runProgram(entry.program, { args }), { kind: "value", value: mkNumberValue(value) });
}

/** The import of everything the sources of this file take from the ambient module. */
const IMPORT =
  'import { BufferType, Conversion, NumberType, param, Sensor, Shaper, StructType, System, type Context } from "wendoo";';

/** A sensor whose body is `body`, with `above` before it and `args` as its declared arguments. */
function sensor(body: string, { above = "", args = "" } = {}): string {
  return `${IMPORT}
${above}
export default Sensor({
  name: "s",
  args: [${args}],
  onExecute(ctx: Context, args): number { ${body} },
});`;
}

/** A project over `host`, whose ambient files are the host's declaration and `more`. */
function newProject(host: UserSourceHost, more: readonly { path: string; content: string }[] = []): UserTileProject {
  return new UserTileProject({
    projectNamespace: TEST_PROJECT_NAMESPACE,
    ambientFiles: [{ path: "ambient.d.ts", content: host.ambient }, ...more],
    services: host.services,
  });
}

/** Asserts that TypeScript gives `source`, alone or the `entry.ts` of files, one error and no other file any, and that it has no program. */
function assertTypeScriptError(source: string | Files): void {
  const result = compileUserSources(typeof source === "string" ? { "entry.ts": source } : source);
  assert.deepEqual(
    [...result.tsErrors].map(([path, diags]) => [path, diags.map((d) => d.code)]),
    [["entry.ts", [CompileDiagCode.TypeScriptError]]]
  );
  assert.equal(result.results.get("entry.ts")?.program, undefined);
}

describe("the type `any`", () => {
  const refused: Record<string, string> = {
    "a parameter": sensor("return log(1);", { above: "function log(x: @any@any): number { return 1; }" }),
    "a result": sensor("make(); return 1;", { above: "function make(): @any@any { return 1; }" }),
    "a variable": sensor("const v: @any@any = 1; return 1;"),
    "a cast to it": sensor("const v = 1 as @any@any; return 1;"),
    "a cast to it and on": sensor('const s: string = "a"; return @cast@s as @any@any as number;'),
    "an element type": sensor("const xs: @any@any[] = []; return xs.length;"),
    "a type argument": sensor("const b: Box<@any@any> = { v: 1 }; return 1;", { above: "interface Box<T> { v: T }" }),
    "a type argument of a built-in type": sensor("const r: Record<string, @any@any> = {}; return 1;"),
    "a type argument of a call": sensor("return same<@any@any>(1);", {
      above: "function same<T>(v: T): T { return v; }",
    }),
    "the default of a type parameter": sensor("return 1;", { above: "interface Box<T = @any@any> { v: T }" }),
    "an alias nothing uses": sensor("return 1;", { above: "type A = @any@any;" }),
    "a member of an interface": sensor("return 1;", { above: "interface I { v: @any@any }" }),
    "a function type, twice": sensor("return 1;", { above: "type F = (x: @any@any) => @any@any;" }),
  };
  for (const [title, source] of Object.entries(refused)) {
    test(`is refused as ${title}`, () => assertRefused({ "entry.ts": source }));
  }

  test("is not the name of a variable", () => {
    assertRuns(sensor("const any = 3; return any;"), 3);
  });

  describe("named by a string as a param's `type`", () => {
    const args = 'param("n", { type: "any" })';

    test("gives a slot that `typeof` narrows", () => {
      const source = sensor('return typeof args.n === "number" ? args.n : -1;', { args });
      assertRuns(source, 4, [mkNumberValue(4)]);
      assertRuns(source, -1, [mkStringValue("a")]);
    });

    test("gives a slot of type `unknown`, so a cast of it is refused", () => {
      assertRefused({ "entry.ts": sensor("return (@cast@args.n as number) + 1;", { args }) });
    });
  });
});

describe("a cast TypeScript cannot check", () => {
  const TEXT = 'const s: string = "a";';
  const refused: Record<string, string> = {
    "through `unknown`": sensor(`${TEXT} return @cast@s as unknown as number;`),
    "through `unknown` in parentheses": sensor(`${TEXT} return @cast@(s as unknown) as number;`),
    "of a parameter of type `unknown`": sensor("return read(1);", {
      above: "function read(u: unknown): number { return @cast@u as number; }",
    }),
    "to an object type": sensor("return read({ x: 1 });", {
      above: "interface Pt { x: number }\nfunction read(u: unknown): number { return (@cast@u as Pt).x; }",
    }),
    "of an alias of `unknown`": sensor("return read(1);", {
      above: "type U = unknown;\nfunction read(u: U): number { return @cast@u as number; }",
    }),
    "of an element of a list of `unknown`": sensor("const xs: unknown[] = [1]; return @cast@xs[0] as number;"),
    "of the result of a call that gives `unknown`": sensor("return @cast@get() as number;", {
      above: "function get(): unknown { return 1; }",
    }),
    "to a type parameter, in a generic function": sensor("return read<number>(1);", {
      above: "function read<T>(v: number): T { return @cast@v as unknown as T; }",
    }),
    "of an element of the list that `Array.isArray` gives": sensor("return read([1]);", {
      above: "function read(u: unknown): number { if (Array.isArray(u)) { return @cast@u[0] as number; } return 0; }",
    }),
    "to `never`": sensor(`${TEXT} const n: number = @cast@s as never; return n;`),
    "through `never`": sensor(`${TEXT} return @cast@s as never as number;`),
    "of an `unknown`, written `<T>x`": sensor("return read(1);", {
      above: "function read(u: unknown): number { return @cast@<number>u; }",
    }),
    "of an element of the list that `Array.isArray` gives, written `<T>x`": sensor("return read([1]);", {
      above: "function read(u: unknown): number { if (Array.isArray(u)) { return @cast@<number>u[0]; } return 0; }",
    }),
    "to `never`, written `<T>x`": sensor(`${TEXT} const n: number = @cast@<never>s; return n;`),
  };
  for (const [title, source] of Object.entries(refused)) {
    test(`is refused ${title}`, () => assertRefused({ "entry.ts": source }));
  }
});

describe("a cast that has another diagnostic alone", () => {
  test("of an `unknown` to `any`", () => {
    assertRefused({
      "entry.ts": sensor("return read(1);", {
        above: "function read(u: unknown): number { const v = u as @any@any; return 1; }",
      }),
    });
  });

  test("of a name TypeScript does not find", () => {
    const files = { "entry.ts": sensor("const x = missing as number; return x;") };
    const result = compileUserSources(files);
    assertMarked(result, files);
    assert.deepEqual(
      result.tsErrors.get("entry.ts")?.map((d) => d.code),
      [CompileDiagCode.TypeScriptError]
    );
  });
});

describe("a cast that stays legal", () => {
  const legal: Record<string, { source: string; value: number }> = {
    "to `unknown`, narrowed with `typeof`": {
      source: sensor('const n: number = 2; const u = n as unknown; return typeof u === "number" ? u : 0;'),
      value: 2,
    },
    "of an `unknown` to `unknown`": {
      source: sensor("return read(3);", {
        above: 'function read(u: unknown): number { const w = u as unknown; return typeof w === "number" ? w : 0; }',
      }),
      value: 3,
    },
    "down on a union": {
      source: sensor("return read(4);", {
        above: "function read(v: number | string): number { return v as number; }",
      }),
      value: 4,
    },
    "`as const`": { source: sensor('const k = "abc" as const; return k.length;'), value: 3 },
    "of a value whose type is a type parameter": {
      source: sensor("return read(5);", { above: "function read<T>(v: T): number { return v as number; }" }),
      value: 5,
    },
    "of an `unknown` under `!`, whose type is `{}`": {
      source: sensor("return read(6);", { above: "function read(u: unknown): number { return u! as number; }" }),
      value: 6,
    },
    "of a `never`": {
      source: sensor("return pick(7);", {
        above: `function fail(): never { while (true) {} }
function pick(n: number): number { return n > 0 ? n : (fail() as number); }`,
      }),
      value: 7,
    },
    "of a `never` to `never`": {
      source: sensor("return pick(8);", {
        above: `function fail(): never { while (true) {} }
function pick(n: number): number { return n > 0 ? n : (fail() as never); }`,
      }),
      value: 8,
    },
  };
  for (const [title, { source, value }] of Object.entries(legal)) {
    test(`compiles and runs: ${title}`, () => assertRuns(source, value));
  }
});

describe("a cast written `<T>x`", () => {
  const refused: Record<string, string> = {
    "on a union": sensor("return read(1);", {
      above: "function read(v: number | string): number { return @angle@<number>v; }",
    }),
    "as `<const>`": sensor('const k = @angle@<const>"a"; return k.length;'),
    "to `unknown`": sensor("const u = @angle@<unknown>1; return 1;"),
    "around another": sensor('const s: string = "a"; return @cast@<number>@angle@<unknown>s;'),
  };
  for (const [title, source] of Object.entries(refused)) {
    test(`is refused ${title}`, () => assertRefused({ "entry.ts": source }));
  }
});

describe("`declare`", () => {
  const refused: Record<string, string> = {
    "a `const` that is read": sensor("return g;", { above: "@declare@declare const g: number;" }),
    "a `const` nothing reads": sensor("return 1;", { above: "@declare@declare const g: number;" }),
    "a `let`": sensor("return g;", { above: "@declare@declare let g: number;" }),
    "a function": sensor("return g();", { above: "@declare@declare function g(): number;" }),
    "a class": sensor("return new K().x;", { above: "@declare@declare class K { x: number; }" }),
    "an enum": sensor("return E.A;", { above: "@declare@declare enum E { A = 1 }" }),
    "a `const enum`": sensor("return E.A;", { above: "@declare@declare const enum E { A = 1 }" }),
    "a namespace": sensor("return N.x;", { above: "@declare@declare namespace N { const x: number; }" }),
    'a block of the module "wendoo"': sensor("return 1;", {
      above: '@declare@declare module "wendoo" { interface Extra { v: number } }',
    }),
    "a block of the global scope": sensor("return 1;", {
      above: "@declare@declare global { interface Extra { v: number } }",
    }),
    "an exported `const`": sensor("return g;", { above: "export @declare@declare const g: number;" }),
  };
  for (const [title, source] of Object.entries(refused)) {
    test(`is refused on ${title}`, () => assertRefused({ "entry.ts": source }));
  }

  test("stays legal on a type alias and on an interface", () => {
    const above = "declare type T = number;\ndeclare interface I { v: number }";
    assertRuns(sensor("const i: I = { v: 1 }; const t: T = 2; return i.v + t;", { above }), 3);
  });

  test("stays legal on a field of a class", () => {
    assertRuns(sensor("return new K().x ?? 1;", { above: "class K { declare x: number; }" }), 1);
  });
});

/**
 * TypeScript's parser lists, for each file, the comments it reads as an
 * instruction to report no error, and those are the ones refused. The forms
 * below are written out over a line TypeScript refuses, or over a correct one
 * where the title says that the comment hides nothing.
 *
 * - One that hides the errors of the line after it is read between two tokens, in
 *   a line comment or on the last line of a block comment.
 * - `@ts-nocheck` is read in a line comment before the first token, in any case
 *   of letters. The last `@ts-nocheck` or `@ts-check` there decides.
 */
describe("a comment that silences TypeScript", () => {
  const WRONG = 'const n: number = "a"; return n;';
  const over = (comment: string) => sensor(`${comment}\n${WRONG}`);
  const atop = (head: string, body = WRONG) => `${head}\n${sensor(body)}`;
  const importing = (helper: string): Files => ({
    "helper.ts": `${helper}\nexport const g: number = "a";`,
    "entry.ts": sensor("return g;", { above: 'import { g } from @imports@"./helper";' }),
  });
  const importingTypes = (helper: string): Files => ({
    "helper.d.ts": `${helper}\nexport type T = Missing;`,
    "entry.ts": sensor('const v: T = "a"; const n: number = v; return n;', {
      above: 'import type { T } from @imports@"./helper";',
    }),
  });

  /** Forms TypeScript reads as an instruction, in files for which it reports no error. */
  const read: Record<string, string | Files> = {
    "`// @ts-ignore`": over("@silence@// @ts-ignore"),
    "`// @ts-expect-error`": over("@silence@// @ts-expect-error"),
    "`/// @ts-ignore`": over("@silence@/// @ts-ignore"),
    "`//@ts-ignore`, with no space": over("@silence@//@ts-ignore"),
    "`@ts-ignore` after spaces and a tab": over("@silence@//  \t @ts-ignore"),
    "`// @ts-ignore` with a reason after a colon": over("@silence@// @ts-ignore: a reason"),
    "`// @ts-ignoreXYZ`, whose name goes on": over("@silence@// @ts-ignoreXYZ"),
    "`/* @ts-ignore */`": over("@silence@/* @ts-ignore */"),
    "`/** @ts-ignore */`": over("@silence@/** @ts-ignore */"),
    "`@ts-ignore` on the last line of a block comment": over("/*\n * note\n @silence@* @ts-ignore */"),
    "`// @ts-ignore` at the end of a line of code": over("const a = 1; @silence@// @ts-ignore"),
    "`// @ts-ignore` with a blank line and a comment after it": over("@silence@// @ts-ignore\n\n// a note\n"),
    "`// @ts-ignore` that hides nothing": sensor("@silence@// @ts-ignore\nconst n: number = 1; return n;"),
    "`// @ts-ignore` in an imported module": importing("@silence@// @ts-ignore"),
    "`// @ts-ignore` in a declaration file of the project": importingTypes("@silence@// @ts-ignore"),
    "`// @ts-ignore` and `// @ts-expect-error` in one file": over(
      '@silence@// @ts-ignore\nconst m: number = "b";\n@silence@// @ts-expect-error'
    ),
    "`// @ts-expect-error` with the number of an error": over("@silence@// @ts-expect-error 2322"),
    "`// @ts-ignore` before a CRLF line end": over("@silence@// @ts-ignore\r"),
    "`// @ts-ignore` at the end of the file, where it hides nothing": `${sensor("return 1;")}\n@silence@// @ts-ignore`,
    "`// @ts-nocheck`": atop("@silence@// @ts-nocheck"),
    "`/// @ts-nocheck`": atop("@silence@/// @ts-nocheck"),
    "`// @TS-NOCHECK`, in capitals": atop("@silence@// @TS-NOCHECK"),
    "`// @ts-nocheck` after other comments": atop("// a note\n/* another */\n@silence@// @ts-nocheck"),
    "`// @ts-nocheck` with a word after it": atop("@silence@// @ts-nocheck because"),
    "`// @ts-nocheck` after `// @ts-check`": atop("// @ts-check\n@silence@// @ts-nocheck"),
    "`//@ts-nocheck`, with no space": atop("@silence@//@ts-nocheck"),
    "`// @ts-nocheck` in an imported module": importing("@silence@// @ts-nocheck"),
    "`// @ts-nocheck` in a declaration file of the project": importingTypes("@silence@// @ts-nocheck"),
    "`// @ts-nocheck` with a reason after a colon": atop("@silence@// @ts-nocheck: x"),
    "`// @ts-nocheck` after blank lines": atop("\n\n@silence@// @ts-nocheck"),
    "`// @ts-nocheck` and `// @ts-ignore` in one file": `@silence@// @ts-nocheck\n${over("@silence@// @ts-ignore")}`,
  };

  /** Forms TypeScript reads as an instruction, in files for which it reports an error all the same. */
  const readBesideAnError: Record<string, string> = {
    "`/* @ts-ignore */` inside the wrong statement": sensor(
      'const n: number = @silence@/* @ts-ignore */ "a"; return n;'
    ),
    "`/* @ts-ignore */` inside the wrong statement, at the end of a line": sensor(
      'const n: number = @silence@/* @ts-ignore */\n"a"; return n;'
    ),
    "`// @ts-ignore` with a line of code before the wrong one": over("@silence@// @ts-ignore\nconst ok = 1;"),
    "`// @ts-expect-error` that hides nothing": sensor("@silence@// @ts-expect-error\nconst n: number = 1; return n;"),
    "`// @ts-ignore` above the whole file": atop("@silence@// @ts-ignore"),
    "`// @ts-ignore` over a syntax error": over("@silence@// @ts-ignore\nconst = 3;"),
  };

  /** Forms TypeScript does not read as an instruction, so it reports the wrong line. */
  const notRead: Record<string, string> = {
    "`@ts-ignore` on a line of a block comment that is not its last": over("/* @ts-ignore\n */"),
    "`// @TS-IGNORE`, in capitals": over("// @TS-IGNORE"),
    "`// ts-ignore`, without the `@`": over("// ts-ignore"),
    "`// see @ts-ignore`, after a word": over("// see @ts-ignore"),
    "`// @ts-ignore` in a string": over('const s = "// @ts-ignore";'),
    "`// @ts-ignore` in a template": sensor(`const s = \`// @ts-ignore\n\`; ${WRONG}`),
    "`// @ts-ignore` in a template, after a substitution": sensor(`const s = \`\${1} // @ts-ignore\n\`; ${WRONG}`),
    "`/* @ts-nocheck */`": atop("/* @ts-nocheck */"),
    "`// @ts-nocheck` after the first statement": sensor(WRONG, { above: "// @ts-nocheck" }),
    "`// @ts-nocheck` before `// @ts-check`": atop("// @ts-nocheck\n// @ts-check"),
    "`// @ts-check`": atop("// @ts-check"),
    "`// @ts-nocheckXYZ`, whose name goes on": atop("// @ts-nocheckXYZ"),
  };

  const filesOf = (form: string | Files): Files => (typeof form === "string" ? { "entry.ts": form } : form);

  for (const [title, form] of Object.entries(read)) {
    test(`is refused: ${title}`, () => assertRefused(filesOf(form)));
  }

  for (const [title, source] of Object.entries(readBesideAnError)) {
    test(`is refused beside TypeScript's error: ${title}`, () => {
      const files = { "entry.ts": source };
      const result = compileUserSources(sourcesOf(files));
      assertMarked(result, files);
      assert.deepEqual([...result.tsErrors.keys()], ["entry.ts"]);
      assert.equal(result.results.get("entry.ts")?.program, undefined);
    });
  }

  for (const [title, source] of Object.entries(notRead)) {
    test(`is not ${title}, which leaves TypeScript's error alone`, () => {
      assertTypeScriptError(source);
      assertMarked(compileUserSources({ "entry.ts": source }), { "entry.ts": source });
    });
  }

  // Holds whichever comments a version of TypeScript lists: one that hides an
  // error and is not listed where the compiler looks gives a program here.
  test("lets no form of the three lists compile", () => {
    assertTypeScriptError(sensor(WRONG));
    const forms = Object.entries({ ...read, ...readBesideAnError, ...notRead });
    assert.equal(forms.length, 49);
    const passed = forms.filter(([, form]) => {
      const { results, tsErrors } = compileUserSources(sourcesOf(filesOf(form)));
      const refused = [...results.values()].some(({ diagnostics }) =>
        diagnostics.some((d) => d.code === MARKS.silence)
      );
      return results.get("entry.ts")?.program !== undefined || (!refused && tsErrors.size === 0);
    });
    assert.deepEqual(
      passed.map(([title]) => title),
      []
    );
  });

  const legal: Record<string, string> = {
    "`// @ts-check`": atop("// @ts-check", "return 1;"),
    "`// @ts-nocheck` before `// @ts-check`": atop("// @ts-nocheck\n// @ts-check", "return 1;"),
    "`/* @ts-nocheck */`": atop("/* @ts-nocheck */", "return 1;"),
    "`// see @ts-ignore`": sensor("// see @ts-ignore\nreturn 1;"),
  };
  for (const [title, source] of Object.entries(legal)) {
    test(`is not ${title}, which compiles and runs over correct code`, () => assertRuns(source, 1));
  }
});

describe("where a refusal shows", () => {
  const HELPER = "export function ok(): number { return 1; }\nexport function log(x: @any@any): number { return 1; }";
  const other = sensor("return 2;");

  test("in the imported module, with the entry reporting the import", () => {
    assertRefused({
      "helper.ts": HELPER,
      "entry.ts": sensor("return log(1);", { above: 'import { log } from @imports@"./helper";' }),
    });
  });

  test("in the imported module, also where the entry uses nothing of the declaration", () => {
    assertRefused({
      "helper.ts": HELPER,
      "entry.ts": sensor("return ok();", { above: 'import { ok } from @imports@"./helper";' }),
    });
  });

  test("in a module two imports deep, with the entry reporting its own import", () => {
    assertRefused({
      "deep.ts": "export function deep(): number { const v: @any@any = 1; return 1; }",
      "helper.ts": 'import { deep } from "./deep";\nexport function ok(): number { return deep(); }',
      "entry.ts": sensor("return ok();", { above: 'import { ok } from @imports@"./helper";' }),
    });
  });

  test("in a file nothing imports, with the other entries compiled", () => {
    const files = { "helper.ts": HELPER, "entry.ts": other };
    assertRefused(files);
    assert.ok(compileUserSources(sourcesOf(files)).results.get("entry.ts")?.program);
  });

  test("beside a TypeScript error of the same file", () => {
    const files = { "entry.ts": sensor('const v: @any@any = 1; const w: number = "a"; return 1;') };
    const result = compileUserSources(sourcesOf(files));
    assertMarked(result, files);
    assert.deepEqual(
      result.tsErrors.get("entry.ts")?.map((d) => d.code),
      [CompileDiagCode.TypeScriptError]
    );
  });

  test("beside a TypeScript error of a line that the silencing comment does not cover", () => {
    const files = {
      "entry.ts": sensor('@silence@// @ts-ignore\nconst v: number = "a";\nconst w: number = "b"; return 1;'),
    };
    const result = compileUserSources(sourcesOf(files));
    assertMarked(result, files);
    assert.deepEqual(
      result.tsErrors.get("entry.ts")?.map((d) => placed(d.code, d.line, d.column)),
      [placed(CompileDiagCode.TypeScriptError, 8, 7)]
    );
  });

  test("beside TypeScript's own error on a `// @ts-expect-error` that hides nothing, at the same place", () => {
    const files = { "entry.ts": sensor("@silence@// @ts-expect-error\nreturn 1;") };
    const result = compileUserSources(sourcesOf(files));
    assertMarked(result, files);
    const [found] = result.results.get("entry.ts")?.diagnostics ?? [];
    assert.deepEqual(
      result.tsErrors.get("entry.ts")?.map((d) => placed(d.code, d.line, d.column)),
      [placed(CompileDiagCode.TypeScriptError, found.line, found.column)]
    );
  });

  test("beside the refusal of a param typed by a string that names no type of the host", () => {
    assertRefused({
      "entry.ts": sensor("const v: @any@any = 1; return 1;", { args: 'param("n", { type: @param@"nubmer" })' }),
    });
  });

  // A failed file does not reach the validator, which is what refuses `var`.
  test("without the diagnostics the validator gives the same file", () => {
    assertRefused({ "entry.ts": sensor("var q = 1; const v: @any@any = 1; return 1;") });
    const result = compileUserSources({ "entry.ts": sensor("var q = 1; return 1;") });
    assert.deepEqual(
      result.results.get("entry.ts")?.diagnostics.map((d) => d.code),
      [ValidatorDiagCode.VarNotAllowed]
    );
  });
});

describe("the span of a refusal", () => {
  /** Each construct as the diagnostic covers it, on the line after `before`. */
  const spans: Record<string, { before: string; construct: string; after: string; code: number }> = {
    "the word `any`": { before: "const v: ", construct: "any", after: " = 1;", code: MARKS.any },
    "a whole cast, over three lines": {
      before: "const v = ",
      construct: "(1 as\n  unknown) as\n    number",
      after: ";",
      code: MARKS.cast,
    },
    "a whole cast written `<T>x`": { before: "const v = ", construct: "<number>1", after: ";", code: MARKS.angle },
    "the word `declare`": { before: "", construct: "declare", after: " const g: number;", code: MARKS.declare },
    "a whole line comment": { before: "", construct: "// @ts-ignore: a reason", after: "", code: MARKS.silence },
    "a whole block comment": {
      before: "const v = 1; ",
      construct: "/* @ts-expect-error */",
      after: "\nconst w: number = 'a';",
      code: MARKS.silence,
    },
    "a whole `@ts-nocheck` comment": {
      before: "",
      construct: "// @ts-nocheck because",
      after: "",
      code: MARKS.silence,
    },
  };
  for (const [title, { before, construct, after, code }] of Object.entries(spans)) {
    test(`is ${title}`, () => {
      const source = `${before}${construct}${after}\n${sensor("return 1;")}`;
      const [found, ...more] = compileUserSources({ "entry.ts": source }).results.get("entry.ts")?.diagnostics ?? [];
      assert.deepEqual(more, []);
      const lines = construct.split("\n");
      const column = before.length + 1;
      const last = lines[lines.length - 1].length;
      assert.deepEqual(
        [found?.code, found?.line, found?.column, found?.endLine, found?.endColumn],
        [code, 1, column, lines.length, lines.length === 1 ? column + last : last + 1]
      );
    });
  }
});

describe("a declaration file", () => {
  const declarations: Record<string, { text: string; use: string }> = {
    "a `const`": { text: "export const g: number;", use: "return g;" },
    "a `let`": { text: "export let g: number;", use: "return g;" },
    "a function": { text: "export function g(): number;", use: "return g();" },
    "a class": { text: "export class g { x: number; }", use: "return new g().x;" },
    "an enum": { text: "export enum g { A = 1 }", use: "return g.A;" },
    "a namespace": { text: "export namespace g { const x: number; }", use: "return g.x;" },
  };
  for (const [title, { text, use }] of Object.entries(declarations)) {
    test(`of the project with ${title} without the word \`declare\` is refused, and so is the entry that imports it`, () => {
      assertRefused({
        "types.d.ts": `@declare@${text}`,
        "entry.ts": sensor(use, { above: 'import { g } from @imports@"./types";' }),
      });
    });
  }

  test("of the project with a `declare namespace` of two values has one diagnostic", () => {
    assertRefused({
      "types.d.ts": "export @declare@declare namespace N { const x: number; const y: any; }",
      "entry.ts": sensor("return N.x;", { above: 'import { N } from @imports@"./types";' }),
    });
  });

  test("of the project with an alias of `any` is refused, and so is the entry that imports it", () => {
    assertRefused({
      "types.d.ts": "export type A = @any@any;",
      "entry.ts": sensor('const s: A = "a"; const n: number = s; return n;', {
        above: 'import type { A } from @imports@"./types";',
      }),
    });
  });

  test("of the project with a declared value is refused, and so is the entry that imports it", () => {
    assertRefused({
      "types.d.ts": "export @declare@declare const g: number;",
      "entry.ts": sensor("return g;", { above: 'import { g } from @imports@"./types";' }),
    });
  });

  test("of the project that holds types only compiles", () => {
    const files = {
      "types.d.ts": "export interface Pt { x: number }",
      "entry.ts": sensor("const p: Pt = { x: 3 }; return p.x;", { above: 'import type { Pt } from "./types";' }),
    };
    assertRefused(files);
    assert.ok(compileUserSources(files).results.get("entry.ts")?.program);
  });

  test("that is an ambient file of the project is not refused", () => {
    const project = newProject(mkUserSourceHost(), [
      { path: "more.d.ts", content: "declare const g: number;\ninterface Loose { v: any; n: number }" },
    ]);
    const files = { "entry.ts": sensor("const read = (o: Loose): number => o.n; return 1;") };
    project.setFiles(new Map(Object.entries(files)));
    const result = project.compileAll();
    assert.deepEqual([...result.tsErrors], []);
    assertMarked(result, files);
    assert.ok(result.results.get("entry.ts")?.program);
  });

  // A stated limit of "Constructs Outside the Subset" in the instructions of this package.
  test("limit: that is an ambient file of the project reports nothing for a name TypeScript does not find", () => {
    const project = newProject(mkUserSourceHost(), [{ path: "more.d.ts", content: "type T = Missing;" }]);
    const files = { "entry.ts": sensor('const v: T = "a"; const n: number = v; return n;') };
    project.setFiles(new Map(Object.entries(files)));
    const result = project.compileAll();
    assert.deepEqual([...result.tsErrors], []);
    assertMarked(result, files);
    assert.ok(result.results.get("entry.ts")?.program);
  });
});

/**
 * A type TypeScript cannot resolve is its error type, which is assignable to and
 * from every type but `never`, so the file that uses it has no error of its own.
 * The error in the declaration file is what withholds the entry.
 */
describe("a declaration file of the project with a TypeScript error is a failed file", () => {
  const LOOSE = 'const v: T = "a"; const n: number = v; return n;';
  const IMPORT_T = 'import type { T } from @imports@"./helper";';
  /** `at` is the `line:column` of TypeScript's error in the declaration file `path`. */
  const cases: Record<string, { path: string; text: string; at: string; entry: string }> = {
    "an alias of a name it does not find": {
      path: "helper.d.ts",
      text: "export type T = Missing;",
      at: "1:17",
      entry: sensor(LOOSE, { above: IMPORT_T }),
    },
    "a member whose type it does not find": {
      path: "helper.d.ts",
      text: "export interface P { x: Missing }",
      at: "1:25",
      entry: sensor('const p: P = { x: "a" }; const n: number = p.x; return n;', {
        above: 'import type { P } from @imports@"./helper";',
      }),
    },
    "an alias of itself": {
      path: "helper.d.ts",
      text: "export type T = T;",
      at: "1:13",
      entry: sensor(LOOSE, { above: IMPORT_T }),
    },
    "a type of a module it does not find": {
      path: "helper.d.ts",
      text: 'export type T = import("./nope").X;',
      at: "1:24",
      entry: sensor(LOOSE, { above: IMPORT_T }),
    },
    "a generic type without its type argument": {
      path: "helper.d.ts",
      text: "export type T = Array;",
      at: "1:17",
      entry: sensor(LOOSE, { above: IMPORT_T }),
    },
    "a name it does not find, in a file that is no module": {
      path: "g.d.ts",
      text: "type T = Missing;",
      at: "1:10",
      entry: `/// <reference path="@imports@./g.d.ts" />\n${sensor(LOOSE)}`,
    },
    "a name it does not find, in a module with `export as namespace`": {
      path: "helper.d.ts",
      text: "export type A = Missing;\nexport as namespace H;",
      at: "1:17",
      entry: `/// <reference path="@imports@./helper.d.ts" />\n${sensor('const v: H.A = "a"; const n: number = v; return n;')}`,
    },
  };
  for (const [title, { path, text, at, entry }] of Object.entries(cases)) {
    test(`for ${title}, and withholds the entry that reaches it`, () => {
      const files = { [path]: text, "entry.ts": entry };
      const result = compileUserSources(sourcesOf(files));
      assert.deepEqual(
        [...result.tsErrors].map(([file, diags]) => [file, diags.map((d) => placed(d.code, d.line, d.column))]),
        [[path, [`${CompileDiagCode.TypeScriptError}@${at}`]]]
      );
      assertMarked(result, files);
      assert.equal(result.results.get("entry.ts")?.program, undefined);
    });
  }
});

describe("a declaration file of a mounted library with a TypeScript error", () => {
  const LOOSE = 'const v: T = "a"; const n: number = v; return n;';

  /** The compile of `files`, without their marks, in a project that depends on the library `mount`. */
  function compileWithLibrary(files: Files, mount: DependencyMount): ProjectCompileResult {
    const host = mkUserSourceHost();
    const project = new UserTileProject({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: host.ambient }],
      services: host.services,
      dependencies: [{ coordinate: mount.namespace }],
      dependencyMounts: [mount],
    });
    project.setFiles(new Map(Object.entries(sourcesOf(files))));
    return project.compileAll();
  }

  test("is a failed file, which withholds the entry that imports the library and no other", () => {
    const files = {
      "entry.ts": sensor(LOOSE, { above: 'import type { T } from @imports@"@lib/acme/pos";' }),
      "other.ts": sensor("return 1;"),
    };
    const result = compileWithLibrary(files, {
      namespace: "acme/pos",
      files: new Map([
        ["index.ts", 'export type { T } from "./types";'],
        ["types.d.ts", "export type T = Missing;"],
      ]),
    });
    assert.deepEqual(
      [...result.tsErrors].map(([file, diags]) => [file, diags.map((d) => placed(d.code, d.line, d.column))]),
      [[".libraries/acme/pos/types.d.ts", [placed(CompileDiagCode.TypeScriptError, 1, 17)]]]
    );
    assertMarked(result, files);
    assert.equal(result.results.get("entry.ts")?.program, undefined);
    assert.ok(result.results.get("other.ts")?.program);
  });

  // A stated limit of "Constructs Outside the Subset" in the instructions of this package.
  test("limit: reports nothing where the library lists the file as `ambient`", () => {
    const files = { "entry.ts": sensor(LOOSE) };
    const result = compileWithLibrary(files, {
      namespace: "acme/pos",
      files: new Map([
        ["index.ts", "export type Kept = number;"],
        ["types.d.ts", "type T = Missing;"],
      ]),
      ambient: ["types.d.ts"],
    });
    assert.deepEqual([...result.tsErrors], []);
    assertMarked(result, files);
    assert.ok(result.results.get("entry.ts")?.program);
  });
});

describe("a refused construct in a tile with an `id`, added by an edit and in a first compile", () => {
  const CONSTRUCTS: Record<string, string> = {
    "`any`": "const v: @any@any = 1;",
    "a cast from `unknown`": "const u: unknown = 1; const v = @cast@u as number;",
    "a cast written `<T>x`": "const v = @angle@<number>1;",
    "`declare`": "@declare@declare const g: number;",
    "a comment that silences TypeScript": '@silence@// @ts-ignore\nconst g: number = "a";',
  };
  const withId = (above: string) => sensor("return 5;", { above }).replace('name: "s"', 'id: "tile-id", name: "s"');

  for (const [title, above] of Object.entries(CONSTRUCTS)) {
    test(`${title}: the tile keeps its last good program, and compiles again`, () => {
      const project = newProject(mkUserSourceHost());
      const compile = (source: string) => {
        project.updateFile("entry.ts", readMarks(source).source);
        return project.compileAll();
      };

      const first = compile(withId("")).results.get("entry.ts");
      assert.ok(first?.program);
      assert.deepEqual(first.diagnostics, []);

      const broken = compile(withId(above));
      assert.deepEqual([...broken.tsErrors], []);
      assertMarked(broken, { "entry.ts": withId(above) });
      // The program holds the tile's definition, so the result has none beside it.
      assert.equal(broken.results.get("entry.ts")?.program, first.program);

      const mended = compile(withId("")).results.get("entry.ts");
      assert.ok(mended?.program);
      assert.notEqual(mended.program, first.program);
      assert.deepEqual(mended.diagnostics, []);
    });

    test(`${title}: fresh services give the same diagnostics, the definition and no program`, () => {
      const files = { "entry.ts": withId(above) };
      const result = compileUserSources(sourcesOf(files), mkUserSourceHost());
      assertMarked(result, files);
      assert.equal(result.results.get("entry.ts")?.program, undefined);
      assert.ok(result.results.get("entry.ts")?.definition);
    });
  }
});

/**
 * `any` is assignable to every type but `never` with no cast, so an `any` from a
 * built-in declaration would put a value of any kind under almost any type.
 */
describe("a type the built-in declarations give an author is not `any`", () => {
  const LIST_METHODS = ["every", "some", "forEach", "map", "filter", "find", "findIndex"];
  /** Each is `unknown`, whose assignment to a number is a TypeScript error. */
  const types: readonly string[] = [
    "(typeof Array.prototype)[number]",
    'IteratorResult<number>["value"]',
    "Iterator<number> extends Iterator<number, infer R, never> ? R : never",
    "Iterator<number> extends Iterator<number, unknown, infer N> ? N : never",
    "Iterable<number> extends Iterable<number, infer R, never> ? R : never",
    "Iterable<number> extends Iterable<number, unknown, infer N> ? N : never",
    "IterableIterator<number> extends IterableIterator<number, infer R, never> ? R : never",
    "IterableIterator<number> extends IterableIterator<number, unknown, infer N> ? N : never",
    'Parameters<NonNullable<Iterator<number>["throw"]>>[0]',
    'Parameters<NonNullable<Parameters<PromiseLike<number>["then"]>[1]>>[0]',
    "Parameters<Parameters<ConstructorParameters<PromiseConstructorLike>[0]>[1]>[0]",
    'Parameters<NonNullable<Parameters<Promise<number>["then"]>[1]>>[0]',
    'Parameters<NonNullable<Parameters<Promise<number>["catch"]>[0]>>[0]',
    "Parameters<Parameters<ConstructorParameters<typeof Promise>[0]>[1]>[0]",
    "Parameters<typeof String>[0]",
    "Parameters<typeof Number>[0]",
    "Parameters<typeof Array.isArray>[0]",
    "Parameters<typeof Buffer.isBuffer>[0]",
    ...LIST_METHODS.map((name) => `Parameters<number[]["${name}"]>[1]`),
    ...LIST_METHODS.map((name) => `Parameters<(readonly number[])["${name}"]>[1]`),
  ];
  for (const type of types) {
    test(type, () => {
      assertTypeScriptError(sensor("return 1;", { above: `type T = ${type};\nconst read = (v: T): number => v;` }));
    });
  }

  // `infer U` in place of a type argument takes the constraint of that parameter,
  // so what a constraint is written with is in an author's reach.
  const constraints: Record<string, { taker: string; loose: string }> = {
    ReturnType: { taker: "ReturnType<infer U>", loose: "ReturnType<G<number>>" },
    InstanceType: { taker: "InstanceType<infer U>", loose: "InstanceType<G<number>>" },
    ConstructorParameters: { taker: "ConstructorParameters<infer U>", loose: "InstanceType<G<[]>>" },
    Parameters: { taker: "Parameters<infer U>", loose: "ReturnType<G<[]>>" },
  };
  for (const [name, { taker, loose }] of Object.entries(constraints)) {
    test(`taken from the constraint of \`${name}\``, () => {
      const above = `type G<T> = T extends ${taker} ? U : never;\ntype Loose = ${loose};`;
      assertTypeScriptError(sensor('const v: Loose = "a"; const n: number = v; return n;', { above }));
    });
  }

  // Reads the whole declaration: a fixed list of types cannot name the place in
  // which a declaration added to it writes `any`.
  test("the declaration of a host writes none, also for a field of the host's `any` type", () => {
    const { ambient } = mkUserSourceHost((services) => {
      new RowHost([]).register(services);
      services.runtime.types.addStructType("Holder", {
        atomId: 9000,
        fields: List.from([{ name: "held", typeId: mkTypeId(NativeType.Any, "any"), fieldIndex: 0 }]),
      });
    });
    assert.match(ambient, /interface Holder /);
    const written: string[] = [];
    const visit = (node: ts.Node): void => {
      if (node.kind === ts.SyntaxKind.AnyKeyword) written.push(node.parent.getText());
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile("ambient.d.ts", ambient, ts.ScriptTarget.Latest, true));
    assert.deepEqual(written, []);
  });
});

describe("`Array.isArray`", () => {
  const call = (declaration: string, argument: string) =>
    sensor(`const xs: ${argument}; return read(xs);`, { above: declaration });

  const refused: Record<string, string> = {
    "an assignment to a list of numbers": "const n: number[] = u; return n[0];",
    "an assignment to a read-only list of numbers": "const n: readonly number[] = u; return n[0];",
    "a destructuring to a number": "const [a] = u; return a;",
    "a value of its element type, assigned to a number": 'const v: (typeof u)[number] = "a"; return v;',
  };
  for (const [title, body] of Object.entries(refused)) {
    test(`on an \`unknown\`, makes ${title} a TypeScript error`, () => {
      const read = `function read(u: unknown): number { if (Array.isArray(u)) { ${body} } return 0; }`;
      assertTypeScriptError(call(read, 'string[] = ["a"]'));
    });
  }

  for (const list of ["number[]", "readonly number[]"]) {
    test(`narrows \`${list} | string\` to the list`, () => {
      const read = `function read(u: ${list} | string): number { if (Array.isArray(u)) { return u[1]; } return u.length; }`;
      assertRuns(call(read, "number[] = [4, 5]"), 5);
      assertRuns(call(read, 'string = "abc"'), 3);
    });
  }
});

/**
 * An entry is withheld for each failed file it reaches, at any depth: through a
 * file it names, by an import, an `export ... from`, a type or a call written
 * `import("...")` or a `/// <reference path>` line; and through a file whose
 * declarations every file of the project sees: one with no top-level `import` or
 * `export` statement, or one with a `declare global` or `declare module` block or
 * `export as namespace`.
 */
describe("an entry that reaches a failed file", () => {
  /** What makes a file a failed one: a type `A` that is refused, and a TypeScript error beside a type `A`. */
  const FAILURES: Record<string, string> = {
    "a refused construct": "type A = @any@any;",
    "a TypeScript error": 'type A = number;\nconst bad: number = "a";',
  };
  const NO_POSITION = placed(CompileDiagCode.ImportedFileHasErrors);
  const TYPED = "const v: A = 1; return 1;";
  const LOOSE = 'const v: Loose = "a"; const n: number = v; return n;';
  const NAMED = 'const v: @imports@import("./helper").A = 1; return 1;';

  /**
   * Asserts that `failed` alone of `files` holds a problem of its own, and that
   * each other file with a mark, or named in `unplaced`, has the diagnostic of
   * a reached file alone, there or with no position, and no program. The
   * diagnostic names `failed`.
   */
  function assertWithheld(files: Files, failed: string, unplaced: readonly string[] = []): void {
    const result = compileUserSources(sourcesOf(files));
    const refused = readMarks(files[failed]).expected;
    assert.deepEqual([...result.tsErrors.keys()], refused.length > 0 ? [] : [failed]);
    for (const { diagnostics } of result.results.values()) {
      for (const { code, message } of diagnostics) {
        if (code === CompileDiagCode.ImportedFileHasErrors) assert.ok(message.includes(`"${failed}"`), message);
      }
    }
    for (const [path, marked] of Object.entries(files)) {
      const found = result.results.get(path);
      const expected = unplaced.includes(path) ? [NO_POSITION] : readMarks(marked).expected;
      assert.deepEqual(
        (found?.diagnostics ?? []).map((d) => placed(d.code, d.line, d.column)),
        expected,
        path
      );
      assert.equal(found?.program, undefined, path);
    }
  }

  for (const [title, failure] of Object.entries(FAILURES)) {
    describe(`with ${title}, is withheld`, () => {
      test('by a type written `import("...")`', () => {
        assertWithheld({ "helper.ts": `export ${failure}`, "entry.ts": sensor(NAMED) }, "helper.ts");
      });

      test('by a type written `typeof import("...")`', () => {
        const above = 'type Helper = @imports@typeof import("./helper");';
        assertWithheld({ "helper.ts": `export ${failure}`, "entry.ts": sensor("return 1;", { above }) }, "helper.ts");
      });

      test('by a type written `import("...")` in a module it imports', () => {
        const files = {
          "helper.ts": `export ${failure}`,
          "mid.ts": 'export function one(): number { const v: import("./helper").A = 1; return 1; }',
          "entry.ts": sensor("return one();", { above: 'import { one } from @imports@"./mid";' }),
        };
        assertWithheld(files, "helper.ts");
      });

      test("by its global declarations, as every entry does", () => {
        const files = { "globals.ts": failure, "entry.ts": sensor(TYPED), "other.ts": sensor("return 2;") };
        assertWithheld(files, "globals.ts", ["entry.ts", "other.ts"]);
      });

      test('by a type written `import("...")` in a file whose declarations are global', () => {
        const files = {
          "helper.ts": `export ${failure}`,
          "globals.ts": 'type Named = import("./helper").A;',
          "entry.ts": sensor("const v: Named = 1; return 1;"),
        };
        assertWithheld(files, "helper.ts", ["entry.ts"]);
      });

      test("by an import statement and by its global declarations, at the specifier", () => {
        const files = {
          "globals.ts": failure,
          "entry.ts": sensor(TYPED, { above: 'import @imports@"./globals";' }),
        };
        assertWithheld(files, "globals.ts");
      });

      test('by `import type x = require("...")`', () => {
        const above = 'import type H = require(@imports@"./helper");';
        const files = {
          "helper.ts": `export ${failure}`,
          "entry.ts": sensor("const v: H.A = 1; return 1;", { above }),
        };
        assertWithheld(files, "helper.ts");
      });

      test("by a `/// <reference path>` line, at its path", () => {
        const line = '/// <reference path="@imports@./globals.ts" />\n';
        assertWithheld({ "globals.ts": failure, "entry.ts": line + sensor(TYPED) }, "globals.ts");
      });

      test("by its global declarations, which another file with global declarations uses", () => {
        const files = {
          "globals.ts": failure,
          "more.ts": "type Named = A;",
          "entry.ts": sensor("const v: Named = 1; return 1;"),
        };
        assertWithheld(files, "globals.ts", ["entry.ts"]);
      });

      test("by a clean module that a file with global declarations names", () => {
        const files = {
          "helper.ts": `export ${failure}`,
          "mid.ts": 'import type { A } from "./helper";\nexport type B = A;',
          "globals.ts": 'type Named = import("./mid").B;',
          "entry.ts": sensor("const v: Named = 1; return 1;"),
        };
        assertWithheld(files, "helper.ts", ["entry.ts"]);
      });
    });

    test(`with ${title}, reports its own problem alone where it is a failed file too`, () => {
      const own = "const w: @any@any = 1;";
      const cases: Files[] = [
        { "helper.ts": `export ${failure}`, "entry.ts": sensor(`${own} ${NAMED.replace("@imports@", "")}`) },
        { "globals.ts": failure, "entry.ts": sensor(`${own} ${TYPED}`) },
      ];
      for (const files of cases) {
        const result = compileUserSources(sourcesOf(files));
        assertMarked(result, files);
        assert.equal(result.tsErrors.has("entry.ts"), false);
      }
    });
  }

  /** Files that declare for every file of the project, each with a problem of its own, and an entry that uses what they declare. */
  const DECLARING: Record<string, { files: Files; failed: string; entry: string }> = {
    "a `declare global` block of a module nothing names": {
      files: { "aug.ts": "export {};\n@declare@declare global { type Loose = any; }" },
      failed: "aug.ts",
      entry: sensor(LOOSE),
    },
    'a `declare module "wendoo"` block of a module nothing names': {
      files: { "aug.ts": 'export {};\n@declare@declare module "wendoo" { type Loose = any; }' },
      failed: "aug.ts",
      entry: sensor(LOOSE, { above: 'import type { Loose } from "wendoo";' }),
    },
    "a `declare module` block for a clean module the entry imports": {
      files: {
        "other.ts": "export type Kept = number;",
        "aug.ts": 'import "./other";\n@declare@declare module "./other" { type Loose = any; }',
      },
      failed: "aug.ts",
      entry: sensor(LOOSE, { above: 'import type { Loose } from "./other";' }),
    },
    "`export as namespace` of a declaration file another file names": {
      files: {
        "helper.d.ts": "export type A = @any@any;\nexport as namespace H;",
        "other.ts": '/// <reference path="./helper.d.ts" />\nexport type Kept = number;',
      },
      failed: "helper.d.ts",
      entry: sensor(LOOSE, { above: "type Loose = H.A;" }),
    },
    "a declaration file with global declarations another file names": {
      files: {
        "globals.d.ts": "type Loose = @any@any;",
        "other.ts": '/// <reference path="./globals.d.ts" />\nexport type Kept = number;',
      },
      failed: "globals.d.ts",
      entry: sensor(LOOSE),
    },
  };
  for (const [title, { files, failed, entry }] of Object.entries(DECLARING)) {
    test(`is withheld by ${title}`, () => assertWithheld({ ...files, "entry.ts": entry }, failed, ["entry.ts"]));
  }

  test("is withheld by a `/// <reference path>` line to a module with `export as namespace`, at its path", () => {
    const files = {
      "helper.d.ts": "export type A = @any@any;\nexport as namespace H;",
      "entry.ts": `/// <reference path="@imports@./helper.d.ts" />\n${sensor(LOOSE, { above: "type Loose = H.A;" })}`,
    };
    assertWithheld(files, "helper.d.ts");
  });

  describe('is withheld by a call `import("...")`', () => {
    const HELPER = "export function g(): @any@any { return 1; }";
    const CALL = 'const f = () => import("./helper");';
    const RESULT = 'ReturnType<Awaited<ReturnType<typeof f>>["g"]>';

    test("in a file with global declarations", () => {
      const files = {
        "helper.ts": HELPER,
        "globals.ts": CALL,
        "entry.ts": sensor(LOOSE, { above: `type Loose = ${RESULT};` }),
      };
      assertWithheld(files, "helper.ts", ["entry.ts"]);
    });

    test("in a module of which it imports a type", () => {
      const files = {
        "helper.ts": HELPER,
        "mid.ts": `${CALL}\nexport type Loose = ${RESULT};`,
        "entry.ts": sensor(LOOSE, { above: 'import type { Loose } from @imports@"./mid";' }),
      };
      assertWithheld(files, "helper.ts");
    });

    // The validator, which refuses the call itself, does not run on a withheld entry.
    test("of its own, at the specifier", () => {
      const files = { "helper.ts": HELPER, "entry.ts": sensor('const p = import(@imports@"./helper"); return 1;') };
      assertWithheld(files, "helper.ts");
    });
  });

  test("names the file it imports and the one with global declarations, at the import", () => {
    const files = {
      "globals.ts": "type Loose = @any@any;",
      "helper.ts": "export type A = @any@any;",
      "entry.ts": sensor(LOOSE, { above: 'import type { A } from @imports@"./helper";' }),
    };
    assertRefused(files);
    const [found] = compileUserSources(sourcesOf(files)).results.get("entry.ts")?.diagnostics ?? [];
    assert.ok(found.message.includes('"helper.ts"') && found.message.includes('"globals.ts"'), found.message);
  });

  describe("has its diagnostic at the first place, in source order, that reaches a failed file", () => {
    const MODULES = {
      "a.ts": "export type A = @any@any;",
      "b.ts": "export type B = @any@any;",
      "clean.ts": "export type C = number;",
    };
    const orders: Record<string, string> = {
      "a type before an import": 'type T = @imports@import("./b").B;\nimport type { A } from "./a";',
      "an import before a type": 'import type { A } from @imports@"./a";\ntype T = import("./b").B;',
      "a clean import before both":
        'import type { C } from "./clean";\ntype T = @imports@import("./b").B;\nimport type { A } from "./a";',
    };
    for (const [title, above] of Object.entries(orders)) {
      test(title, () => assertRefused({ ...MODULES, "entry.ts": sensor("return 1;", { above }) }));
    }
  });

  test('compiles where the module a type written `import("...")` names is clean', () => {
    const files = {
      "helper.ts": "export type A = number;",
      "entry.ts": sensor('const v: import("./helper").A = 2; return v;'),
    };
    assertRuns(files, 2);
  });

  test("compiles where the file whose declarations are global is clean, and what it names", () => {
    const files = {
      "helper.ts": "export type A = number;",
      "globals.ts": 'type Named = import("./helper").A;',
      "entry.ts": sensor("const v: Named = 3; return v;"),
    };
    assertRuns(files, 3);
  });

  // The ambient files are visited as every file with global declarations is. A
  // problem inside one is the host's, and withholds no entry.
  test("is not withheld for a problem in an ambient file, beside a failed file it does not reach", () => {
    const project = newProject(mkUserSourceHost(), [
      { path: "more.d.ts", content: "declare const g: Missing;\ninterface Loose { v: any; n: number }" },
    ]);
    const files = { "helper.ts": "export type A = @any@any;", "entry.ts": sensor("return 1;") };
    project.setFiles(new Map(Object.entries(sourcesOf(files))));
    const result = project.compileAll();
    assert.deepEqual([...result.tsErrors], []);
    assertMarked(result, files);
    assert.ok(result.results.get("entry.ts")?.program);
  });

  test("keeps its last good program while a file with global declarations is refused, and compiles again", () => {
    const project = newProject(mkUserSourceHost());
    project.updateFile(
      "entry.ts",
      sensor("const v: A = 1; return v;").replace('name: "s"', 'id: "tile-id", name: "s"')
    );
    const compile = (globals: string) => {
      project.updateFile("globals.ts", readMarks(globals).source);
      return project.compileAll().results.get("entry.ts");
    };

    const first = compile("type A = number;");
    assert.ok(first?.program);
    assert.deepEqual(first.diagnostics, []);

    const broken = compile("type A = @any@any;");
    assert.deepEqual(
      broken?.diagnostics.map((d) => placed(d.code, d.line, d.column)),
      [NO_POSITION]
    );
    assert.equal(broken?.program, first.program);

    const mended = compile("type A = number;");
    assert.ok(mended?.program);
    assert.notEqual(mended.program, first.program);
    assert.deepEqual(mended.diagnostics, []);
  });
});

describe("a module with a `.ts` file and a `.d.ts` file", () => {
  for (const base of ["helper", "helper/index"]) {
    const files = {
      [`${base}.ts`]: "export interface P { x: number }\nexport const p: P = { x: 3 };",
      [`${base}.d.ts`]: "export interface P { x: string }",
    };
    const above = 'import { p, type P } from "./helper";';

    test(`is typed from \`${base}.ts\``, () => {
      assertRuns({ ...files, "entry.ts": sensor("const q: P = p; return q.x;", { above }) }, 3);
      assertTypeScriptError({
        ...files,
        "entry.ts": sensor("const s: string = p.x; return s.length;", { above }),
      });
    });
  }

  // `other.ts` brings the declaration file into the program.
  test("compiles an import of it beside a refused construct in the `.d.ts`", () => {
    const files = {
      "helper.ts": "export type A = number;",
      "helper.d.ts": "export type A = @any@any;",
      "other.ts": '/// <reference path="./helper.d.ts" />\nexport type Kept = number;',
      "entry.ts": sensor("const v: A = 1; return v;", { above: 'import type { A } from "./helper";' }),
    };
    assertRefused(files);
    assert.ok(compileUserSources(sourcesOf(files)).results.get("entry.ts")?.program);
  });
});

/**
 * Each construct inside each kind of declaration, in each layout of the
 * declaration and its use. A cast is an expression, so an interface, a type alias
 * and the type of a class field hold none. The `declare` that is refused is a
 * modifier of a module-level statement, so it is a declaration of its own here.
 */
describe("a refused construct inside each kind of declaration", () => {
  /** What the expressions below read; a module-level part of the file that holds the declaration. */
  const VALUES = 'const U: unknown = 1;\nconst V: number | string = 1;\nconst N: unknown = "number";';
  const NUMBERS: Record<string, string> = {
    any: "(1 as @any@any)",
    cast: "(@cast@U as number)",
    angle: "(@angle@<number>V)",
  };
  const FIELD_TYPES: Record<string, string> = {
    any: '("number" as @any@any)',
    cast: '(@cast@N as "number")',
    angle: '(@angle@<"number">"number")',
  };
  const TYPES: Record<string, string> = { any: "@any@any" };

  /** Each kind of declaration of `Decl`: the text around the construct, a use of `Decl`, and the constructs. */
  const KINDS: Record<
    string,
    { decl: (construct: string) => string; use: string; constructs: Record<string, string> }
  > = {
    "the type of a class field": {
      decl: (type) => `class Decl { f: ${type} = 1; }`,
      use: "const d = new Decl();",
      constructs: TYPES,
    },
    "the value of a class field": {
      decl: (value) => `class Decl { f: number = ${value}; }`,
      use: "const d = new Decl();",
      constructs: NUMBERS,
    },
    "a class constructor": {
      decl: (value) => `class Decl { f: number; constructor() { this.f = ${value}; } }`,
      use: "const d = new Decl();",
      constructs: NUMBERS,
    },
    "a class method": {
      decl: (value) => `class Decl { m(): number { return ${value}; } }`,
      use: "const d = new Decl().m();",
      constructs: NUMBERS,
    },
    "a class getter": {
      decl: (value) => `class Decl { get g(): number { return ${value}; } }`,
      use: "const d = new Decl().g;",
      constructs: NUMBERS,
    },
    "an interface": {
      decl: (type) => `interface Decl { v?: ${type} }`,
      use: "const d: Decl = {};",
      constructs: TYPES,
    },
    "a type alias": {
      decl: (type) => `type Decl = { v?: ${type} } | undefined;`,
      use: "const d: Decl = undefined;",
      constructs: TYPES,
    },
    "a field of a `StructType`": {
      decl: (type) => `const Decl = StructType({ name: "Decl", fields: { a: ${type}, b: "number" } });`,
      use: "const d = Decl;",
      constructs: FIELD_TYPES,
    },
    "the state of a System": {
      decl: (value) => `const Decl = System({ name: "decl", state: { n: ${value} } });`,
      use: "const d = Decl.n;",
      constructs: NUMBERS,
    },
    "`think` of a System": {
      decl: (value) =>
        `const Decl = System({ name: "decl", state: { n: 1 }, think(ctx: Context) { this.n = ${value}; } });`,
      use: "const d = Decl.n;",
      constructs: NUMBERS,
    },
    "a method of a System": {
      decl: (value) => `const Decl = System({ name: "decl", state: { n: 1 }, m(): number { return ${value}; } });`,
      use: "const d = Decl.m();",
      constructs: NUMBERS,
    },
    "the value of an enum member": {
      decl: (value) => `enum Decl { A = ${value} }`,
      use: "const d = Decl.A;",
      constructs: NUMBERS,
    },
    "a function": {
      decl: (value) => `function Decl(): number { return ${value}; }`,
      use: "const d = Decl();",
      constructs: NUMBERS,
    },
    "a `declare`": {
      decl: (declaration) => declaration,
      use: "const d = Decl;",
      constructs: {
        const: "@declare@declare const Decl: number;",
        function: "@declare@declare function Decl(): number;",
        class: "@declare@declare class Decl { x: number; }",
        enum: "@declare@declare enum Decl { A = 1 }",
      },
    },
  };

  /** `decl` with `export` before it; the mark of a `declare` stays before that word. */
  const exported = (decl: string) => `export ${decl}`;
  const tile = (use: string) =>
    `export default Sensor({ name: "s", onExecute(ctx: Context): number { ${use} return 1; } });`;

  /** The files of each layout of the declaration `decl` and the statement `use`. */
  const LAYOUTS: Record<string, (decl: string, use: string) => Files> = {
    "above its use": (decl, use) => ({ "entry.ts": [IMPORT, VALUES, decl, tile(use)].join("\n") }),
    "below its use": (decl, use) => ({ "entry.ts": [IMPORT, VALUES, tile(use), decl].join("\n") }),
    "imported by its use": (decl, use) => ({
      "defs.ts": [IMPORT, VALUES, exported(decl)].join("\n"),
      "entry.ts": [IMPORT, 'import { Decl } from @imports@"./defs";', tile(use)].join("\n"),
    }),
    "in a tile's file, imported by another tile": (decl, use) => ({
      "entry.ts": [IMPORT, VALUES, exported(decl), tile(use)].join("\n"),
      "other.ts": [IMPORT, 'import { Decl } from @imports@"./entry";', tile(use)].join("\n"),
    }),
  };

  for (const [kind, { decl, use, constructs }] of Object.entries(KINDS)) {
    for (const [construct, text] of Object.entries(constructs)) {
      test(`${kind}, ${construct}`, () => {
        for (const layout of Object.values(LAYOUTS)) assertRefused(layout(decl(text), use));
      });
    }
  }

  const BODIES: Record<string, (value: string) => string> = {
    "`convert` of a conversion": (value) =>
      `export default Conversion({ id: "conv-id", from: NumberType, to: BufferType, cost: 1, convert(value: number): Buffer { return Buffer.from([${value}]); } });`,
    "`onSignal` of a shaper": (value) =>
      `export default Shaper({ name: "h", onSignal(ctx: Context, signal: boolean): boolean { const n: number = ${value}; return signal; } });`,
  };
  for (const [kind, body] of Object.entries(BODIES)) {
    test(`${kind}, itself and in a function it imports`, () => {
      for (const value of Object.values(NUMBERS)) {
        assertRefused({ "entry.ts": [IMPORT, VALUES, body(value)].join("\n") });
        assertRefused({
          "defs.ts": [VALUES, `export function give(): number { return ${value}; }`].join("\n"),
          "entry.ts": [IMPORT, 'import { give } from @imports@"./defs";', body("give()")].join("\n"),
        });
      }
    });

    test(`${kind}, beside a \`declare\` above and below it`, () => {
      const declaration = "@declare@declare const g: number;";
      assertRefused({ "entry.ts": [IMPORT, declaration, body("g")].join("\n") });
      assertRefused({ "entry.ts": [IMPORT, body("g"), declaration].join("\n") });
    });
  }
});
