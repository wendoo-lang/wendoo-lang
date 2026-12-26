import type { ProjectPageRef, ProjectRule, ProjectView } from "@wendoo/assistant-bridge";
import { batchRuleIndex } from "@wendoo/assistant-bridge";
import type { LandedCommand } from "@wendoo/assistant-harness";
import type { DrawnRule } from "../conversation/drawn-rule";
import { drawnRule } from "../conversation/drawn-rule";

/** What a turn did to a rule. */
export type RuleChangeKind = "added" | "changed" | "removed";

/** One rule a turn changed. */
export interface RuleChange {
  readonly kind: RuleChangeKind;
  /** The rule as the turn left it; a removed one as it stood before the turn. */
  readonly rule: DrawnRule;
}

/** What a turn changed on one page. */
export interface PageChange {
  readonly page: ProjectPageRef;
  /** What the turn did to the page itself; absent for a page that stood before the turn and still does. */
  readonly kind?: "added" | "removed";
  /** How many rules went with a removed page; `0` for any other. */
  readonly rulesGone: number;
  /** The rules the turn changed on it, in the order it first came to them. Empty for a removed page. */
  readonly rules: readonly RuleChange[];
}

/** What a turn changed in the brain, all of it together. */
export interface ChangeList {
  /** Every page holding a change, in the order the turn first came to them. */
  readonly pages: readonly PageChange[];
  /** How many rules the list holds of each kind. */
  readonly rules: Readonly<Record<RuleChangeKind, number>>;
}

/** Whether `rule` holds nothing at all. */
function isBlank(rule: ProjectRule): boolean {
  return rule.trigger === undefined && rule.when.length + rule.do.length + rule.children.length === 0;
}

/** Whether `a` and `b` do the same thing: the same trigger, and the same tiles in the same order. */
function readsAlike(a: ProjectRule, b: ProjectRule): boolean {
  const side = (rule: ProjectRule): string =>
    JSON.stringify([rule.trigger, rule.when.map((tile) => tile.tileId), rule.do.map((tile) => tile.tileId)]);
  return side(a) === side(b);
}

/** `rules` and every rule nested under them, parents ahead of their children, each with the rule it stands under. */
function* eachRule(
  rules: readonly ProjectRule[],
  parentRuleId?: string
): Generator<{ readonly rule: ProjectRule; readonly parentRuleId: string | undefined }> {
  for (const rule of rules) {
    yield { rule, parentRuleId };
    yield* eachRule(rule.children, rule.ruleId);
  }
}

/** A page a turn came to, while the turn is still being read. */
interface TouchedPage {
  page: ProjectPageRef;
  isAdded: boolean;
  isRemoved: boolean;
}

/** A rule a turn came to, as the turn last left it. */
interface TouchedRule {
  readonly rule: ProjectRule;
  readonly pageId: string;
  readonly isStanding: boolean;
}

/** Reads a turn's commands in order, keeping what stands of each rule and page they came to. */
class TurnReading {
  readonly pages = new Map<string, TouchedPage>();
  readonly rules = new Map<string, TouchedRule>();
  readonly parentOf = new Map<string, string>();

  /** Read one proposal, whose commands may name each other by position. */
  add(proposal: readonly LandedCommand[]): void {
    for (const { command, outcome } of proposal) {
      const { onPage, page, removed, rule } = outcome;
      if (removed === "page" && page) this.touchPage(page).isRemoved = true;
      if (!rule || !onPage) continue;
      const touched = this.touchPage(onPage);
      if (command.op === "addPage") touched.isAdded = true;
      if (command.op === "addChildRule") {
        const made = batchRuleIndex(command.parentRuleId);
        const parent = made === undefined ? command.parentRuleId : proposal[made]?.outcome.rule?.ruleId;
        if (parent !== undefined) this.parentOf.set(rule.ruleId, parent);
      }
      if (removed !== "rule") {
        this.rules.set(rule.ruleId, { rule, pageId: onPage.pageId, isStanding: true });
        continue;
      }
      // Set down afresh, so what went together is listed together, parents first.
      for (const gone of eachRule([rule])) {
        this.rules.delete(gone.rule.ruleId);
        this.rules.set(gone.rule.ruleId, { rule: gone.rule, pageId: onPage.pageId, isStanding: false });
      }
    }
  }

