import { Dict } from "@wendoo/core";
import { compiler } from "@wendoo/core/brain";
import { type ArtifactSystem, type IFunctionRegistry, Op, type ProgramArtifact } from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";

/**
 * The capability bits of every host function `artifact` can call, from its
 * entry, its initializer, its page hooks and what they reach (see
 * `reachableFunctions` in core). Returns undefined when they have none. Code
 * the artifact carries and never reaches adds nothing.
 */
export function reachableHostCapabilities(
  artifact: ProgramArtifact,
  hostFunctions: IFunctionRegistry
): BitSet | undefined {
  const systemsBySlot = new Dict<number, ArtifactSystem>();
  artifact.artifactSystems?.forEach((system) => {
    systemsBySlot.set(system.localSlot, system);
  });
  const reachable = compiler.reachableFunctions(artifact, compiler.actionFuncIds(artifact), systemsBySlot);

  let capabilities: BitSet | undefined;
  reachable.forEach((funcId) => {
    artifact.functions.get(funcId).code.forEach(({ op, a }) => {
      if (a === undefined) return;
      if (op !== Op.HOST_CALL && op !== Op.HOST_CALL_ASYNC && op !== Op.HOST_CALL_DETACHED) return;
      const entry = hostFunctions.getSyncById(a) ?? hostFunctions.getAsyncById(a);
      if (entry?.capabilities) capabilities = (capabilities ?? new BitSet()).or(entry.capabilities);
    });
  });
  return capabilities;
}
