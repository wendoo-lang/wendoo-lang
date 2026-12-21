/**
 * The interaction sweep of a shaper's `input` and `output` with the
 * name-keyed type kinds. Each member is written and resolved as a sensor's
 * `returnType` is, so each combination ends where `returnType` ends:
 *
 * - A value reference (an enum, a `StructType` binding) resolves to the
 *   declaring module's type, same module or imported. Declared below the
 *   config, it is TypeScript's own use-before-declaration error.
 * - A class, an interface and a type alias are no value of a type the member
 *   accepts: TypeScript reports the reference.
 * - A string names a type of each of the five kinds in the module that
 *   declares it, above or below the config; it names no type of another
 *   module, which the compiler reports as an unknown type
 *   (`UnresolvedTypeReference`).
 * - The spellings `number?`, `number | undefined`, `number | string`,
 *   `number[]` and `List<number>` name no type, so each is an unknown type.
 *   The one list type a name spells, `AnyList`, holds `any`, which no
 *   `onSignal` can read or return (`shaper-decl.spec.ts`).
 *
 * Each case compiles `tile.ts`, with the type `Mood` declared in it above or
 * below the config or imported from `mood.ts`. The body annotates `signal`
 * (or its return) with `Mood`, since a reference that is not a type token
 * gives TypeScript no type to infer it from.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { UserTileProject } from "./compile.js";
import { CompileDiagCode } from "./diag-codes.js";
import { qualifiedClassName } from "./symbol-keys.js";

const services = __test__createBrainServices();

const HEADER = `import { Shaper, NumberType, StructType, type StructOf, type Context } from "wendoo";\n`;

/** The declaration of `Mood` for each kind. */
const kDeclarations: Record<string, string> = {
  enum: "export enum Mood { Calm, Cross }",
  StructType:
    'export const Mood = StructType({ name: "mood", fields: { x: NumberType } });\nexport type Mood = StructOf<typeof Mood>;',
  class: "export class Mood { x = 0; }",
  interface: "export interface Mood { x: number }",
  "type alias": "export type Mood = { x: number };",
};

type Layout = "above" | "below" | "imported";

/** A shaper whose `member` names `Mood` written as `reference`. */
function shaperSource(member: "input" | "output", reference: string): string {
  return member === "input"
    ? `export default Shaper({ name: "s", input: ${reference}, output: NumberType, onSignal(ctx: Context, v: Mood): number { return 1; } });`
    : `export default Shaper({ name: "s", output: ${reference}, onSignal(ctx: Context, v: boolean): Mood | undefined { return undefined; } });`;
}

/** The files of one case. */
function filesOf(kind: string, layout: Layout, shaper: string): Map<string, string> {
  const declaration = kDeclarations[kind]!;
  switch (layout) {
    case "above":
      return new Map([["tile.ts", `${HEADER}${declaration}\n${shaper}\n`]]);
    case "below":
      return new Map([["tile.ts", `${HEADER}${shaper}\n${declaration}\n`]]);
    case "imported":
      return new Map([
        ["mood.ts", `import { NumberType, StructType, type StructOf } from "wendoo";\n${declaration}\n`],
        ["tile.ts", `${HEADER}import { Mood } from "./mood";\n${shaper}\n`],
      ]);
  }
}

/** The diagnostic codes of `tile.ts`, TypeScript's first, and its program. */
function compile(files: Map<string, string>) {
  const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
  project.setFiles(files);
  const result = project.compileAll();
  const entry = result.results.get("tile.ts");
  const codes = [...(result.tsErrors.get("tile.ts") ?? []), ...(entry?.diagnostics ?? [])].map((d) => d.code);
  return { codes, program: entry?.program };
}

/** `works`, or the distinct diagnostic codes a case is blocked with. */
type Outcome = "works" | readonly number[];

const TS = CompileDiagCode.TypeScriptError;
const UNKNOWN = CompileDiagCode.UnresolvedTypeReference;