  /** Whether `touched` stands and holds something: a trigger, a tile, or a rule under it that still stands. */
  holdsSomething({ isStanding, rule }: TouchedRule): boolean {
    if (!isStanding) return false;
    const hasChild = [...this.parentOf].some(
      ([ruleId, parent]) => parent === rule.ruleId && this.rules.get(ruleId)?.isStanding !== false
    );
    return hasChild || !isBlank({ ...rule, children: [] });
  }

  /** How many rules `ruleId` stands under. */
  depthOf(ruleId: string): number {
    const parent = this.parentOf.get(ruleId);
    return parent === undefined ? 0 : 1 + this.depthOf(parent);
  }

  private touchPage(page: ProjectPageRef): TouchedPage {
    const touched = this.pages.get(page.pageId);
    if (touched) return Object.assign(touched, { page });
    const added = { page, isAdded: false, isRemoved: false };
    this.pages.set(page.pageId, added);
    return added;
  }
}

/**
 * What a turn changed in the brain it found as `before`, worked out from the
 * commands it landed, one list per accepted proposal. It is the difference
 * between the brain before and after, rule by rule: a rule the turn added and
 * took out again, or changed and changed back, is not in it. A blank rule counts
 * as no rule, so filling one in adds a rule. A rule is known by its id, so one
 * deleted and built again is a removal and an addition. A rule that went with
 * its parent is listed; those that went with their page are counted on the
 * page. `undefined` when nothing changed.
 */
export function changeList(before: ProjectView, landed: readonly (readonly LandedCommand[])[]): ChangeList | undefined {
  const reading = new TurnReading();
  /** The rules that stood before the turn and held something. */
  const found = new Map<string, ProjectRule>();
  for (const page of before.pages) {
    for (const { rule, parentRuleId } of eachRule(page.rules)) {
      if (!isBlank(rule)) found.set(rule.ruleId, rule);
      if (parentRuleId !== undefined) reading.parentOf.set(rule.ruleId, parentRuleId);
    }
  }
  for (const proposal of landed) reading.add(proposal);

  const counts = { added: 0, changed: 0, removed: 0 };
  const changesOn = new Map<string, RuleChange[]>();
  for (const [ruleId, touched] of reading.rules) {
    const { isStanding, pageId, rule } = touched;
    if (reading.pages.get(pageId)?.isRemoved) continue;
    const was = found.get(ruleId);
    if (!was && !reading.holdsSomething(touched)) continue;
    if (was && isStanding && readsAlike(was, rule)) continue;
    const kind = !was ? "added" : isStanding ? "changed" : "removed";
    counts[kind]++;
    const change = { kind, rule: drawnRule(was && !isStanding ? was : rule, reading.depthOf(ruleId)) } as const;
    changesOn.set(pageId, [...(changesOn.get(pageId) ?? []), change]);
  }

  const pages: PageChange[] = [];
  for (const [pageId, { page, isAdded, isRemoved }] of reading.pages) {
    const rules = changesOn.get(pageId) ?? [];
    if (isAdded === isRemoved && rules.length === 0) continue;
    const kind = isAdded ? "added" : isRemoved ? "removed" : undefined;
    const held = isRemoved ? before.pages.find((standing) => standing.pageId === pageId) : undefined;
    const rulesGone = [...eachRule(held?.rules ?? [])].filter(({ rule }) => !isBlank(rule)).length;
    pages.push({ page, ...(kind ? { kind } : {}), rulesGone, rules });
  }
  return pages.length === 0 ? undefined : { pages, rules: counts };
}
