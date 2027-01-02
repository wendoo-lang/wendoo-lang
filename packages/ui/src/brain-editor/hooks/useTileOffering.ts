import { List, type ReadonlyList } from "@wendoo/core";
import { type IBrainTileDef, type ITileCatalog, RuleSide } from "@wendoo/core/brain";
import { buildInsertionContext, suggestTiles, type TileSuggestion } from "@wendoo/core/brain/language-service";
import type { BrainRuleDef } from "@wendoo/core/brain/model";
import type { TypeId } from "@wendoo/core/runtime";
import { useCallback, useMemo, useState } from "react";
import type { ArmedTileTarget } from "../ArmedTargetContext";
import { resolveTypeDisplayName } from "../action-arg-tiles";
import { useBrainEditorConfig, useLocalizer } from "../BrainEditorContext";
import { literalForkSeed, takenLiteralNamesAround } from "../literal-naming";
import { literalValueEditor } from "../tile-menu-model";
import {
  arrangeCandidateSubcategories,
  buildTileCandidates,
  type CandidateEntry,
  type CandidateSection,
  categoryPriorityCandidateRanker,
  groupTileCandidates,
  makeCandidateTile,
  offerTypedTiles,
  orderBestNext,
  positionTakesLiteralOfType,
  shouldOrderPagesFirst,
  type TileCandidate,
  toCandidateEntries,
  typesReadThroughFields,
} from "../tile-offering-model";
import { resolveTileVisual } from "../tile-visual-utils";

/** How many tiles the suggestions hold. */
export const kBestNextCandidateCount = 6;

/** Inputs {@link useTileOffering} resolves the offering from. */
export interface UseTileOfferingOptions {
  /** The rule owning the armed target. */
  ruleDef: BrainRuleDef;
  /** The armed target the offering is computed for; null offers nothing. */
  target: ArmedTileTarget | null;
  /** The catalogs the offering is drawn from, host catalogs plus the brain's own. */
  catalogs: ReadonlyList<ITileCatalog>;
  /** The rule's revision, from `ruleRevisions`; re-queries the oracle when it changes. */
  revision: string;
}

/** One group of the offering. */
export interface TileOfferingSection extends Omit<CandidateSection, "candidates"> {
  /** The group's tiles, in the order the picker shows them. */
  readonly entries: readonly CandidateEntry[];
}

/** The offering at the armed position, the search over it, and the ways to place from it. */
export interface TileOfferingState {
  /** The suggestions: the leading tiles of the offering, in {@link orderBestNext}'s order. */
  readonly bestNext: readonly CandidateEntry[];
  /** Every offered tile, in its group. */
  readonly sections: readonly TileOfferingSection[];
  /**
   * The text of the search box, or undefined while no search is open. A search
   * belongs to the position it was opened at, so arming another ends it.
   */
  readonly search: string | undefined;
  /** The tiles {@link offerTypedTiles} gives for the search text; undefined while no text narrows the offering. */
  readonly matches: readonly CandidateEntry[] | undefined;
  /**
   * True while the armed position offers at least one tile, whatever is searched
   * for. False while nothing is armed and at a position the oracle offers
   * nothing at; true throughout for a host that supplies no brain services,
   * which cannot be asked.
   */
  readonly positionOffersTile: boolean;
  /**
   * Opens the create dialog on a copy of the marked literal, which goes where
   * the next tile would. Undefined where the marked tile is no such literal, and
   * at an insertion point that takes no value of its type.
   */
  readonly duplicateMarked: (() => void) | undefined;
  /** Open the search or change its text, or close it with undefined. */
  setSearch(text: string | undefined): void;
  /**
   * Place `candidate` at the armed position through the target's selection
   * callback, making its tile first where it is one typed text offers.
   */
  commit(candidate: TileCandidate): void;
}

/**
 * Query the suggestion oracle for the armed position and expose what the tile
 * picker shows of it. A commit routes through the target's selection callback,
 * so it runs the command and factory deferral the caller armed with.
 */
