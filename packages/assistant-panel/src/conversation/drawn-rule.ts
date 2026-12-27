import type { ProjectRule, ProjectTile } from "@wendoo/assistant-bridge";
import { RuleTriggerMode } from "@wendoo/core/brain";

/** One rule as the panel draws it, at the depth it stands in the document. */
export interface DrawnRule {
  readonly ruleId: string;
  /** Rules it is nested under; `0` for a rule standing on the page itself. */
  readonly depth: number;
  /** What arms the rule, `when` for a rule no payload gave a mode. */
  readonly trigger: RuleTriggerMode;
  readonly when: readonly ProjectTile[];
  readonly do: readonly ProjectTile[];
}

/** `rule` as the panel draws it, standing under `depth` others. */
export function drawnRule(rule: ProjectRule, depth: number): DrawnRule {
  return { ruleId: rule.ruleId, depth, trigger: rule.trigger ?? RuleTriggerMode.When, when: rule.when, do: rule.do };
}
