import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { stream } from "@wendoo/core";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import type { Instr, LinkedBrainProgram, LinkedBrainProgramJson, NumberPrecision } from "@wendoo/core/runtime";
import {
  BrainRuntime,
  linkedBrainProgramFromBytes,
  linkedBrainProgramFromJson,
  linkedBrainProgramToBytes,
  linkedBrainProgramToJson,
  Op,
} from "@wendoo/core/runtime";
import { type CorpusCaseEntry, manifestEntry, programBinPath, programJsonPath, tracePath } from "./corpus";
import { createConformanceEnvironment } from "./environment";
import {
  CONFORMANCE_PROFILE_ID,
  CONFORMANCE_SCHEDULER_CONFIG,
  ConformanceRandomStream,
  ConformanceWorld,
} from "./profile";
import { ObservableTraceWriter, observableTraceVmEvents } from "./trace";

/**
 * Environment variable that puts the corpus into regeneration mode. Set it to
 * `1` to rewrite every committed artifact from a fresh build.
 */
export const REGENERATE_GOLDENS_ENV = "WENDOO_REGENERATE_GOLDENS";

/** Paths written since the process started, oldest first. */
const writtenPaths: string[] = [];

/**
 * True when the caller should write the artifact at `path`: always in
 * regeneration mode, otherwise only when the artifact does not yet exist.
 *
 * @param path - Absolute path of the artifact the caller is about to write.
 */
export function shouldWriteGolden(path: string): boolean {
  return process.env[REGENERATE_GOLDENS_ENV] === "1" || !existsSync(path);
}

/** Absolute paths this process has written to the corpus, oldest first. */
export function goldenWrites(): readonly string[] {
  return writtenPaths;
}

function writeGolden(path: string, contents: string | Uint8Array): void {
  if (!shouldWriteGolden(path)) {
    return;
  }
  writeFileSync(path, contents);
  writtenPaths.push(path);
}

/**
 * One conformance case: its manifest id and the brain it authors. `build`
 * constructs the brain through the tile APIs against `environment`.
 */
export interface ConformanceCase {
  /** Manifest id of the case; the basename its artifacts are filed under. */
  readonly id: string;
  /** Authors the case's brain in `environment`. */
  build(environment: WendooEnvironment): IBrainDef;
}

/** The artifacts a case owns at one precision, as generated and as committed. */
export interface MintedVariant {
  /** Precision the variant is minted at. */
  readonly precision: NumberPrecision;
  /** Wire binary encoded from the committed compiled-program JSON. */
  readonly generatedProgramBytes: Uint8Array;
  /** Wire binary read back from the corpus. */
  readonly committedProgramBytes: Uint8Array;
  /** Trace rendered by replaying the committed binary over the manifest schedule. */
  readonly trace: string;
  /** Trace rendered by a second, independent replay of the same binary. */
  readonly traceRerun: string;
  /** Trace read back from the corpus. */
  readonly committedTrace: string;
}

/** Everything one minting pass produced for a case. */
export interface MintedCase {
  /** The case's manifest entry. */
  readonly entry: CorpusCaseEntry;
  /** Compiled-program JSON serialized from a fresh authoring pass. */
  readonly generatedProgramJson: string;
  /** Compiled-program JSON read back from the corpus. */
  readonly committedProgramJson: string;
  /** Linked program hydrated from the committed JSON: the compiled output every assertion reads. */
  readonly program: LinkedBrainProgram;
  /** One entry per precision the manifest declares for the case, in manifest order. */
  readonly variants: readonly MintedVariant[];
}

/** Serializes a linked program as the canonical compiled-program JSON text. */
function serializeProgramJson(program: LinkedBrainProgram): string {
  return `${JSON.stringify(linkedBrainProgramToJson(program), null, 2)}\n`;
}

