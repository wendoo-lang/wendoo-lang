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

/** Where every rule stands among the others: the rule each is under, and the order at each level. */
class RuleOrder {
  readonly parentOf: Map<string, string>;
  /** The rules of each level in order, by the id of the rule they are under or of the page they stand on. */
  private readonly levels: Map<string, readonly string[]>;

  constructor(from?: RuleOrder) {
    this.parentOf = new Map(from?.parentOf);
    this.levels = new Map(from?.levels);
  }

  /** Put `ruleId` last at its level: under `parentRuleId`, or on the page `pageId` without one. */
  append(ruleId: string, pageId: string, parentRuleId: string | undefined): void {
    this.leave(ruleId, pageId);
    if (parentRuleId !== undefined) this.parentOf.set(ruleId, parentRuleId);
    this.levels.set(this.levelOf(ruleId, pageId), [...this.levelWith(ruleId, pageId), ruleId]);
  }

  /** Put `ruleId` directly before or after `besideId`, a rule of the same page. */
  putBeside(ruleId: string, pageId: string, besideId: string, place: "before" | "after"): void {
    this.leave(ruleId, pageId);
    const parentRuleId = this.parentOf.get(besideId);
    if (parentRuleId !== undefined) this.parentOf.set(ruleId, parentRuleId);
    const order = [...this.levelWith(besideId, pageId)];
    order.splice(order.indexOf(besideId) + (place === "after" ? 1 : 0), 0, ruleId);
    this.levels.set(this.levelOf(besideId, pageId), order);
  }

  /** The rules at the level `ruleId` stands at, in order. */
  levelWith(ruleId: string, pageId: string): readonly string[] {
    return this.levels.get(this.levelOf(ruleId, pageId)) ?? [];
  }

  private levelOf(ruleId: string, pageId: string): string {
    return this.parentOf.get(ruleId) ?? pageId;
  }

  private leave(ruleId: string, pageId: string): void {
    const others = this.levelWith(ruleId, pageId).filter((other) => other !== ruleId);
    this.levels.set(this.levelOf(ruleId, pageId), others);
    this.parentOf.delete(ruleId);
  }
}

/** Reads a turn's commands in order, keeping what stands of each rule and page they came to. */
class TurnReading {
  readonly pages = new Map<string, TouchedPage>();
  readonly rules = new Map<string, TouchedRule>();
  private readonly order: RuleOrder;
  private readonly moved = new Set<string>();

  /** @param orderBefore - How the rules stood before the turn. */
  constructor(private readonly orderBefore: RuleOrder) {
    this.order = new RuleOrder(orderBefore);
  }

  /** Read one proposal, whose commands may name each other by position. */
  add(proposal: readonly LandedCommand[]): void {
    const named = (ruleId: string): string => {
      const made = batchRuleIndex(ruleId);
      return (made === undefined ? undefined : proposal[made]?.outcome.rule?.ruleId) ?? ruleId;
    };
    for (const { command, outcome } of proposal) {
      const { onPage, page, removed, rule } = outcome;
      if (removed === "page" && page) this.touchPage(page).isRemoved = true;
      if (!rule || !onPage) continue;
      const touched = this.touchPage(onPage);
      if (command.op === "addPage") touched.isAdded = true;
      if (command.op === "addPage" || command.op === "addRule") {
        this.order.append(rule.ruleId, onPage.pageId, undefined);
      }
      if (command.op === "addChildRule") {
        this.order.append(rule.ruleId, onPage.pageId, named(command.parentRuleId));
      }
      if (command.op === "moveRule") {
        this.moved.add(rule.ruleId);
        const target = named(command.targetRuleId);
        if (command.place === "under") this.order.append(rule.ruleId, onPage.pageId, target);
        else this.order.putBeside(rule.ruleId, onPage.pageId, target, command.place);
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
    const hasChild = [...this.order.parentOf].some(
      ([ruleId, parent]) => parent === rule.ruleId && this.stillStands(ruleId)
    );
    return hasChild || !isBlank({ ...rule, children: [] });
  }

  /**
   * Whether the turn's moves left `ruleId` somewhere else than it found it:
   * under another rule, or past or ahead of a rule that stood at its level
   * before the turn and still does.
   */
  hasMoved(ruleId: string, pageId: string): boolean {
    if (!this.moved.has(ruleId)) return false;
    if (this.orderBefore.parentOf.get(ruleId) !== this.order.parentOf.get(ruleId)) return true;
    const before = this.orderBefore.levelWith(ruleId, pageId);
    const now = this.order.levelWith(ruleId, pageId);
    const at = [before, now].map((level) => level.indexOf(ruleId));
    return before.some((other, index) => {
      const nowAt = now.indexOf(other);
      return nowAt >= 0 && this.stillStands(other) && index < at[0]! !== nowAt < at[1]!;
    });
  }

  /** How many rules `ruleId` stands under. */
  depthOf(ruleId: string): number {
    const parent = this.order.parentOf.get(ruleId);
    return parent === undefined ? 0 : 1 + this.depthOf(parent);
  }

  /** Whether the turn has not taken `ruleId` out. */
  private stillStands(ruleId: string): boolean {
    return this.rules.get(ruleId)?.isStanding !== false;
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
 * took out again, or changed and changed back, is not in it. A rule the turn
 * moved is changed, and the rules nested under it are not. A blank rule counts
 * as no rule, so filling one in adds a rule. A rule is known by its id, so one
 * deleted and built again is a removal and an addition. A rule that went with
 * its parent is listed; those that went with their page are counted on the
 * page. `undefined` when nothing changed.
 */
export function changeList(before: ProjectView, landed: readonly (readonly LandedCommand[])[]): ChangeList | undefined {
  const order = new RuleOrder();
  /** The rules that stood before the turn and held something. */
  const found = new Map<string, ProjectRule>();
  for (const page of before.pages) {
    for (const { rule, parentRuleId } of eachRule(page.rules)) {
      if (!isBlank(rule)) found.set(rule.ruleId, rule);
      order.append(rule.ruleId, page.pageId, parentRuleId);
    }
  }
  const reading = new TurnReading(order);
  for (const proposal of landed) reading.add(proposal);

  const counts = { added: 0, changed: 0, removed: 0 };
  const changesOn = new Map<string, RuleChange[]>();
  for (const [ruleId, touched] of reading.rules) {
    const { isStanding, pageId, rule } = touched;
    if (reading.pages.get(pageId)?.isRemoved) continue;
    const was = found.get(ruleId);
    if (!was && !reading.holdsSomething(touched)) continue;
    if (was && isStanding && readsAlike(was, rule) && !reading.hasMoved(ruleId, pageId)) continue;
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