/** Each kind, reference form and layout, with the outcome both members share. */
const kCases: { kind: string; reference: string; layout: Layout; outcome: Outcome }[] = [
  { kind: "enum", reference: "Mood", layout: "above", outcome: "works" },
  { kind: "enum", reference: "Mood", layout: "below", outcome: [TS] },
  { kind: "enum", reference: "Mood", layout: "imported", outcome: "works" },
  { kind: "enum", reference: '"Mood"', layout: "above", outcome: "works" },
  { kind: "enum", reference: '"Mood"', layout: "below", outcome: "works" },
  { kind: "enum", reference: '"Mood"', layout: "imported", outcome: [UNKNOWN] },
  { kind: "StructType", reference: "Mood", layout: "above", outcome: "works" },
  { kind: "StructType", reference: "Mood", layout: "below", outcome: [TS] },
  { kind: "StructType", reference: "Mood", layout: "imported", outcome: "works" },
  { kind: "StructType", reference: '"Mood"', layout: "above", outcome: "works" },
  { kind: "StructType", reference: '"Mood"', layout: "below", outcome: "works" },
  { kind: "StructType", reference: '"Mood"', layout: "imported", outcome: [UNKNOWN] },
  { kind: "class", reference: "Mood", layout: "above", outcome: [TS] },
  { kind: "class", reference: "Mood", layout: "below", outcome: [TS] },
  { kind: "class", reference: "Mood", layout: "imported", outcome: [TS] },
  { kind: "class", reference: '"Mood"', layout: "above", outcome: "works" },
  { kind: "class", reference: '"Mood"', layout: "below", outcome: "works" },
  { kind: "class", reference: '"Mood"', layout: "imported", outcome: [UNKNOWN] },
  { kind: "interface", reference: "Mood", layout: "above", outcome: [TS] },
  { kind: "interface", reference: "Mood", layout: "below", outcome: [TS] },
  { kind: "interface", reference: "Mood", layout: "imported", outcome: [TS] },
  { kind: "interface", reference: '"Mood"', layout: "above", outcome: "works" },
  { kind: "interface", reference: '"Mood"', layout: "below", outcome: "works" },
  { kind: "interface", reference: '"Mood"', layout: "imported", outcome: [UNKNOWN] },
  { kind: "type alias", reference: "Mood", layout: "above", outcome: [TS] },
  { kind: "type alias", reference: "Mood", layout: "below", outcome: [TS] },
  { kind: "type alias", reference: "Mood", layout: "imported", outcome: [TS] },
  { kind: "type alias", reference: '"Mood"', layout: "above", outcome: "works" },
  { kind: "type alias", reference: '"Mood"', layout: "below", outcome: "works" },
  { kind: "type alias", reference: '"Mood"', layout: "imported", outcome: [UNKNOWN] },
];

describe("a shaper's input and output with each name-keyed type kind", () => {
  for (const { kind, reference, layout, outcome } of kCases) {
    for (const member of ["input", "output"] as const) {
      const name = `${member}: ${kind} named by ${reference.startsWith('"') ? "a string" : "its binding"}, ${layout}`;
      test(`${name} ${outcome === "works" ? "works" : "is blocked"}`, () => {
        const { codes, program } = compile(filesOf(kind, layout, shaperSource(member, reference)));
        if (outcome !== "works") {
          assert.deepStrictEqual([...new Set(codes)], outcome);
          return;
        }
        assert.deepStrictEqual(codes, []);
        const declaringFile = layout === "imported" ? "/mood.ts" : "/tile.ts";
        const moodType = services.runtime.types.resolveByName(
          qualifiedClassName(TEST_PROJECT_NAMESPACE, declaringFile, "Mood")
        );
        assert.ok(moodType, "expected Mood to be registered");
        const signature = program?.shaper;
        assert.ok(signature, "expected a shaper program");
        if (member === "input") {
          assert.equal(signature.reads === "value" ? signature.inputType : undefined, moodType);
        } else {
          assert.equal(signature.produces === "value" ? signature.outputType : undefined, moodType);
        }
      });
    }
  }
});

describe("a type name spelling a nullable, a union or a list type names no type", () => {
  for (const spelling of ["number?", "number | undefined", "number | string", "number[]", "List<number>"]) {
    for (const member of ["input", "output"] as const) {
      test(`${member}: "${spelling}"`, () => {
        const shaper =
          member === "input"
            ? `export default Shaper({ name: "s", input: "${spelling}", output: NumberType, onSignal(ctx: Context, v: number): number { return 1; } });`
            : `export default Shaper({ name: "s", output: "${spelling}", onSignal(ctx: Context, v: boolean): number { return 1; } });`;
        const { codes } = compile(new Map([["tile.ts", `${HEADER}${shaper}\n`]]));
        assert.deepStrictEqual(codes, [UNKNOWN]);
      });
    }
  }
});

describe("nullable and union spellings in onSignal", () => {
  test("a nullable signal and a nullable return are judged by their type with undefined and null removed", () => {
    const { codes } = compile(
      new Map([
        [
          "tile.ts",
          `${HEADER}export default Shaper({ name: "s", input: NumberType, output: NumberType, onSignal(ctx: Context, v: number | undefined): number | null { return null; } });\n`,
        ],
      ])
    );
    assert.deepStrictEqual(codes, []);
  });

  test("a signal annotated with a union wider than the input type is reported", () => {
    const { codes } = compile(
      new Map([
        [
          "tile.ts",
          `${HEADER}export default Shaper({ name: "s", input: NumberType, output: NumberType, onSignal(ctx: Context, v: number | string): number { return 1; } });\n`,
        ],
      ])
    );
    assert.deepStrictEqual(codes, [CompileDiagCode.ShaperSignalTypeMismatch]);
  });
});
