import { Brain, type BrainServices, mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileAccessorDef,
  BrainTileLiteralDef,
  BrainTileOperatorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import {
  CoreTypeIds,
  errorCodeName,
  mkTypeId,
  NativeType,
  type StructTypeDef,
  type TypeId,
  type Value,
} from "@wendoo/core/runtime";
import type { CompileDiagnostic, UserAuthoredProgram } from "../../compiler/types.js";
import { registerUserTile } from "../../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../../runtime/user-tile-metadata.js";
import { type CompiledEntry, compileEntry, mkUserSourceHost, runProgram } from "../run-user-source.js";
import { hostStruct } from "./host.js";
import { RowHost } from "./host-services.js";
import type { RowDiagnostic, RowEnd, RowOutcome } from "./outcome.js";
import { type ProgramListings, programIdentity } from "./program-identity.js";
import { filesOf, type Row } from "./row.js";
import { jsValueOf, valueText } from "./value-text.js";

const DEFAULT_RULE_THINKS = 2;

/** Milliseconds between two thinks. */
const THINK_INTERVAL = 16;

function recorded(diagnostics: readonly CompileDiagnostic[]): RowDiagnostic[] {
  return diagnostics.map(({ code, message }) => ({ code, message }));
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Compile `row` with the compiler beside this file, on fresh services that hold
 * the host, and run it as it asks. A compiler that throws is an outcome too.
 * The listings of its program are added to `listings`. A tile without an id of
 * its own gets the same one on every build.
 */
export function runRow(row: Row, listings: ProgramListings = {}): RowOutcome {
  const rowHost = new RowHost(row.host ?? []);
  let ids = 0;
  const host = {
    ...mkUserSourceHost((services) => rowHost.register(services)),
    generateActionId: () => `row-tile-${++ids}`,
  };
  let entry: CompiledEntry;
  try {
    entry = compileEntry(filesOf(row), host);
  } catch (e) {
    return { end: { kind: "compile-threw", message: messageOf(e) } };
  }
  switch (entry.kind) {
    case "typescript-error":
    case "diagnostics":
      return { end: { kind: entry.kind, diagnostics: recorded(entry.diagnostics) } };
    case "fault":
      return { end: { kind: "compile-threw", message: entry.message } };
    case "program":
      break;
  }

  const program = programIdentity(entry.program, listings);
  const { services } = host;
  const given = Object.entries(row.hostValues ?? {}).map(([name, type]) => {
    const struct = hostStruct(type)!;
    return { name, struct, value: rowHost.startValue(struct) };
  });
  let end: RowEnd;
  if (row.run) {
    end = runBrain(entry.program, row.run, services, rowHost, given);
  } else {
    const outcome = runProgram(entry.program, {
      host,
      args: given.map(({ value }) => value),
      settle: () => rowHost.settle(),
    });
    end =
      outcome.kind === "value"
        ? { kind: "value", text: valueText(jsValueOf(outcome.value, services.runtime.types)) }
        : { kind: "fault", message: outcome.kind === "fault" ? outcome.message : outcome.kind };
  }
  return {
    end,
    program,
    ...(entry.diagnostics.length > 0 && { warnings: recorded(entry.diagnostics) }),
    ...(given.length > 0 && {
      hostState: Object.fromEntries(
        given.map(({ name, struct, value }) => [name, rowHost.stateText(struct, value)] as const)
      ),
      hostLog: [...rowHost.log],
    }),
  };
}

/** The tiles the rules of one brain are written with; see `RowRun`. */
class RuleTiles {
  /** The names of the variables the rules use, in order of first use. */
  readonly variables: string[] = [];
  private readonly made = new Map<string, BrainTileVariableDef>();
  private readonly tile: NonNullable<ReturnType<typeof buildUserTileMetadata>>["actionTile"];
  private readonly outputType: TypeId;

  constructor(
    program: UserAuthoredProgram,
    private readonly services: BrainServices
  ) {
    const { types } = services.runtime;
    registerUserTile(program, services);
    this.tile = buildUserTileMetadata(program, (name) => types.resolveByName(name))!.actionTile;
    this.outputType = program.outputType ?? CoreTypeIds.Number;
  }

  /** Append the tiles `line` names to the DO side of `rule`. */
  write(line: string, rule: BrainRuleDef): void {
    let typeBefore: TypeId | undefined;
    for (const word of line.split(" ")) {
      if (word === "tile") {
        __test__appendTile(rule.do(), this.tile);
        typeBefore = this.outputType;
      } else if (word === "=" || word === "+") {
        __test__appendTile(rule.do(), new BrainTileOperatorDef(word === "=" ? "assign" : "add", {}, this.services));
      } else if (word.startsWith("$")) {
        const variable = this.variable(word.slice(1));
        __test__appendTile(rule.do(), variable);
        typeBefore = variable.varType;
      } else if (word.startsWith(".")) {
        const field = this.field(typeBefore, word.slice(1));
        __test__appendTile(rule.do(), new BrainTileAccessorDef(field.owner, word.slice(1), field.type));
        typeBefore = field.type;
      } else if (Number.isFinite(Number(word))) {
        __test__appendTile(rule.do(), new BrainTileLiteralDef(CoreTypeIds.Number, Number(word), {}, this.services));
      } else {
        throw new Error(`"${word}" is no word of a rule`);
      }
    }
  }

  private variable(name: string): BrainTileVariableDef {
    const known = this.made.get(name);
    if (known) return known;
    const types: Record<string, TypeId> = {
      n: CoreTypeIds.Number,
      s: CoreTypeIds.String,
      v: mkTypeId(NativeType.Struct, "HostVec"),
      w: mkTypeId(NativeType.Struct, "HostVec"),
      o: this.outputType,
      p: this.outputType,
    };
    if (!types[name]) throw new Error(`"$${name}" is no variable of a rule`);
    const variable = new BrainTileVariableDef(mkVariableTileId(name), name, types[name], name);
    this.made.set(name, variable);
    this.variables.push(name);
    return variable;
  }

  private field(owner: TypeId | undefined, name: string): { owner: TypeId; type: TypeId } {
    const def = owner === undefined ? undefined : (this.services.runtime.types.get(owner) as StructTypeDef);
    const type = def?.fields?.find((field) => field.name === name)?.typeId;
    if (owner === undefined || type === undefined) throw new Error(`".${name}" follows no struct that has the field`);
    return { owner, type };
  }
}

/**
 * Run `program` as a tile of a brain and give the variables of its rules after
 * each think. The first fault of any rule, hook or System ends the run.
 */
function runBrain(
  program: UserAuthoredProgram,
  run: NonNullable<Row["run"]>,
  services: BrainServices,
  rowHost: RowHost,
  given: readonly { name: string; value: Value }[]
): RowEnd {
  try {
    const tiles = new RuleTiles(program, services);
    const brainDef = new BrainDef(services);
    const added = brainDef.appendNewPage();
    if (!added.success) throw added.error;
    const { page } = added.value;
    const lines = "rules" in run ? run.rules : ["$o = tile"];
    lines.forEach((line, i) => {
      while (page.children().size() <= i) page.appendNewRule();
      tiles.write(line, page.children().get(i) as BrainRuleDef);
    });

    let fault: string | undefined;
    const brain = new Brain(brainDef, services);
    brain.initialize(undefined, {
      onFiberFault: ({ err }) => {
        fault ??= `${errorCodeName(err.code)}: ${err.message}`;
      },
    });
    brain.startup();
    const seen: string[] = [];
    for (let i = 1; i <= (run.thinks ?? DEFAULT_RULE_THINKS); i++) {
      for (const { name, value } of given) {
        brain.setVariable(name, value);
      }
      brain.think(i * THINK_INTERVAL);
      if (fault !== undefined) return { kind: "fault", message: fault };
      rowHost.settle();
      const variables = tiles.variables.map(
        (name) => `${name} = ${valueText(jsValueOf(brain.getVariable(name), services.runtime.types))}`
      );
      seen.push(variables.join(", "));
    }
    return { kind: "value", text: seen.join("; ") };
  } catch (e) {
    return { kind: "fault", message: `thrown: ${messageOf(e)}` };
  }
}
