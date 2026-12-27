import type { ProjectRule, ProjectView } from "@wendoo/assistant-bridge";
import { RuleTriggerMode } from "@wendoo/core/brain";

/** One rule of a brain that holds something, in document order. */
export interface NumberedRule {
  /** Its place as a person reads it: `2.1` is the first child of rule 2. Rules past the first page open with `p2/`. */
  readonly number: string;
  readonly rule: ProjectRule;
  readonly parentRuleId?: string;
}

function isBlank(rule: ProjectRule): boolean {
  return rule.when.length === 0 && rule.do.length === 0 && rule.children.length === 0;
}

/** Every rule of `brain` but the blank ones the editor keeps at the end of a page. */
export function numberedRules(brain: ProjectView): NumberedRule[] {
  const found: NumberedRule[] = [];
  const walk = (rules: readonly ProjectRule[], prefix: string, parentRuleId?: string): void => {
    for (const [index, rule] of rules.entries()) {
      if (isBlank(rule)) continue;
      const number = `${prefix}${index + 1}`;
      found.push({ number, rule, parentRuleId });
      walk(rule.children, `${number}.`, rule.ruleId);
    }
  };
  for (const page of brain.pages) walk(page.rules, page.pageIndex === 0 ? "" : `p${page.pageIndex + 1}/`);
  return found;
}

/** The word a rule opens with, by its trigger mode. */
const triggerWords: ReadonlyMap<RuleTriggerMode, string> = new Map([
  [RuleTriggerMode.When, "WHEN"],
  [RuleTriggerMode.Otherwise, "ELSE"],
  [RuleTriggerMode.Then, "THEN"],
]);

/** `brain` as lines a person can read at a glance: one per rule, children indented, each tile in brackets. */
export function brainText(brain: ProjectView): string {
  const rules = numberedRules(brain);
  const lines: string[] = [];
  for (const page of brain.pages) {
    lines.push(`Page ${page.pageIndex + 1}: ${page.name}`);
    const prefix = page.pageIndex === 0 ? "" : `p${page.pageIndex + 1}/`;
    const own = rules.filter(({ number }) => (prefix ? number.startsWith(prefix) : !number.includes("/")));
    if (own.length === 0) lines.push("  (no rules)");
    for (const { number, rule } of own) {
      const side = (tiles: typeof rule.when): string => tiles.map(({ label }) => `[${label}]`).join(" ") || "-";
      const indent = "  ".repeat(number.split(".").length);
      lines.push(
        `${indent}${number}  ${triggerWords.get(rule.trigger ?? RuleTriggerMode.When)} ${side(rule.when)} DO ${side(rule.do)}`
      );
    }
  }
  return lines.join("\n");
}
