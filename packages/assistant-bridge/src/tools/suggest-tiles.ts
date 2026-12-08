import type { List } from "@wendoo/core";
import type { BrainServices, RuleSide } from "@wendoo/core/brain";
import type { InsertionContext, TileSuggestion } from "@wendoo/core/brain/language-service";
import {
  buildInsertionContext,
  collectRuleHierarchyCapabilities,
  collectRuleHierarchyOutputKeys,
  suggestTiles as coreSuggestTiles,
  tileSentenceWord,
} from "@wendoo/core/brain/language-service";
import type { BrainRuleDef } from "@wendoo/core/brain/model";
import type { Localizer } from "@wendoo/core/localization";
import type { ToolInput } from "./tool-schemas.js";
import { type AuthoringWorkspace, findRule, tileCatalogsOf, toRuleSide } from "./workspace.js";

/** One tile the legality oracle offers at a position. */
export interface SuggestedTile {
  readonly tileId: string;
  /** The word the tile reads by in the environment's locale. */
  readonly label: string;
}

/** What a position offers: the tiles that fit after the tiles before it. */
export interface SuggestionView {
  readonly ruleId: string;
  readonly side: string;
  /** The mode the request named; at one index both modes give the same offering. */
  readonly mode: "insert" | "replace";
  /** Index the offering was computed for. */
  readonly position: number;
  /** Tiles that fit as they are. */
  readonly exact: readonly SuggestedTile[];
  /** Tiles that fit once the compiler applies a value conversion. */
  readonly withConversion: readonly SuggestedTile[];
}

/** The error a suggestion request returns when it names something the document does not hold. */
export interface SuggestionError {
  readonly error: "unknown_rule" | "position_out_of_range";
  /** The rule id or index the request named. */
  readonly named: string;
}

function toSuggestedTiles(suggestions: List<TileSuggestion>, localizer: Localizer): SuggestedTile[] {
  const tiles: SuggestedTile[] = [];
  for (let i = 0; i < suggestions.size(); i++) {
    const tileDef = suggestions.get(i)!.tileDef;
    tiles.push({ tileId: tileDef.tileId, label: tileSentenceWord(tileDef, localizer) });
  }
  return tiles;
}

/**
 * The insertion context for `position` on `side` of `rule`, the index of the
 * tile a placed tile is inserted before or replaces: what fits after the tiles
 * before the position, parsed with the registries of `services`, with the
 * outputs and capabilities the rule hierarchy makes available there.
 */
function insertionContext(
  rule: BrainRuleDef,
  side: RuleSide,
  position: number,
  services: BrainServices
): InsertionContext {
  return buildInsertionContext({
    side,
    conversions: services.shared.conversions,
    typeRegistry: services.runtime.types,
    positionIndex: position,
    availableCapabilities: collectRuleHierarchyCapabilities(rule),
    availableOutputKeys: collectRuleHierarchyOutputKeys(rule),
    ruleDef: rule,
    existingTiles: rule.side(side).tiles(),
  });
}

/**
 * Ask the legality oracle what one position offers: the tiles that fit after
 * the tiles before `input.position`, the same in insert and replace mode. A
 * tile placed there may leave the tiles behind it invalid. Returns a
 * {@link SuggestionError} when the request names a rule or position the
 * document does not hold.
 */
export function suggestTiles(
  workspace: AuthoringWorkspace,
  input: ToolInput<"suggest_tiles">
): SuggestionView | SuggestionError {
  const located = findRule(workspace.brainDef, input.ruleId);
  if (!located) return { error: "unknown_rule", named: input.ruleId };

  const side = toRuleSide(input.side);
  const tileCount = located.rule.side(side).tiles().size();
  const position = input.mode === "replace" ? input.position : (input.position ?? tileCount);
  const beyond = input.mode === "replace" ? position >= tileCount : position > tileCount;
  if (beyond) return { error: "position_out_of_range", named: String(position) };

  const services = workspace.environment.brainServices;
  const result = coreSuggestTiles(
    insertionContext(located.rule, side, position, services),
    tileCatalogsOf(workspace.catalogs),
    services
  );
  const localizer = workspace.environment.appServices.localizer;
  return {
    ruleId: input.ruleId,
    side: input.side,
    mode: input.mode,
    position,
    exact: toSuggestedTiles(result.exact, localizer),
    withConversion: toSuggestedTiles(result.withConversion, localizer),
  };
}
