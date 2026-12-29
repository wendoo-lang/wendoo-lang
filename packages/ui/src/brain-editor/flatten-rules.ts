import { RuleTriggerMode } from "@wendoo/core/brain";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";

/** One rule of a page, as its row in the page's list stands. */
export interface FlattenedRule {
  readonly ruleDef: BrainRuleDef;
  /** How many rules it is nested under. */
  readonly depth: number;
  /** The number its row shows, counting every row from the top of the page. */
  readonly lineNumber: number;
}

/**
 * `rules` and the rules nested under them as one list from top to bottom, each
 * rule followed by its children. The first is numbered `startLineNumber`.
 */
export function flattenRules(
  rules: readonly BrainRuleDef[],
  depth: number = 0,
  startLineNumber: number = 1
): FlattenedRule[] {
  const result: FlattenedRule[] = [];
  for (const ruleDef of rules) {
    result.push({ ruleDef, depth, lineNumber: startLineNumber + result.length });
    const children = ruleDef.children().toArray() as BrainRuleDef[];
    result.push(...flattenRules(children, depth + 1, startLineNumber + result.length));
  }
  return result;
}

/**
 * The rules of `pageDef` a print shows, each at the depth and with the number
 * the editor shows it. A blank rule is left out: one in the `when` mode with no
 * tile on it or on any rule nested under it.
 */
export function printedRules(pageDef: BrainPageDef): FlattenedRule[] {
  return flattenRules(pageDef.children().toArray() as BrainRuleDef[]).filter(
    ({ ruleDef }) => ruleDef.trigger() !== RuleTriggerMode.When || !ruleDef.isEmpty(true)
  );
}
