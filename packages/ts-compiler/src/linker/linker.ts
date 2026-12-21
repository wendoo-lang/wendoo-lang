import { List } from "@wendoo/core";
import type {
  ConstantOffsets,
  FunctionBytecode,
  Instr,
  ProgramTypeEntry,
  UnlinkedBrainProgram,
} from "@wendoo/core/runtime";
import {
  callSiteCount,
  isCallInstruction,
  isFunctionValue,
  NativeType,
  Op,
  remapProgramTypeEntry,
  type Value,
} from "@wendoo/core/runtime";
import type { DebugMetadata, LinkedUserProgram, UserAuthoredProgram } from "../compiler/types.js";

/** Output of {@link linkUserPrograms}: the merged brain program and per-program offset metadata. */
export interface LinkResult {
  linkedProgram: UnlinkedBrainProgram;
  linkedArtifacts: LinkedUserProgram[];
}

/**
 * Append each user program's bytecode, constants, and variable names to a base
 * brain program, fixing up cross-table indices. A user program's call-site
 * operands are offset by the {@link callSiteCount} of the functions before it.
 */
export function linkUserPrograms(brainProgram: UnlinkedBrainProgram, userPrograms: UserAuthoredProgram[]): LinkResult {
  const linkedFunctions: FunctionBytecode[] = brainProgram.functions.toArray();
  const linkedValues: Value[] = brainProgram.constantPools.values.toArray();
  const linkedNumbers: number[] = brainProgram.constantPools.numbers.toArray();
  const linkedStrings: string[] = brainProgram.constantPools.strings.toArray();
  const linkedTypes: ProgramTypeEntry[] = (brainProgram.types ?? List.empty<ProgramTypeEntry>()).toArray();
  const linkedVariableNames = brainProgram.variableNames.toArray();
  const linkedArtifacts: LinkedUserProgram[] = [];

  for (const userProg of userPrograms) {
    const funcOffset = linkedFunctions.length;
    const constantOffsets: ConstantOffsets = {
      numbers: linkedNumbers.length,
      strings: linkedStrings.length,
      values: linkedValues.length,
    };
    const typeOffset = linkedTypes.length;
    const variableOffset = linkedVariableNames.length;
    const callSiteOffset = callSiteCount(List.from(linkedFunctions));

    const userTypes = userProg.types ?? List.empty<ProgramTypeEntry>();
    for (let i = 0; i < userTypes.size(); i++) {
      linkedTypes.push(remapProgramTypeEntry(userTypes.get(i)!, (idx) => idx + typeOffset));
    }

    for (let i = 0; i < userProg.constantPools.values.size(); i++) {
      const c = userProg.constantPools.values.get(i);
      if (isFunctionValue(c)) {
        linkedValues.push({ t: NativeType.Function, funcId: c.funcId + funcOffset });
      } else {
        linkedValues.push(c);
      }
    }

    for (let i = 0; i < userProg.constantPools.numbers.size(); i++) {
      linkedNumbers.push(userProg.constantPools.numbers.get(i)!);
    }

    for (let i = 0; i < userProg.constantPools.strings.size(); i++) {
      linkedStrings.push(userProg.constantPools.strings.get(i)!);
    }

    for (let i = 0; i < userProg.variableNames.size(); i++) {
      linkedVariableNames.push(userProg.variableNames.get(i)!);
    }

    for (let i = 0; i < userProg.functions.size(); i++) {
      const fn = userProg.functions.get(i);
      const remappedCode = remapInstructions(
        fn.code,
        funcOffset,
        constantOffsets,
        typeOffset,
        variableOffset,
        callSiteOffset
      );
      linkedFunctions.push({
        code: remappedCode,
        numParams: fn.numParams,
        numLocals: fn.numLocals,
        name: fn.name,
        maxStackDepth: fn.maxStackDepth,
        ...(fn.injectCtxTypeIdx === undefined ? {} : { injectCtxTypeIdx: fn.injectCtxTypeIdx + typeOffset }),
      });
    }

    linkedArtifacts.push({
      program: userProg,
      functionOffset: funcOffset,
      constantOffsets,
      variableOffset,
      linkedDebugMetadata: remapDebugMetadata(userProg.debugMetadata, funcOffset, callSiteOffset),
    });
  }

  const linkedProgram: UnlinkedBrainProgram = {
    version: brainProgram.version,
    functions: List.from(linkedFunctions),
    constantPools: {
      numbers: List.from(linkedNumbers),
      strings: List.from(linkedStrings),
      values: List.from(linkedValues),
    },
    types: List.from(linkedTypes),
    variableNames: List.from(linkedVariableNames),
    entryPoint: brainProgram.entryPoint,
    ruleIndex: brainProgram.ruleIndex,
    actionRefs: brainProgram.actionRefs,
    pages: brainProgram.pages,
  };

  return { linkedProgram, linkedArtifacts };
}

