import type { ProjectView } from "@wendoo/assistant-bridge";
import type { NumberedRule } from "./brain-rules";
import { numberedRules } from "./brain-rules";

/**
 * What a program can check of a run, comparing the brain it ended with to the
 * one it started from. Keep it loose enough that a different right answer
 * passes: a person reading the page is the judge.
 */
export interface Expectations {
  /** Whether the brain changes at all. */
  readonly changes?: boolean;
  /** Tile ids that stand somewhere in the brain afterwards. An array inside asks for any one of its ids. */
  readonly appear?: readonly (string | readonly string[])[];
  /** Tile ids that stand nowhere in the brain afterwards. */
  readonly gone?: readonly string[];
  /** The most rules that may be added, changed and removed, together. */
  readonly atMostRules?: number;
  /** Numbers, as the starting brain's page shows them, of the starting rules that may change or go; the others stay exactly as they are. New rules are free. */
  readonly onlyRules?: readonly string[];
}

/** One expectation and whether it held. */
export interface Check {
  readonly name: keyof Expectations;
  readonly held: boolean;
  /** What was found, for a check that did not hold. */
  readonly found?: string;
}

/** Everything of a rule but its children, which are rules of their own. */
function shapeOf({ rule, parentRuleId }: NumberedRule): string {
  const ids = (tiles: typeof rule.when): string[] => tiles.map(({ tileId }) => tileId);
  return JSON.stringify([parentRuleId, rule.trigger, ids(rule.when), ids(rule.do)]);
}

/** Numbers of the starting rules that changed or went, and of the rules that are new. */
function difference(before: ProjectView, after: ProjectView): { readonly touched: string[]; readonly added: string[] } {
  const start = new Map(numberedRules(before).map((numbered) => [numbered.rule.ruleId, numbered]));
  const end = new Map(numberedRules(after).map((numbered) => [numbered.rule.ruleId, numbered]));
  const touched = [...start].filter(([ruleId, rule]) => {
    const now = end.get(ruleId);
    return !now || shapeOf(now) !== shapeOf(rule);
  });
  const added = [...end].filter(([ruleId]) => !start.has(ruleId));
  return { touched: touched.map(([, { number }]) => number), added: added.map(([, { number }]) => number) };
}

/** Check each expectation that is stated, in the order {@link Expectations} lists them. */
export function checkExpectations(expected: Expectations, before: ProjectView, after: ProjectView): Check[] {
  const { touched, added } = difference(before, after);
  const tileIds = new Set(
    numberedRules(after).flatMap(({ rule }) => [...rule.when, ...rule.do].map(({ tileId }) => tileId))
  );
  const checks: Check[] = [];
  const check = (name: keyof Expectations, wrong: readonly string[]): void => {
    checks.push(wrong.length === 0 ? { name, held: true } : { name, held: false, found: wrong.join(", ") });
  };

  const { appear, atMostRules, changes, gone, onlyRules } = expected;
  const changed = [
    ...touched.map((number) => `rule ${number} changed`),
    ...added.map((number) => `rule ${number} new`),
  ];
  if (changes === true) check("changes", changed.length > 0 ? [] : ["nothing changed"]);
  if (changes === false) check("changes", changed);
  if (appear) {
    const missing = appear
      .map((ids) => (typeof ids === "string" ? [ids] : ids))
      .filter((ids) => !ids.some((id) => tileIds.has(id)));
    check(
      "appear",
      missing.map((ids) => `no ${ids.join(" or ")}`)
    );
  }
  if (gone)
    check(
      "gone",
      gone.filter((id) => tileIds.has(id))
    );
  if (atMostRules !== undefined) check("atMostRules", changed.length > atMostRules ? changed : []);
  if (onlyRules)
    check(
      "onlyRules",
      touched.filter((number) => !onlyRules.includes(number))
    );
  return checks;
}
