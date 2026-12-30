import type { LinkedBrainProgram } from "@wendoo/core/runtime";

/** What the creatures of a brain run: its program, and the pages that say which rules run when. */
export type RunnableProgram = Pick<LinkedBrainProgram, "program" | "pages">;

/**
 * Whether two linked programs are the same: the same code, constants, types,
 * variables and actions, and pages of the same ids and names. Every field an
 * object holds is compared, whichever they are. A host function or another
 * function value is the same as itself alone.
 */
export function isSameProgram(a: RunnableProgram, b: RunnableProgram): boolean {
  return isSame(a.program, b.program) && isSame(a.pages, b.pages);
}

function isSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Map || a instanceof Set) return isSame([...a], [...(b as typeof a)]);
  const keys = Reflect.ownKeys(a);
  const otherKeys = Reflect.ownKeys(b);
  return (
    keys.length === otherKeys.length &&
    keys.every((key, at) => key === otherKeys[at] && isSame(Reflect.get(a, key), Reflect.get(b, key)))
  );
}
