import type { ProjectView } from "@wendoo/assistant-bridge";
import type { NumberedRule } from "./brain-rules";
import { numberedRules } from "./brain-rules";

/**
 * What a program can check of a run, comparing the brain it ended with to the
 * one it started from. Keep it loose enough that a different right answer
 * passes: a person reading the page is the judge.
 */
export interface Expectations {
  /** Whether the brain changes at all, the order of its rules included. */
  readonly changes?: boolean;
  /** Tile ids that stand somewhere in the brain afterwards. An array inside asks for any one of its ids. */
  readonly appear?: readonly (string | readonly string[])[];
  /** Tile ids that stand nowhere in the brain afterwards. */
  readonly gone?: readonly string[];
  /** The most rules that may be added, changed and removed, together. */
  readonly atMostRules?: number;
  /** Numbers, as the starting brain's page shows them, of the starting rules that may change or go; the others stay exactly as they are. New rules are free. */
  readonly onlyRules?: readonly string[];
  /** Pairs of tile ids. Afterwards each stands in some rule, and every rule that holds the first stands above every rule that holds the second. */
  readonly order?: readonly (readonly [above: string, below: string])[];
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

/** How the brain a run ended with differs from the one it started from. */
interface Difference {
  /** Numbers of the starting rules that changed or went. A rule that only moved among its siblings is not one. */
  readonly touched: readonly string[];
  /** Numbers of the rules that are new. */
  readonly added: readonly string[];
  /** Whether the starting rules that are left stand in another order. */
  readonly reordered: boolean;
}

function difference(before: ProjectView, after: ProjectView): Difference {
  const start = new Map(numberedRules(before).map((numbered) => [numbered.rule.ruleId, numbered]));
  const end = new Map(numberedRules(after).map((numbered) => [numbered.rule.ruleId, numbered]));
  const touched = [...start].filter(([ruleId, rule]) => {
    const now = end.get(ruleId);
    return !now || shapeOf(now) !== shapeOf(rule);
  });
  const added = [...end].filter(([ruleId]) => !start.has(ruleId));
  const left = [...start.keys()].filter((ruleId) => end.has(ruleId));
  const leftNow = [...end.keys()].filter((ruleId) => start.has(ruleId));
  return {
    touched: touched.map(([, { number }]) => number),
    added: added.map(([, { number }]) => number),
    reordered: left.some((ruleId, index) => ruleId !== leftNow[index]),
  };
}

/** What is wrong with the order of `rules` where one that holds `above` has to stand above one that holds `below`. */
function misplaced(rules: readonly NumberedRule[], above: string, below: string): string[] {
  const placesOf = (id: string): number[] =>
    rules.flatMap(({ rule }, place) => ([...rule.when, ...rule.do].some(({ tileId }) => tileId === id) ? [place] : []));
  const upper = placesOf(above);
  const lower = placesOf(below);
  if (upper.length === 0 || lower.length === 0) {
    return [...(upper.length === 0 ? [above] : []), ...(lower.length === 0 ? [below] : [])].map((id) => `no ${id}`);
  }
  const last = Math.max(...upper);
  const first = Math.min(...lower);
  return last < first
    ? []
    : [`rule ${rules[last]!.number} with ${above} is not above rule ${rules[first]!.number} with ${below}`];
}

/** Check each expectation that is stated, in the order {@link Expectations} lists them. */
export function checkExpectations(expected: Expectations, before: ProjectView, after: ProjectView): Check[] {
  const { touched, added, reordered } = difference(before, after);
  const rules = numberedRules(after);
  const tileIds = new Set(rules.flatMap(({ rule }) => [...rule.when, ...rule.do].map(({ tileId }) => tileId)));
  const checks: Check[] = [];
  const check = (name: keyof Expectations, wrong: readonly string[]): void => {
    checks.push(wrong.length === 0 ? { name, held: true } : { name, held: false, found: wrong.join(", ") });
  };

  const { appear, atMostRules, changes, gone, onlyRules, order } = expected;
  const changed = [
    ...touched.map((number) => `rule ${number} changed`),
    ...added.map((number) => `rule ${number} new`),
  ];
  const differences = [...changed, ...(reordered ? ["rules in another order"] : [])];
  if (changes === true) check("changes", differences.length > 0 ? [] : ["nothing changed"]);
  if (changes === false) check("changes", differences);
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
  if (order)
    check(
      "order",
      order.flatMap(([above, below]) => misplaced(rules, above, below))
    );
  return checks;
}
