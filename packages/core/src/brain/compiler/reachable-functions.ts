import type { Dict } from "../../platform/dict";
import { List } from "../../platform/list";
import { UniqueSet } from "../../platform/uniqueset";
import { Op } from "../../runtime/bytecode";
import type { Program, ProgramArtifact, SystemRegistration } from "../../runtime/program";
import type { Value } from "../../runtime/value";
import { isFunctionValue } from "../../runtime/value";

/** The function ids through which the runtime enters an action: its body and its optional hooks. */
export type ActionFuncIds = Pick<
  ProgramArtifact,
  "entryFuncId" | "initializerFuncId" | "activationFuncId" | "deactivationFuncId"
>;

/** The function ids through which the runtime enters a System. */
export type SystemFuncIds = Pick<SystemRegistration, "initFuncId" | "thinkFuncId">;

/** The function ids `action` declares, its body first. */
export function actionFuncIds(action: ActionFuncIds): List<number> {
  const funcIds = List.from([action.entryFuncId]);
  if (action.initializerFuncId !== undefined) funcIds.push(action.initializerFuncId);
  if (action.activationFuncId !== undefined) funcIds.push(action.activationFuncId);
  if (action.deactivationFuncId !== undefined) funcIds.push(action.deactivationFuncId);
  return funcIds;
}

/**
 * The ids of the functions of `program` that can run when the functions
 * `roots` do, the roots included: those reached through calls, closures, rule
 * spawns and function values in constants, and the functions of each System
 * whose store slot a reached function loads or stores. An id outside the
 * function table is left out.
 *
 * @param systemsBySlot - The Systems of `program`, each under the slot its
 *   `LOAD_SYSTEM_VAR` and `STORE_SYSTEM_VAR` instructions name.
 */
export function reachableFunctions(
  program: Pick<Program, "functions" | "constantPools">,
  roots: List<number>,
  systemsBySlot: Dict<number, SystemFuncIds>
): UniqueSet<number> {
  const reachable = new UniqueSet<number>();
  const worklist = List.empty<number>();

  function enqueue(funcId: number): void {
    if (funcId >= 0 && funcId < program.functions.size() && !reachable.has(funcId)) {
      reachable.add(funcId);
      worklist.push(funcId);
    }
  }

  function markFuncIdsInValue(v: Value): void {
    if (!isFunctionValue(v)) return;
    enqueue(v.funcId);
    if (v.captures) {
      for (let i = 0; i < v.captures.size(); i++) {
        markFuncIdsInValue(v.captures.get(i));
      }
    }
  }

  for (let i = 0; i < roots.size(); i++) {
    enqueue(roots.get(i));
  }

  while (worklist.size() > 0) {
    const funcId = worklist.pop()!;
    const code = program.functions.get(funcId).code;

    for (let i = 0; i < code.size(); i++) {
      const ins = code.get(i);
      if (ins.op === Op.CALL || ins.op === Op.MAKE_CLOSURE || ins.op === Op.SPAWN_RULE) {
        if (ins.a !== undefined) {
          enqueue(ins.a);
        }
      }
      if (ins.op === Op.PUSH_CONST_VAL && ins.a !== undefined) {
        markFuncIdsInValue(program.constantPools.values.get(ins.a));
      }
      if ((ins.op === Op.LOAD_SYSTEM_VAR || ins.op === Op.STORE_SYSTEM_VAR) && ins.a !== undefined) {
        const sys = systemsBySlot.get(ins.a);
        if (sys) {
          if (sys.initFuncId !== undefined) enqueue(sys.initFuncId);
          if (sys.thinkFuncId !== undefined) enqueue(sys.thinkFuncId);
        }
      }
    }
  }

  return reachable;
}
