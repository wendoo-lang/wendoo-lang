import type { AuthoringWorkspace, EditOutcome, ProposeEditInput, TileRunEntry } from "@wendoo/assistant-bridge";
import { locateRules, proposeEdit } from "@wendoo/assistant-bridge";
import { mkPageTileId } from "@wendoo/core/brain";

/** One tile of a written rule: what an edit takes, or the tile of a page of the same brain, by the page's name. */
export type WrittenTile = TileRunEntry | { readonly page: string };

/** One rule of a brain written out by hand. */
export interface WrittenRule {
  readonly when?: readonly WrittenTile[];
  readonly do?: readonly WrittenTile[];
  readonly children?: readonly WrittenRule[];
}

/** One page of a brain written out by hand. */
export interface WrittenPage {
  readonly name: string;
  readonly rules: readonly WrittenRule[];
}

/** A text tile holding `value`. */
export const text = (value: string): TileRunEntry => ({ tileId: "tile.lit.factory->string", value });

/** A number tile holding `value`, shown as `displayFormat` says. */
export const number = (value: number, displayFormat = "default"): TileRunEntry => ({
  tileId: "tile.lit.factory->number",
  value,
  displayFormat,
});

/** Run one editor command on `draft`. Throws when the editor refuses it. */
function edit(draft: AuthoringWorkspace, command: ProposeEditInput): EditOutcome {
  const result = proposeEdit(draft, command);
  if (!result.ok) throw new Error(`a starting brain cannot be written: ${JSON.stringify({ command, result })}`);
  return result;
}

/** Write `rule` into the blank rule `ruleId`, and its children under it. */
function writeRule(
  draft: AuthoringWorkspace,
  ruleId: string,
  rule: WrittenRule,
  pageIds: ReadonlyMap<string, string>
): void {
  for (const side of ["when", "do"] as const) {
    const tileIds = rule[side]?.map((entry) =>
      typeof entry === "object" && "page" in entry ? mkPageTileId(pageIds.get(entry.page)!) : entry
    );
    if (tileIds) edit(draft, { op: "placeTiles", ruleId, side, tileIds });
  }
  for (const child of rule.children ?? []) {
    writeRule(draft, edit(draft, { op: "addChildRule", parentRuleId: ruleId }).rule!.ruleId, child, pageIds);
  }
}

/** Write `rules` onto the page at `pageIndex`, which holds one blank rule. */
function writeRules(
  draft: AuthoringWorkspace,
  pageIndex: number,
  rules: readonly WrittenRule[],
  pageIds: ReadonlyMap<string, string> = new Map()
): void {
  const blank = locateRules(draft.brainDef).find(({ rulePath }) => rulePath === `${pageIndex}/0`)!;
  for (const [index, rule] of rules.entries()) {
    const ruleId = index === 0 ? blank.ruleId : edit(draft, { op: "addRule", pageIndex }).rule!.ruleId;
    writeRule(draft, ruleId, rule, pageIds);
  }
}

/** Write `rules` into `draft`, an empty brain, on its one page. */
export function writeOnePage(draft: AuthoringWorkspace, rules: readonly WrittenRule[]): void {
  writeRules(draft, 0, rules);
}

/** Write `pages` into `draft`, an empty brain, in place of its one page. */
export function writePages(draft: AuthoringWorkspace, pages: readonly WrittenPage[]): void {
  const emptyPageId = draft.brainDef.pages().get(0)!.pageId();
  // Every page first, so that a rule can name one that stands after its own.
  const pageIds = new Map(pages.map(({ name }) => [name, edit(draft, { op: "addPage", name }).page!.pageId]));
  edit(draft, { op: "deletePage", pageId: emptyPageId });
  for (const [index, { rules }] of pages.entries()) writeRules(draft, index, rules, pageIds);
}