export function useTileOffering({ ruleDef, target, catalogs, revision }: UseTileOfferingOptions): TileOfferingState {
  const editorConfig = useBrainEditorConfig();
  const { brainServices, projectNamespace, libraries, dataTypeNames } = editorConfig;

  const [opened, setOpened] = useState<{ target: ArmedTileTarget | null; text: string } | undefined>(undefined);
  const search = opened?.target === target ? opened?.text : undefined;
  const setSearch = useCallback(
    (text: string | undefined) => setOpened(text === undefined ? undefined : { target, text }),
    [target]
  );

  // Every tile carries its resolved label, which is also the text a search matches.
  const labelOf = useCallback(
    (tileDef: IBrainTileDef) => resolveTileVisual(editorConfig, tileDef).label,
    [editorConfig]
  );

  // Matching normalizes the typed text and every candidate text through the
  // active locale's search fold.
  const localizer = useLocalizer();
  const foldText = useCallback((text: string) => localizer.foldForSearch(text), [localizer]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: revision is an intentional re-query signal
  const { candidates, pagesFirst, fieldTypes } = useMemo(() => {
    if (!target) return { candidates: [] as TileCandidate[], pagesFirst: false, fieldTypes: new Set<TypeId>() };
    const existingTiles = ruleDef.side(target.side).tiles();
    // Insert and replace targets are asked over the tiles before their index;
    // an append target over the whole side.
    const positionIndex =
      target.mode === "insert" ? (target.tileIndex ?? 0) : target.mode === "replace" ? target.tileIndex : undefined;
    const result = brainServices
      ? suggestTiles(
          buildInsertionContext({
            side: target.side,
            positionIndex,
            ruleDef,
            existingTiles,
          }),
          catalogs,
          brainServices
        )
      : { exact: List.empty<TileSuggestion>(), withConversion: List.empty<TileSuggestion>() };
    return {
      candidates: buildTileCandidates(result, labelOf),
      pagesFirst: shouldOrderPagesFirst(existingTiles.toArray(), positionIndex),
      fieldTypes: typesReadThroughFields(catalogs),
    };
  }, [ruleDef, target, catalogs, brainServices, labelOf, revision]);

  const positionOffersTile = target !== null && (brainServices === undefined || candidates.length > 0);

  const ranked = useMemo(
    () => categoryPriorityCandidateRanker(candidates, target, { projectNamespace }),
    [candidates, target, projectNamespace]
  );
  const bestNext = useMemo(
    () => toCandidateEntries(orderBestNext(ranked, target, fieldTypes).slice(0, kBestNextCandidateCount)),
    [ranked, target, fieldTypes]
  );
  const sections = useMemo(
    () =>
      groupTileCandidates(ranked, pagesFirst).map(({ key, group, candidates: held }) => ({
        key,
        group,
        entries: arrangeCandidateSubcategories(toCandidateEntries(held), { projectNamespace }, libraries).flatMap(
          (cluster) => cluster.entries
        ),
      })),
    [ranked, pagesFirst, projectNamespace, libraries]
  );
  const matches = useMemo(() => {
    if (search === undefined || search.trim() === "") return undefined;
    return toCandidateEntries(
      offerTypedTiles(ranked, search, {
        brainCatalog: ruleDef.brain()?.catalog(),
        foldText,
        labelOf,
        typeNameOf: (factory) =>
          resolveTypeDisplayName(factory.producedDataType, {
            dataTypeNames,
            getTileDef: (tileId) => (tileId === factory.tileId ? factory : undefined),
            getTypeName: (typeId) => brainServices?.runtime.types.get(typeId)?.name,
          }),
        newVariableLabel: (type) => localizer.tr("new {type}", { type }, "tile-offering"),
      })
    );
  }, [ranked, search, ruleDef, foldText, labelOf, dataTypeNames, brainServices, localizer]);

  const markedIndex = target?.anchorTileIndex;
  const markedTileDef =
    target !== null && markedIndex !== undefined ? ruleDef.side(target.side).tiles().at(markedIndex) : undefined;
  const duplicateMarked = useMemo(() => {
    if (target === null || markedTileDef === undefined) return undefined;
    const ownCatalog = ruleDef.brain()?.catalog();
    const editor = literalValueEditor(
      markedTileDef,
      editorConfig.customLiteralTypes,
      brainServices?.edit.tiles,
      ownCatalog
    );
    if (editor === undefined) return undefined;
    const { literalDef, factory } = editor;
    if (target.mode !== "replace" && !positionTakesLiteralOfType(candidates, literalDef.valueType)) return undefined;
    return () => {
      const taken = takenLiteralNamesAround(editorConfig.tileCatalogs, ownCatalog, literalDef.valueType);
      target.onTileSelected(factory, literalForkSeed(literalDef, taken));
    };
  }, [target, markedTileDef, candidates, ruleDef, brainServices, editorConfig]);

  const commit = useCallback(
    (candidate: TileCandidate) => {
      if (target === null) return;
      const tileDef = makeCandidateTile(candidate, ruleDef.brain()?.catalog());
      if (tileDef !== undefined) target.onTileSelected(tileDef);
    },
    [target, ruleDef]
  );

  return { bestNext, sections, search, matches, positionOffersTile, duplicateMarked, setSearch, commit };
}
