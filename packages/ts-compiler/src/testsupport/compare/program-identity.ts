import { createHash } from "node:crypto";
import { Dict, List, UniqueSet } from "@wendoo/core";
import { type BufferValue, bufferToHex, type FunctionBytecode, NativeType, Op } from "@wendoo/core/runtime";
import type { UserAuthoredProgram } from "../../compiler/types.js";

/**
 * The part of a program a field belongs to:
 *
 * - `functions`, `constants`, `types` and `frame` are its code, `frame` being
 *   what is in none of the other three;
 * - `surface` is what a brain, the linker or the registration reads beside it;
 * - `none` is what no comparison looks at: an id each compile makes, debug
 *   information, and text and pictures for display.
 */
type ProgramPart = "functions" | "constants" | "types" | "frame" | "surface" | "none";

const PART_OF_FIELD: Readonly<Record<keyof UserAuthoredProgram, ProgramPart>> = {
  functions: "functions",
  constantPools: "constants",
  types: "types",

  version: "frame",
  variableNames: "frame",
  variableInitValues: "frame",
  entryPoint: "frame",
  entryFuncId: "frame",
  initializerFuncId: "frame",
  activationFuncId: "frame",
  deactivationFuncId: "frame",
  numStateSlots: "frame",
  isAsync: "frame",
  artifactSystems: "frame",
  actions: "frame",
  ruleFuncIds: "frame",
  ruleAncestors: "frame",
  systems: "frame",

  key: "surface",
  id: "surface",
  projectNamespace: "surface",
  kind: "surface",
  name: "surface",
  callDef: "surface",
  outputType: "surface",
  args: "surface",
  outputs: "surface",
  headOnly: "surface",
  presenceGated: "surface",
  consumesWhenResult: "surface",
  shaper: "surface",
  canRepeat: "surface",
  capabilities: "surface",
  structTypes: "surface",
  conversion: "surface",

  revisionId: "none",
  debugMetadata: "none",
  label: "none",
  iconUrl: "none",
  docsMarkdown: "none",
  tags: "none",
};

/** The display fields of an argument, an output or a struct type, which belong to no part. */
const DISPLAY_FIELDS: readonly string[] = ["label", "icon", "iconSpan", "iconUrl", "variableDisplay", "docs", "tags"];

/** The part of `field`. A build can have a field the table does not name; it counts as `surface`. */
function partOf(field: string): ProgramPart {
  return (PART_OF_FIELD as Readonly<Record<string, ProgramPart | undefined>>)[field] ?? "surface";
}

/**
 * Which program a row compiled to on one build. The `listing` of a function and
 * every part but `code` is the digest `ProgramListings` holds its lines under.
 */
export interface ProgramIdentity {
  /** The digest of the whole code: two programs are the same bytecode when these are equal. */
  code: string;
  /** The functions in the order of the program. The name is part of the code. */
  functions: { name: string; listing: string }[];
  constants: string;
  types: string;
  /** Entry points, state slots, Systems and the other fields of the code. */
  frame: string;
  /** The declaration of the tile; no part of the code. */
  surface: string;
}

/**
 * Listings by digest. One is the lines of a part of a program: of a function
 * its counts, then an instruction a line; of any other part an entry or a
 * field a line.
 */
export type ProgramListings = Record<string, readonly string[]>;

function digestOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * One text for equal data: the elements of a list, a map or a set in their
 * order, the fields of an object sorted by name without the undefined ones and
 * without `omitted`. Throws on an object that is no data.
 */
function dataText(value: unknown, omitted: readonly string[] = []): string {
  const text = (inner: unknown): string => dataText(inner, omitted);
  if (typeof value === "string") return JSON.stringify(value);
  if (Object.is(value, -0)) return "-0";
  if (typeof value === "function") throw new Error("a program holds a JavaScript function");
  if (typeof value !== "object" || value === null) return String(value);
  if (value instanceof List || value instanceof UniqueSet) return text(value.toArray());
  if (Array.isArray(value)) return `[${value.map(text).join(", ")}]`;
  if (value instanceof Dict) {
    const entries: string[] = [];
    value.forEach((entry: unknown, key: unknown) => {
      entries.push(`${text(key)} => ${text(entry)}`);
    });
    return `{${entries.join(", ")}}`;
  }
  if ((value as { t?: unknown }).t === NativeType.Buffer) return `buffer ${bufferToHex(value as BufferValue)}`;
  if (Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error(`a program holds an object of the class ${value.constructor?.name}`);
  }
  const fields = Object.entries(value)
    .filter(([name, field]) => field !== undefined && !omitted.includes(name))
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${fields.map(([name, field]) => `${name}: ${text(field)}`).join(", ")}}`;
}

function functionLines({ code, name: _name, ...counts }: FunctionBytecode): string[] {
  return [
    dataText(counts),
    ...code.toArray().map(({ op, ...operands }) => {
      const given = [operands.a, operands.b, operands.c];
      while (given.length > 0 && given.at(-1) === undefined) given.pop();
      return [Op[op] ?? `opcode ${op}`, ...given.map((operand) => operand ?? "-")].join(" ");
    }),
  ];
}

/**
 * The identity of `program`, whose listings are added to `listings`. Take it
 * before the program is registered or run.
 */
export function programIdentity(program: UserAuthoredProgram, listings: ProgramListings): ProgramIdentity {
  const listed = (lines: readonly string[]): string => {
    const digest = digestOf(lines.join("\n"));
    listings[digest] = lines;
    return digest;
  };
  const fieldsOf = (part: ProgramPart, omitted?: readonly string[]): string[] =>
    Object.entries(program)
      .filter(([name, field]) => field !== undefined && partOf(name) === part)
      .map(([name, field]) => `${name}: ${dataText(field, omitted)}`)
      .sort();

  const { numbers, strings, values } = program.constantPools;
  const parts = {
    functions: program.functions
      .toArray()
      .map((fn) => ({ name: fn.name ?? "(no name)", listing: listed(functionLines(fn)) })),
    constants: listed(
      Object.entries({ number: numbers, string: strings, value: values }).flatMap(([pool, constants]) =>
        (constants.toArray() as unknown[]).map((constant, i) => `${pool} ${i}: ${dataText(constant)}`)
      )
    ),
    types: listed((program.types?.toArray() ?? []).map((type, i) => `${i}: ${dataText(type)}`)),
    frame: listed(fieldsOf("frame")),
  };
  return { code: digestOf(dataText(parts)), ...parts, surface: listed(fieldsOf("surface", DISPLAY_FIELDS)) };
}