/** Authors, compiles, and links `def`'s brain. Throws when the brain does not link. */
function linkCase(def: ConformanceCase): LinkedBrainProgram {
  const environment = createConformanceEnvironment("f64");
  const built = environment.linkBrain(def.build(environment));
  if (!built.program) {
    const messages: string[] = [];
    for (let i = 0; i < built.diagnostics.size(); i++) {
      messages.push(built.diagnostics.get(i)!.message);
    }
    throw new Error(`case '${def.id}' did not link: ${messages.join("; ")}`);
  }
  return built.program;
}

/**
 * Replays `bytes` over `schedule` and returns the rendered observable trace.
 * The run reads nothing outside the decoded program, the schedule, a fresh
 * {@link ConformanceWorld}, and a fresh {@link ConformanceRandomStream} every
 * random read draws from.
 *
 * @param bytes - Wire binary of the case's compiled program.
 * @param precision - Numeric precision the run computes and renders at.
 * @param schedule - Tick advances in milliseconds, one think per entry.
 */
export function runTrace(bytes: Uint8Array, precision: NumberPrecision, schedule: readonly number[]): string {
  const environment = createConformanceEnvironment(precision, new ConformanceRandomStream());
  const decoded = linkedBrainProgramFromBytes(stream.byteArrayFromUint8Array(bytes), {
    precision,
    typeRegistry: environment.brainServices.runtime.types,
  });
  assert.equal(decoded.profileId, CONFORMANCE_PROFILE_ID, "binary envelope carries the conformance profile id");

  const writer = new ObservableTraceWriter({ profileId: CONFORMANCE_PROFILE_ID, precision });
  const world = new ConformanceWorld();
  const services = environment.brainServices;
  const runtime = new BrainRuntime(
    decoded.program.program,
    decoded.program.pages,
    { runtime: services.runtime, shared: services.shared, app: services.app },
    world,
    undefined,
    observableTraceVmEvents(writer),
    CONFORMANCE_SCHEDULER_CONFIG
  );
  runtime.startup();

  let lastThinkTimeMs = 0;
  for (const [index, advanceMs] of schedule.entries()) {
    const ordinal = index + 1;
    const timeMs = lastThinkTimeMs + advanceMs;
    writer.tick(ordinal, timeMs, lastThinkTimeMs === 0 ? 0 : timeMs - lastThinkTimeMs);
    world.settleDue(ordinal);
    runtime.think(timeMs);
    lastThinkTimeMs = timeMs;
  }
  return writer.render();
}

/**
 * Derives everything downstream of a case's committed compiled-program JSON:
 * the wire binary of each declared precision, and the trace each binary
 * renders over the manifest schedule, replayed twice. Writes any of those
 * artifacts the corpus is missing, and nothing at all when they are all
 * present and the corpus is not in regeneration mode.
 *
 * @param entry - Manifest entry of the case to derive.
 */
export function remintFromCommittedProgram(entry: CorpusCaseEntry): Omit<MintedCase, "generatedProgramJson"> {
  const committedProgramJson = readFileSync(programJsonPath(entry.id), "utf8");
  const program = linkedBrainProgramFromJson(JSON.parse(committedProgramJson) as LinkedBrainProgramJson);

  const environment = createConformanceEnvironment("f64");
  const variants: MintedVariant[] = [];
  for (const precision of entry.precisions) {
    const binPath = programBinPath(entry.id, precision);
    const generatedProgramBytes = stream.byteArrayToUint8Array(
      linkedBrainProgramToBytes(program, {
        profileId: CONFORMANCE_PROFILE_ID,
        precision,
        typeRegistry: environment.brainServices.runtime.types,
      })
    ) as Uint8Array;
    writeGolden(binPath, generatedProgramBytes);
    const committedProgramBytes = new Uint8Array(readFileSync(binPath));

    const trace = runTrace(committedProgramBytes, precision, entry.schedule);
    const traceRerun = runTrace(committedProgramBytes, precision, entry.schedule);
    const textPath = tracePath(entry.id, precision);
    writeGolden(textPath, trace);
    variants.push({
      precision,
      generatedProgramBytes,
      committedProgramBytes,
      trace,
      traceRerun,
      committedTrace: readFileSync(textPath, "utf8"),
    });
  }

  return { entry, committedProgramJson, program, variants };
}

