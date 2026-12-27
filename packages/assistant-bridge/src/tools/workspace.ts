import type { ReadonlyList, WendooEnvironment } from "@wendoo/core";
import type { IBrainDef } from "@wendoo/core/app";
import { coreModule, createEntropySeededRng, createWendooEnvironment, List } from "@wendoo/core/app";
import type { IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { childRulePath, RuleSide, rootRulePath } from "@wendoo/core/brain";
import type { BrainCommand, BrainEditOrigin, BrainJson, BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainCommandHistory, BrainDef } from "@wendoo/core/brain/model";
import { CatalogScope } from "../catalog/scope.js";
import type { TargetFacts } from "../target/target-facts.js";
import type { CatalogFeaturing } from "./featuring.js";
import type { LibraryShelfEntry } from "./read-libraries.js";
import { sessionTileDocs } from "./tile-descriptions.js";
import type { RuleSideName } from "./tool-schemas.js";

/**
 * The editing surface a tool call reaches the document's command history
 * through: the commands it runs, the batches it groups them into, the steps it
 * takes back, and the depth and changes it reads. `BrainCommandHistory`
 * satisfies it.
 */
export interface BrainEditHistory {
  /** Run `command` and put it on the undo stack, or into the open batch. */
  executeCommand(command: BrainCommand): void;
  /** Open a batch: every command run until the batch closes takes one entry, described by `description`. */
  beginBatch(description: string): void;
  /** Close the open batch, adding its commands as one entry. Does nothing when no batch is open. */
  endBatch(): void;
  /** Close the open batch, undoing every command it gathered and adding no entry. */
  abortBatch(): void;
  /** Take the newest entry back. Does nothing while a batch is open or the undo stack is empty. */
  undo(): void;
  /** Reapply the entry most recently taken back. Does nothing while a batch is open or nothing was taken back. */
  redo(): void;
  /** Number of entries on the undo stack; commands gathered by an open batch are not counted. */
  undoDepth(): number;
  /** Drop every entry, leaving nothing to take back or reapply. */
  clear(): void;
  /** How the entry `undo` would take back describes itself, or undefined while the undo stack is empty. */
  getUndoDescription(): string | undefined;
  /** Call `callback` with the origin of each change to the history. Returns the unsubscribe. */
  onChange(callback: (origin: BrainEditOrigin) => void): () => void;
}

/**
 * What an edit did to the tiles on one side of the rule it touched: the tiles it
 * placed, standing next to one another, or the gap it left by removing one.
 */
export interface LandedTiles {
  readonly side: RuleSide;
  /** Index of the first tile placed among that side's tiles; for a gap, of the tile that follows it. */
  readonly tileIndex: number;
  /** How many the edit placed; zero names a gap. */
  readonly count: number;
}

/** Where one accepted edit came to rest in the document. */
export interface LandedEdit {
  /**
   * Durable id of the page to show. It is the page holding the rule the edit
   * touched, and for an edit that removed a page, a page the document still
   * holds.
   */
  readonly pageId: string;
  /**
   * Durable id of the rule the edit touched. Absent for an edit that removed a
   * page, which leaves no rule to show. An edit that removed a rule still names
   * it, so the editor can show the place it stood.
   */
  readonly ruleId?: string;
  /** Where on that rule the edit placed or removed tiles. Absent for an edit that did neither. */
  readonly tiles?: LandedTiles;
}

/** One catalog of an authoring workspace, under the scope it holds tiles for. */
export interface ScopedTileCatalog {
  readonly scope: CatalogScope;
  readonly catalog: ITileCatalog;
}

/**
 * The live objects one authoring session edits: a real environment, the brain
 * document under authoring, the command history every edit runs through, the
 * catalogs the oracle and parser resolve tiles against, and the author text
 * that reaches the model.
 */
export interface AuthoringWorkspace {
  readonly environment: WendooEnvironment;
  readonly brainDef: BrainDef;
  readonly history: BrainEditHistory;
  /** Catalogs a tile resolves against, in resolution order, each under its scope. */
  readonly catalogs: ReadonlyList<ScopedTileCatalog>;
  /** Author description text keyed by tile id; a tile with no documented description is absent. */
  readonly descriptions: ReadonlyMap<string, string>;
  /**
   * Author assistant-section text keyed by tile id; a tile whose documentation
   * carries no assistant section is absent. Serving a tile's entry is gated by
   * {@link AuthoringWorkspace.featuring}.
   */
  readonly assistantSections: ReadonlyMap<string, string>;
  /**
   * Which libraries this session may show the model the long-form documentation
   * of. Absent features none, which leaves every bundle tile's long-form
   * documentation withheld.
   */
  readonly featuring?: CatalogFeaturing;
  /**
   * The libraries the host approves for the project being edited, called as
   * each tool call reads them, so a project switched to since the last call is
   * the one the answer describes. Absent leaves the shelf empty.
   */
  readonly libraryShelf?: () => readonly LibraryShelfEntry[];
  /**
   * Called as each accepted edit lands in the document, once per editor command
   * a proposal runs, in the order they run. Absent for a workspace nobody
   * watches.
   */
  readonly onEditLanded?: (edit: LandedEdit) => void;
}

/** What a session workspace opens with, when it does not open empty. */
export interface AuthoringWorkspaceOptions {
  /**
   * The document to open, as the brain JSON `IBrainDef.toJson` produces. The
   * session edits this project.
   */
  readonly brainJson?: BrainJson;
  /**
   * Which libraries the session may show the model the long-form documentation
   * of. Absent features none.
   */
  readonly featuring?: CatalogFeaturing;
}

/**
 * The catalogs an authoring workspace over `brainDef` resolves tiles against,
 * in resolution order: `environment`'s own catalogs under
 * {@link CatalogScope.Environment}, then the document's under
 * {@link CatalogScope.Document}.
 */
export function scopedCatalogs(environment: WendooEnvironment, brainDef: BrainDef): ReadonlyList<ScopedTileCatalog> {
  return List.from<ScopedTileCatalog>([
    ...environment.tileCatalogs().map((catalog) => ({ scope: CatalogScope.Environment, catalog })),
    { scope: CatalogScope.Document, catalog: brainDef.catalog() },
  ]);
}

/**
 * Build a session workspace over a fresh environment carrying core's modules
 * and the target's, with the environment's catalogs and the text core and the
 * target document their tiles with. The document is
 * `options.brainJson` when one is given, and an empty brain named `brainName`
 * otherwise.
 */
export function createAuthoringWorkspace(
  target: Pick<TargetFacts, "modules" | "tileDocs">,
  brainName: string,
  options?: AuthoringWorkspaceOptions
): AuthoringWorkspace {
  const environment = createWendooEnvironment({
    modules: [coreModule(), ...target.modules()],
    rng: createEntropySeededRng(),
  });
  const brainDef = options?.brainJson
    ? (environment.deserializeBrainJson(options.brainJson) as BrainDef)
    : BrainDef.emptyBrainDef(environment.brainServices, brainName);
  const docs = sessionTileDocs(target.tileDocs());
  return {
    environment,
    brainDef,
    history: new BrainCommandHistory(),
    catalogs: scopedCatalogs(environment, brainDef),
    descriptions: docs.descriptions,
    assistantSections: docs.assistantSections,
    ...(options?.featuring ? { featuring: options.featuring } : {}),
  };
}

/** One rule in the document, with the id the model addresses it by. */
export interface LocatedRule {
  /** The rule's durable id, which every tool addresses it by and which no edit around it changes. */
  readonly ruleId: string;
  /**
   * `pageIndex/ruleIndex[/childIndex...]`, the rule's position in the document
   * right now, and the form core's diagnostics report rules under.
   */
  readonly rulePath: string;
  /**
   * The number the editor shows for the rule right now: its place on its page,
   * from 1 at the top, counting every rule straight down the page, nested and
   * blank ones included.
   */
  readonly line: number;
  /** The {@link line} of the rule this one is nested under; absent for a rule at the top level of its page. */
  readonly under?: number;
  readonly rule: BrainRuleDef;
}

/** Core's numeric rule side for the name the model uses. */
export function toRuleSide(side: RuleSideName): RuleSide {
  return side === "when" ? RuleSide.When : RuleSide.Do;
}

/** Walk `rule` and its descendants in document order, appending to `onPage`, the rules of its page so far. */
function walkRule(rule: BrainRuleDef, rulePath: string, onPage: LocatedRule[], under?: number): void {
  const line = onPage.length + 1;
  onPage.push({ ruleId: rule.ruleId(), rulePath, line, ...(under === undefined ? {} : { under }), rule });
  const children = rule.children();
  for (let i = 0; i < children.size(); i++) {
    walkRule(children.get(i) as BrainRuleDef, childRulePath(rulePath, i), onPage, line);
  }
}

/** Every rule in `brainDef`, in document order, each carrying its id and where it stands now. */
export function locateRules(brainDef: IBrainDef): LocatedRule[] {
  const located: LocatedRule[] = [];
  const pages = brainDef.pages();
  for (let p = 0; p < pages.size(); p++) {
    const page = pages.get(p) as BrainPageDef;
    const rules = page.children();
    const onPage: LocatedRule[] = [];
    for (let r = 0; r < rules.size(); r++) {
      walkRule(rules.get(r) as BrainRuleDef, rootRulePath(p, r), onPage);
    }
    located.push(...onPage);
  }
  return located;
}

/** True when `rulePath` names a rule nested under another rule. */
export function isNestedRulePath(rulePath: string): boolean {
  return rulePath.split("/").length > 2;
}

/**
 * The durable id of every rule in `brainDef`, keyed by the path core's
 * diagnostics report it under. Build it fresh for each read: a path names a
 * position, and an edit that moves a rule gives the path to another one.
 */
export function ruleIdsByPath(brainDef: IBrainDef): Map<string, string> {
  const byPath = new Map<string, string>();
  for (const located of locateRules(brainDef)) byPath.set(located.rulePath, located.ruleId);
  return byPath;
}

/** The rule `ruleId` names, or `undefined` when the document holds no such rule. */
export function findRule(brainDef: BrainDef, ruleId: string): LocatedRule | undefined {
  return locateRules(brainDef).find((located) => located.ruleId === ruleId);
}

/** The page at `pageIndex`, or `undefined` when the document has no such page. */
export function findPage(brainDef: BrainDef, pageIndex: number): BrainPageDef | undefined {
  const pages = brainDef.pages();
  if (pageIndex < 0 || pageIndex >= pages.size()) return undefined;
  return pages.get(pageIndex) as BrainPageDef;
}

/** One page in the document, with the id the model addresses it by and where it stands now. */
export interface LocatedPage {
  readonly pageId: string;
  readonly pageIndex: number;
  readonly page: BrainPageDef;
}

/** The page `pageId` names, or `undefined` when the document holds no such page. */
export function findPageById(brainDef: BrainDef, pageId: string): LocatedPage | undefined {
  const pages = brainDef.pages();
  for (let i = 0; i < pages.size(); i++) {
    const page = pages.get(i) as BrainPageDef;
    if (page.pageId() === pageId) return { pageId, pageIndex: i, page };
  }
  return undefined;
}

/**
 * Durable ids of the rules in `brainDef` that name `tileId` anywhere on either
 * of their sides, in document order.
 */
export function rulesNamingTile(brainDef: BrainDef, tileId: string): string[] {
  const naming: string[] = [];
  for (const located of locateRules(brainDef)) {
    const sides = [located.rule.side(RuleSide.When).tiles(), located.rule.side(RuleSide.Do).tiles()];
    const names = sides.some((tiles) => {
      for (let i = 0; i < tiles.size(); i++) {
        if (tiles.get(i)!.tileId === tileId) return true;
      }
      return false;
    });
    if (names) naming.push(located.ruleId);
  }
  return naming;
}

/** The catalogs of `catalogs`, in the same order, without their scopes. */
export function tileCatalogsOf(catalogs: ReadonlyList<ScopedTileCatalog>): ReadonlyList<ITileCatalog> {
  return List.from<ITileCatalog>(catalogs.toArray().map((scoped) => scoped.catalog));
}

/** The tile `tileId` names in any of `catalogs`, or `undefined` when none holds it. */
export function findTile(catalogs: ReadonlyList<ITileCatalog>, tileId: string): IBrainTileDef | undefined {
  for (let i = 0; i < catalogs.size(); i++) {
    const tile = catalogs.get(i)!.get(tileId);
    if (tile) return tile;
  }
  return undefined;
}

/** Every tile in `catalogs`, deduplicated by tile id and sorted by it. */
export function allTiles(catalogs: ReadonlyList<ITileCatalog>): IBrainTileDef[] {
  const byId = new Map<string, IBrainTileDef>();
  for (let i = 0; i < catalogs.size(); i++) {
    catalogs
      .get(i)!
      .getAll()
      .forEach((tile) => {
        if (!byId.has(tile.tileId)) byId.set(tile.tileId, tile);
      });
  }
  return [...byId.values()].sort((a, b) => (a.tileId < b.tileId ? -1 : a.tileId > b.tileId ? 1 : 0));
}

/** One scope's tiles, as {@link tilesByScope} groups them. */
export interface ScopedTiles {
  readonly scope: CatalogScope;
  /** The scope's tiles, sorted by tile id. */
  readonly tiles: readonly IBrainTileDef[];
}

/**
 * Every tile in `catalogs`, grouped by the scope of the catalog it came from.
 * A tile id more than one catalog holds is reported once, under the scope of
 * the first catalog holding it. Groups run in the order their scope first
 * appears in `catalogs`, and a scope holding no tile is left out.
 */
export function tilesByScope(catalogs: ReadonlyList<ScopedTileCatalog>): ScopedTiles[] {
  const seen = new Set<string>();
  const byScope = new Map<CatalogScope, IBrainTileDef[]>();
  for (const { scope, catalog } of catalogs.toArray()) {
    let tiles = byScope.get(scope);
    if (!tiles) {
      tiles = [];
      byScope.set(scope, tiles);
    }
    catalog.getAll().forEach((tile) => {
      if (seen.has(tile.tileId)) return;
      seen.add(tile.tileId);
      tiles.push(tile);
    });
  }
  const grouped: ScopedTiles[] = [];
  for (const [scope, tiles] of byScope) {
    if (tiles.length === 0) continue;
    grouped.push({ scope, tiles: tiles.sort((a, b) => (a.tileId < b.tileId ? -1 : a.tileId > b.tileId ? 1 : 0)) });
  }
  return grouped;
}
