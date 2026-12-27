import type { ChangeList, PageChange } from "../assistant/change-list";

/** `count` of the thing `noun` names, as English counts it. */
function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** `counts` as one phrase about `noun`, which only the first of them names: "1 rule added, 2 changed". */
function phrase(noun: string, counts: readonly (readonly [number, string])[]): string[] {
  const held = counts.filter(([count]) => count > 0);
  if (held.length === 0) return [];
  return [held.map(([count, done], at) => `${at === 0 ? counted(count, noun) : count} ${done}`).join(", ")];
}

/** How many rules and pages `changes` holds of each kind, as its heading reads. */
export function changeHeading({ pages, rules }: ChangeList): string {
  const pagesOf = (kind: PageChange["kind"]): number => pages.filter((page) => page.kind === kind).length;
  return [
    ...phrase("rule", [
      [rules.added, "added"],
      [rules.changed, "changed"],
      [rules.removed, "removed"],
    ]),
    ...phrase("page", [
      [pagesOf("added"), "added"],
      [pagesOf("removed"), "removed"],
    ]),
  ].join("; ");
}

/** What a removed page took with it, or nothing for one that held no rules. */
export function rulesGoneWords(rulesGone: number): string {
  return rulesGone === 0 ? "" : `with its ${counted(rulesGone, "rule")}`;
}