/**
 * Mints `def`: authors and compiles the brain, writes the compiled-program
 * JSON if the corpus is missing it, then derives the binary and the trace of
 * each declared precision from the committed JSON. Writes nothing when every
 * artifact is already committed and the corpus is not in regeneration mode.
 *
 * @param def - The case to mint.
 */
export function mintCase(def: ConformanceCase): MintedCase {
  const entry = manifestEntry(def.id);
  const generatedProgramJson = serializeProgramJson(linkCase(def));
  writeGolden(programJsonPath(entry.id), generatedProgramJson);
  return { ...remintFromCommittedProgram(entry), generatedProgramJson };
}

/**
 * Asserts the invariants every corpus case carries: the compiled program, the
 * wire binary, and the rendered trace of each precision match the committed
 * artifacts byte for byte, and two independent replays of one binary render
 * the same trace.
 *
 * @param minted - The case's minting result.
 */
export function assertCaseIsStable(minted: MintedCase): void {
  assert.equal(
    minted.committedProgramJson,
    minted.generatedProgramJson,
    `${minted.entry.id}.program.json does not match a fresh authoring pass`
  );
  for (const variant of minted.variants) {
    assert.deepEqual(
      variant.committedProgramBytes,
      variant.generatedProgramBytes,
      `${minted.entry.id}.${variant.precision}.program.bin is not byte-stable`
    );
    assert.equal(
      variant.traceRerun,
      variant.trace,
      `${minted.entry.id}.${variant.precision}: two fresh runs must render byte-identical traces`
    );
    assert.equal(
      variant.committedTrace,
      variant.trace,
      `${minted.entry.id}.${variant.precision}.trace is not byte-stable`
    );
  }
}

/** Every instruction of every function of `program`, in function then program order. */
export function compiledInstructions(program: LinkedBrainProgram): Instr[] {
  const out: Instr[] = [];
  const functions = program.program.functions;
  for (let i = 0; i < functions.size(); i++) {
    const code = functions.get(i)!.code;
    for (let j = 0; j < code.size(); j++) {
      out.push(code.get(j)!);
    }
  }
  return out;
}

/**
 * Asserts `program`'s compiled bytecode carries an instruction with each
 * required opcode and, where given, operand `a`.
 *
 * @param program - Compiled program to scan.
 * @param required - Opcode (and optional first operand) each assertion demands.
 */
export function assertCompiledOps(
  program: LinkedBrainProgram,
  required: readonly { readonly op: number; readonly a?: number }[]
): void {
  const seen = compiledInstructions(program);
  for (const want of required) {
    assert.ok(
      seen.some((instr) => instr.op === want.op && (want.a === undefined || instr.a === want.a)),
      `compiled bytecode should carry op ${want.op}${want.a === undefined ? "" : ` operand ${want.a}`}`
    );
  }
}

/** The word `compiledStructOps` writes for each instruction that accesses a field by name. */
const FIELD_ACCESS_WORDS = new Map<number, string>([
  [Op.GET_FIELD, "get"],
  [Op.SET_FIELD, "set"],
  [Op.SET_FIELD_BACK, "back"],
]);

/**
 * The struct field reads, field stores, stores back, deep copies and type
 * tests of `program`'s compiled bytecode, in function then program order, as
 * `get <field>`, `set <field>`, `back <field>`, `copy` and `is <type id>`. A
 * field's name is the string constant pushed right before `GET_FIELD`, and
 * before the `SWAP` that `SET_FIELD` and `SET_FIELD_BACK` follow; an access
 * whose name is no string constant there fails an assertion.
 */
