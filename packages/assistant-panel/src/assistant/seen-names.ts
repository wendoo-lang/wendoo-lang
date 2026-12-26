import type { ProjectPageRef, ProjectRule, ProjectTile } from "@wendoo/assistant-bridge";
import type { SeenNames } from "../conversation/references";
import type { AssistantTurn } from "./brain-conversation";

/**
 * How the tiles, pages and rules of the brain have read over `turns`: as each
 * turn found the brain and as each of its edits left it, the latest reading
 * winning.
 */
export function seenNames(turns: readonly AssistantTurn[]): SeenNames {
  const labels = new Map<string, string>();
  const pages = new Map<string, ProjectPageRef>();
  const ruleLines = new Map<string, number>();
  const seeTiles = (tiles: readonly ProjectTile[]): void => {
    for (const { tileId, label } of tiles) labels.set(tileId, label);
  };
  const seeRule = (rule: ProjectRule): void => {
    if (rule.line !== undefined) ruleLines.set(rule.ruleId, rule.line);
    seeTiles(rule.when);
    seeTiles(rule.do);
    for (const child of rule.children) seeRule(child);
  };
  for (const { brain, landed } of turns) {
    for (const page of brain?.pages ?? []) {
      pages.set(page.pageId, page);
      for (const rule of page.rules) seeRule(rule);
    }
    for (const { outcome } of landed.flat()) {
      if (outcome.onPage) pages.set(outcome.onPage.pageId, outcome.onPage);
      if (outcome.rule) seeRule(outcome.rule);
    }
  }
  return { labels, pages, ruleLines };
}
