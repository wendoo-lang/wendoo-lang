import { neededContextLength } from "@wendoo/assistant-harness";
import type { ServedModel } from "@wendoo/assistant-providers";

/** The models of a server a person is offered: all but those known not to call tools. */
export function offeredModels(models: readonly ServedModel[]): readonly ServedModel[] {
  return models.filter(({ callsTools }) => callsTools !== false);
}

/**
 * What a person should know of a model's context before they choose it: the
 * model never has enough, it is loaded with too little, or it is not known to be
 * loaded with enough. `undefined` when it has enough.
 */
export type ContextAdvice = "never-enough" | "too-short" | "unknown";

/** The {@link ContextAdvice} for `model`. */
export function contextAdvice({ contextLength, maxContextLength }: ServedModel): ContextAdvice | undefined {
  if (maxContextLength !== undefined && maxContextLength < neededContextLength) return "never-enough";
  if (contextLength === undefined) return "unknown";
  return contextLength < neededContextLength ? "too-short" : undefined;
}