export function compiledStructOps(program: LinkedBrainProgram): string[] {
  const out: string[] = [];
  const { functions, constantPools, types } = program.program;
  for (let i = 0; i < functions.size(); i++) {
    const code = functions.get(i)!.code;
    for (let j = 0; j < code.size(); j++) {
      const { op, a } = code.get(j)!;
      if (op === Op.STRUCT_DEEP_COPY) out.push("copy");
      if (op === Op.INSTANCE_OF) out.push(`is ${types!.get(a!).typeId}`);
      const access = FIELD_ACCESS_WORDS.get(op);
      if (access === undefined) continue;
      const name = code.get(op === Op.GET_FIELD ? j - 1 : j - 2);
      assert.ok(name?.op === Op.PUSH_CONST_STR, "a field access takes its name from a string constant");
      out.push(`${access} ${constantPools.strings.get(name.a!)}`);
    }
  }
  return out;
}

/**
 * Asserts `program`'s compiled bytecode carries each required struct
 * operation, written as `compiledStructOps` writes it.
 */
export function assertCompiledStructOps(program: LinkedBrainProgram, required: readonly string[]): void {
  const seen = compiledStructOps(program);
  for (const want of required) {
    assert.ok(seen.includes(want), `compiled bytecode should carry \`${want}\`: ${seen.join(", ")}`);
  }
}

/**
 * The `number <bits>` value token of `value` at `precision`, as the trace
 * renders it: the raw IEEE bit pattern in lowercase hex, eight digits at f32
 * and sixteen at f64.
 *
 * @param value - Number the token renders.
 * @param precision - Precision the trace renders numbers at.
 */
export function numberToken(value: number, precision: NumberPrecision): string {
  if (precision === "f32") {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value);
    return `number ${view.getUint32(0).toString(16).padStart(8, "0")}`;
  }
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  return `number ${view.getUint32(0).toString(16).padStart(8, "0")}${view.getUint32(4).toString(16).padStart(8, "0")}`;
}

/** The lines of `trace` that begin with `prefix`, in emission order. */
export function traceLines(trace: string, prefix: string): string[] {
  return trace.split("\n").filter((line) => line.startsWith(prefix));
}

/**
 * The event lines of `trace` grouped by the think they were emitted in, in
 * tick order: entry `i` holds the lines between the `tick` line of ordinal
 * `i + 1` and the next one. A think with no observable effect contributes an
 * empty entry, and the header lines belong to no think.
 *
 * @param trace - Rendered observable trace to group.
 */
export function traceEventsByTick(trace: string): string[][] {
  const ticks: string[][] = [];
  for (const line of trace.split("\n")) {
    if (line.startsWith("tick ")) {
      ticks.push([]);
      continue;
    }
    const current = ticks[ticks.length - 1];
    if (line.length > 0 && current !== undefined) {
      current.push(line);
    }
  }
  return ticks;
}

/**
 * The `<kind> <id>` prefix of each line: an event's identity -- `action` or
 * `tile` plus the dispatched id, `fault` plus the fiber id -- with its
 * arguments and result dropped.
 *
 * @param lines - Trace event lines, as grouped by {@link traceEventsByTick}.
 */
export function eventKinds(lines: readonly string[]): string[] {
  return lines.map((line) => line.split(" ").slice(0, 2).join(" "));
}

/** One host-bound action dispatch, as its trace line records it. */
export interface TracedActionCall {
  /** 1-based ordinal of the think the call was dispatched in. */
  readonly think: number;
  /** Call-site id of the dispatch. */
  readonly site: number;
  /** The argument value tokens, space-separated; empty when the call passed none. */
  readonly args: string;
  /** The result value token, or `async` for a call that returned a pending handle. */
  readonly result: string;
}

/**
 * The dispatches of host action `actionId` in `trace`, grouped by call site in
 * ascending site order, which is the order the compiler allocated the sites
 * in; each site's dispatches are in emission order.
 *
 * @param trace - Rendered observable trace to read.
 * @param actionId - Stable registry id of the action.
 */