// Post-link instruction remapping: after a user program's tables are appended
// to the brain program's, its function, constant, type and variable references
// are offset by the size of each table before it, and its call-site operands by
// the call-site count of the functions before it.
function remapInstructions(
  code: List<Instr>,
  funcOffset: number,
  constOffsets: ConstantOffsets,
  typeOffset: number,
  variableOffset: number,
  callSiteOffset: number
): List<Instr> {
  const remapped: Instr[] = [];
  for (let i = 0; i < code.size(); i++) {
    const instr = code.get(i);
    if (isCallInstruction(instr.op) && callSiteOffset !== 0) {
      remapped.push({ ...instr, c: (instr.c ?? 0) + callSiteOffset });
    } else if (instr.op === Op.CALL && instr.a !== undefined) {
      remapped.push({ ...instr, a: instr.a + funcOffset });
    } else if (instr.op === Op.MAKE_CLOSURE && instr.a !== undefined) {
      remapped.push({ ...instr, a: instr.a + funcOffset });
    } else if (instr.op === Op.PUSH_CONST_VAL && instr.a !== undefined) {
      remapped.push({ ...instr, a: instr.a + constOffsets.values });
    } else if (instr.op === Op.PUSH_CONST_NUM && instr.a !== undefined) {
      remapped.push({ ...instr, a: instr.a + constOffsets.numbers });
    } else if (instr.op === Op.PUSH_CONST_STR && instr.a !== undefined) {
      remapped.push({ ...instr, a: instr.a + constOffsets.strings });
    } else if (instr.op === Op.INSTANCE_OF && instr.a !== undefined) {
      remapped.push({ ...instr, a: instr.a + typeOffset });
    } else if ((instr.op === Op.LOAD_VAR_SLOT || instr.op === Op.STORE_VAR_SLOT) && instr.a !== undefined) {
      remapped.push({ ...instr, a: instr.a + variableOffset });
    } else if (
      (instr.op === Op.LIST_NEW ||
        instr.op === Op.MAP_NEW ||
        instr.op === Op.STRUCT_NEW ||
        instr.op === Op.STRUCT_COPY_EXCEPT) &&
      instr.b !== undefined
    ) {
      remapped.push({ ...instr, b: instr.b + typeOffset });
    } else {
      remapped.push(instr);
    }
  }
  return List.from(remapped);
}

function remapDebugMetadata(
  metadata: DebugMetadata | undefined,
  funcOffset: number,
  callSiteOffset: number
): DebugMetadata | undefined {
  if (!metadata) return undefined;
  return {
    files: metadata.files,
    functions: metadata.functions.map((fn) => ({
      ...fn,
      compiledFuncId: fn.compiledFuncId + funcOffset,
      callSites: fn.callSites.map((site) => ({ ...site, callSiteId: site.callSiteId + callSiteOffset })),
    })),
  };
}
