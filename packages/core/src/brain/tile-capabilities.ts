import type { IBrainDef, IBrainPageDef, IBrainRuleDef, IBrainTileSet } from "./interfaces";

/** Whether `tileSet`, one side of a rule, holds a tile whose `capabilities()` have `bit`. */
export function tileSetHasCapability(tileSet: IBrainTileSet, bit: number): boolean {
  const tiles = tileSet.tiles();
  for (let i = 0; i < tiles.size(); i++) {
    if (tiles.get(i).capabilities().get(bit) !== 0) return true;
  }
  return false;
}

function ruleHasCapability(rule: IBrainRuleDef, bit: number): boolean {
  if (tileSetHasCapability(rule.when(), bit) || tileSetHasCapability(rule.do(), bit)) return true;
  const children = rule.children();
  for (let i = 0; i < children.size(); i++) {
    if (ruleHasCapability(children.get(i), bit)) return true;
  }
  return false;
}

/** Whether any rule of `page`, nested to any depth, holds a tile whose `capabilities()` have `bit`. */
export function pageHasCapability(page: IBrainPageDef, bit: number): boolean {
  const rules = page.children();
  for (let i = 0; i < rules.size(); i++) {
    if (ruleHasCapability(rules.get(i), bit)) return true;
  }
  return false;
}

/** Whether any page of `brain` holds a tile with `bit`, as {@link pageHasCapability} judges it. */
export function brainHasCapability(brain: IBrainDef, bit: number): boolean {
  const pages = brain.pages();
  for (let i = 0; i < pages.size(); i++) {
    if (pageHasCapability(pages.get(i), bit)) return true;
  }
  return false;
}