export function actionCallsBySite(trace: string, actionId: number): Map<number, TracedActionCall[]> {
  const prefix = `action ${actionId.toString(16)} `;
  const calls: TracedActionCall[] = [];
  for (const [index, lines] of traceEventsByTick(trace).entries()) {
    for (const line of lines) {
      if (!line.startsWith(prefix)) continue;
      const tokens = line.split(" ");
      // The synchronous form ends `result <value>`, the asynchronous one `async`.
      const resultAt = tokens.indexOf("result");
      const argsEnd = resultAt === -1 ? tokens.length - 1 : resultAt;
      calls.push({
        think: index + 1,
        site: Number.parseInt(tokens[3]!, 16),
        args: tokens.slice(6, argsEnd).join(" "),
        result: resultAt === -1 ? "async" : tokens.slice(resultAt + 1).join(" "),
      });
    }
  }
  const bySite = new Map<number, TracedActionCall[]>();
  for (const call of [...calls].sort((a, b) => a.site - b.site)) {
    const existing = bySite.get(call.site);
    if (existing) {
      existing.push(call);
    } else {
      bySite.set(call.site, [call]);
    }
  }
  return bySite;
}

/** The samples one call site of a bit-to-bit shaper took, in think order. */
export interface BitShaperSamples {
  /** The thinks the call site was sampled on. */
  readonly thinks: readonly number[];
  /** The bit each sample read in its signal slot, `0` or `1`, one character per sample. */
  readonly reads: string;
  /** The bit each sample gave, `0` or `1`, one character per sample. */
  readonly gives: string;
}

/**
 * The samples each call site of the bit-to-bit shaper `actionId` took in
 * `trace`, in ascending site order; the tokens of the shaper's own argument
 * slots are left out (see {@link shaperSamples}). A sample whose signal or
 * result is not a boolean token renders that token in place of its bit, so it
 * matches no string of bits.
 *
 * @param trace - Rendered observable trace to read.
 * @param actionId - Stable registry id of the shaper's host action.
 */
export function bitShaperSamples(trace: string, actionId: number): BitShaperSamples[] {
  return shaperSamples(trace, actionId).map((site) => ({
    thinks: site.thinks,
    reads: site.args.map((args) => bitOf(signalToken(args))).join(""),
    gives: site.results.map(bitOf).join(""),
  }));
}

/**
 * The signal slot's token among a shaper sample's argument tokens: the first
 * token, two words long for a boolean, else up to the next space.
 *
 * @param args - A sample's argument tokens, space-separated, the signal's first.
 */
function signalToken(args: string): string {
  const words = args.split(" ");
  return words[0] === "bool" ? words.slice(0, 2).join(" ") : words[0]!;
}

/**
 * The tokens of a shaper sample's argument slots after its signal slot,
 * space-separated, as {@link shaperSamples} keeps them.
 *
 * @param args - A sample's argument tokens, space-separated, the signal's first.
 */
export function slotTokens(args: string): string {
  return args.slice(signalToken(args).length).trimStart();
}

/**
 * The bit of a boolean value token: `0` for `bool 0`, `1` for `bool 1`,
 * and any other token in brackets, so it matches no string of bits.
 *
 * @param token - A value token, as the trace renders it.
 */
export function bitOf(token: string): string {
  return token === "bool 0" ? "0" : token === "bool 1" ? "1" : `[${token}]`;
}

/** The samples one call site of a shaper took, in think order, as value tokens. */
export interface ShaperSamples {
  /** The thinks the call site was sampled on. */
  readonly thinks: readonly number[];
  /** The argument tokens of each sample, space-separated: the signal's first, then one per declared slot. */
  readonly args: readonly string[];
  /** The result token of each sample. */
  readonly results: readonly string[];
}

/**
 * The samples each call site of the shaper `actionId` took in `trace`, in
 * ascending site order, with every argument and result kept as its token.
 *
 * @param trace - Rendered observable trace to read.
 * @param actionId - Stable registry id of the shaper's host action.
 */
export function shaperSamples(trace: string, actionId: number): ShaperSamples[] {
  return [...actionCallsBySite(trace, actionId).values()].map((calls) => ({
    thinks: calls.map((call) => call.think),
    args: calls.map((call) => call.args),
    results: calls.map((call) => call.result),
  }));
}
