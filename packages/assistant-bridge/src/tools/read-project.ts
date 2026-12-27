import type { ReadonlyList } from "@wendoo/core";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { RuleSide, RuleTriggerMode } from "@wendoo/core/brain";
import type { BrainDef, BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { tileLabel } from "@wendoo/core/brain/tiles";
import type { Localizer } from "@wendoo/core/localization";
import type { AuthoringWorkspace, LocatedRule } from "./workspace.js";
import { locateRules } from "./workspace.js";

/** One tile as it appears on a rule side. */
export interface ProjectTile {
  readonly tileId: string;
  /** The tile's label (`tileLabel`) in the document's locale. */
  readonly label: string;
}

/** One rule of the document, with its children nested beneath it. */
export interface ProjectRule {
  /**
   * The number the editor shows for the rule on its page ({@link LocatedRule.line}),
   * which adding, moving or removing rules around it changes. Absent for a rule
   * an edit took out of the document.
   */
  readonly line?: number;
  /** The {@link line} of the rule this one is nested under; absent for a rule that stands on its own. */
  readonly under?: number;
  /**
   * The rule's durable id, which every other tool addresses it by. It is the
   * rule's for as long as the rule exists: adding, moving, or removing rules
   * around it does not change it.
   */
  readonly ruleId: string;
  /**
   * What arms the rule, absent for a rule in the default `when` mode. An
   * `otherwise` rule fires on the thinks no earlier rule of its flat
   * otherwise-run fired; a `then` rule runs once the rule above it completes.
   */
  readonly trigger?: RuleTriggerMode;
  readonly when: readonly ProjectTile[];
  readonly do: readonly ProjectTile[];
  readonly children: readonly ProjectRule[];
}

/** One page of the document. */
export interface ProjectPage {
  /**
   * The page's durable id, which `deletePage` addresses it by and which adding
   * or removing pages around it does not change.
   */
  readonly pageId: string;
  /** The page's position in the document right now, which pages coming and going do change. */
  readonly pageIndex: number;
  readonly name: string;
  readonly rules: readonly ProjectRule[];
}

/** One page of the document as an accepted edit reports it. */
export interface ProjectPageRef {
  readonly pageId: string;
  /** The page's position at the moment the edit reported it. */
  readonly pageIndex: number;
  readonly name: string;
}

/** The whole brain document as `read_project` returns it. */
export interface ProjectView {
  readonly brainName: string;
  readonly pages: readonly ProjectPage[];
}

function tileRefs(tiles: ReadonlyList<IBrainTileDef>, localizer: Localizer): ProjectTile[] {
  const refs: ProjectTile[] = [];
  for (let i = 0; i < tiles.size(); i++) {
    const tile = tiles.get(i)!;
    refs.push({ tileId: tile.tileId, label: tileLabel(tile, localizer) });
  }
  return refs;
}

/** Where each rule of a document stands, by its durable id. */
export type RulePlaces = ReadonlyMap<string, Pick<LocatedRule, "line" | "under">>;

/** Where every rule of `brainDef` stands right now. */
export function rulePlaces(brainDef: BrainDef): RulePlaces {
  return new Map(locateRules(brainDef).map((located) => [located.ruleId, located]));
}

/**
 * Read one rule and its descendants, each under its own durable id and with the
 * place `places` gives it; a rule `places` does not hold is read without one.
 * Each tile's label is its `tileLabel` in `localizer`'s locale.
 */
export function readRule(rule: BrainRuleDef, localizer: Localizer, places: RulePlaces): ProjectRule {
  const children: ProjectRule[] = [];
  const childRules = rule.children();
  for (let i = 0; i < childRules.size(); i++) {
    children.push(readRule(childRules.get(i) as BrainRuleDef, localizer, places));
  }
  const trigger = rule.trigger();
  const place = places.get(rule.ruleId());
  return {
    ...(place === undefined ? {} : { line: place.line }),
    ...(place?.under === undefined ? {} : { under: place.under }),
    ruleId: rule.ruleId(),
    ...(trigger === RuleTriggerMode.When ? {} : { trigger }),
    when: tileRefs(rule.side(RuleSide.When).tiles(), localizer),
    do: tileRefs(rule.side(RuleSide.Do).tiles(), localizer),
    children,
  };
}

/** Read the whole brain document: pages, rules, and the tiles on each rule side. */
export function readProject(workspace: AuthoringWorkspace): ProjectView {
  const localizer = workspace.environment.appServices.localizer;
  const places = rulePlaces(workspace.brainDef);
  const pages: ProjectPage[] = [];
  const pageDefs = workspace.brainDef.pages();
  for (let p = 0; p < pageDefs.size(); p++) {
    const page = pageDefs.get(p) as BrainPageDef;
    const rules: ProjectRule[] = [];
    const ruleDefs = page.children();
    for (let r = 0; r < ruleDefs.size(); r++) {
      rules.push(readRule(ruleDefs.get(r) as BrainRuleDef, localizer, places));
    }
    pages.push({ pageId: page.pageId(), pageIndex: p, name: page.name(), rules });
  }
  return { brainName: workspace.brainDef.name(), pages };
}
