import type { Localizer } from "../../localization/localizer";
import type { List, ReadonlyList } from "../../platform/list";
import type { IConversionRegistry } from "../../runtime/conversion-defs";
import type { IBrain } from "../../runtime/host-bindings";
import type { IRngServices } from "../../runtime/services";
import type { ITypeRegistry } from "../../runtime/type-defs";
import type { EventEmitterConsumer } from "../../util/event-emitter";
import type { OpResult } from "../../util/op-result";
import type { ITileCatalog } from "./catalog";
import type { IBrainTileDef, RuleSide } from "./tiles";

// ----------------------------------------------------
// Brain, Page, Rule, and Tile Definitions
// ----------------------------------------------------

/** Events emitted by an {@link IBrainDef}. */
export type BrainDefEvents = {
  name_changed: { oldName: string; newName: string };
  brain_changed: { what: string; pageWhat?: unknown; ruleWhat?: unknown };
};

/** Definition of a brain: name, pages, catalogs, and conversion registry. Compile to an {@link IBrain} via `compile()`. */
export interface IBrainDef {
  /** Stable, unique identifier for this brain. Assigned at creation and preserved across serialization. */
  id(): string;
  name(): string;
  setName(newName: string): void;
  pages(): ReadonlyList<IBrainPageDef>;
  events(): EventEmitterConsumer<BrainDefEvents>;
  catalog(): ITileCatalog;
  servicesTiles(): ITileCatalog;
  deserializationCatalogs(): List<ITileCatalog>;
  servicesConversions(): IConversionRegistry;
  servicesTypeRegistry(): ITypeRegistry;
  /** The display-time localizer edit-time code renders user-visible text through. */
  servicesLocalizer(): Localizer;
  /** The environment's random stream, which this document's brain, page, and rule ids are minted from. */
  servicesRng(): IRngServices;
  typecheck(): void;
  compile(): IBrain;
  /** Append a page holding one empty rule, named "Page N" by its place, N raised until the name is free. */
  appendNewPage(): OpResult<{ page: IBrainPageDef; index: number }>;
  addPage(page: IBrainPageDef): OpResult<{ page: IBrainPageDef; index: number }>;
  removePageAtIndex(index: number): OpResult<boolean>;
  insertPageAtIndex(index: number, page: IBrainPageDef): OpResult<{ page: IBrainPageDef; index: number }>;
  /** Insert a page at `index`, made and named as {@link appendNewPage} does. */
  insertNewPageAtIndex(index: number): OpResult<{ page: IBrainPageDef; index: number }>;
  containsTileId(tileId: string): boolean;
  /**
   * Have every placed tile be what loading the brain now would make of it: the
   * tile the catalogs hold, or a placeholder where none does. Rules, ids and the
   * brain's own tiles stay as they are. Returns whether a tile changed; a rule
   * where one did is left dirty.
   *
   * @param extraCatalogs Catalogs the brain resolves tiles against from now on,
   * beside its own.
   */
  resolvePlacedTiles(extraCatalogs: ReadonlyList<ITileCatalog>): boolean;
  purgeUnusedTiles(): void;
  toJson(): unknown;
}

/** Events emitted by an {@link IBrainPageDef}. */
export type BrainPageDefEvents = {
  name_changed: { oldName: string; newName: string };
  page_changed: { what: string; ruleWhat?: unknown };
};

/** Definition of a single page in a brain: an ordered list of rules. */
export interface IBrainPageDef {
  pageId(): string;
  name(): string;
  setName(newName: string): void;
  brain(): IBrainDef | undefined;
  children(): List<IBrainRuleDef>;
  events(): EventEmitterConsumer<BrainPageDefEvents>;
  clone(): IBrainPageDef;
  typecheck(): void;
  appendNewRule(): IBrainRuleDef | undefined;
  addRuleAtIndex(index: number, rule: IBrainRuleDef): void;
  removeRuleAtIndex(index: number): IBrainRuleDef | undefined;
  containsTileId(tileId: string): boolean;
}

/** Events emitted by an {@link IBrainRuleDef}. */
export type BrainRuleDefEvents = {
  /** The rule left its document, on its own or with a rule it is nested under. Undoing that puts the same rule back. */
  rule_deleted: {};
  rule_dirtyChanged: { isDirty: boolean };
};

/**
 * What arms a rule's evaluation.
 *
 * - `When` -- the rule is armed on its own, every think it is scheduled.
 * - `Otherwise` -- the rule is armed by the rules above it at its own level
 *   not having fired.
 * - `Then` -- the rule is armed by the preceding sibling completing.
 */
export const RuleTriggerMode = {
  When: "when",
  Otherwise: "otherwise",
  Then: "then",
} as const;

/** Union of all {@link RuleTriggerMode} values. */
export type RuleTriggerMode = (typeof RuleTriggerMode)[keyof typeof RuleTriggerMode];

/** Definition of a single rule within a page: a `when` tile-set and a `do` tile-set, plus child rules and metadata. */
export interface IBrainRuleDef {
  /** Id this rule is addressed by, stable across every structural edit around it. */
  ruleId(): string;
  page(): IBrainPageDef | undefined;
  setPage(page: IBrainPageDef | undefined): void;
  ancestor(): IBrainRuleDef | undefined;
  setAncestor(ancestor: IBrainRuleDef | undefined): void;
  comment(): string | undefined;
  setComment(comment: string | undefined): void;
  trigger(): RuleTriggerMode;
  setTrigger(trigger: RuleTriggerMode): void;
  isDirty(): boolean;
  markDirty(): void;
  typecheck(): void;
  when(): IBrainTileSet;
  do(): IBrainTileSet;
  side(side: RuleSide): IBrainTileSet;
  children(): List<IBrainRuleDef>;
  events(): EventEmitterConsumer<BrainRuleDefEvents>;
  myDepth(): number;
  maxDepth(): number;
  getLocationPath(): string;
  canMoveUp(): boolean;
  canMoveDown(): boolean;
  canIndent(): boolean;
  canOutdent(): boolean;
  moveUp(): void;
  moveDown(): void;
  indent(): void;
  outdent(): void;
  isEmpty(inclChildren: boolean): boolean;
  clone(): IBrainRuleDef;
}

/** Events emitted by an {@link IBrainTileSet}. */
export type BrainTileSetEvents = {
  tileSet_dirtyChanged: { side: RuleSide; isDirty: boolean };
  tileSet_typechecked: { side: RuleSide; typecheckResult?: unknown };
};

/** Ordered set of tiles backing one side (`when` or `do`) of a rule. */
export interface IBrainTileSet {
  rule(): IBrainRuleDef | undefined;
  side(): RuleSide;
  tiles(): ReadonlyList<IBrainTileDef>;
  events(): EventEmitterConsumer<BrainTileSetEvents>;
  isDirty(): boolean;
  markDirty(): void;
  appendTile(tileDef: IBrainTileDef): void;
  insertTileAtIndex(index: number, tileDef: IBrainTileDef): void;
  replaceTileAtIndex(index: number, tileDef: IBrainTileDef): boolean;
  removeTileAtIndex(index: number): void;
  containsTileId(tileId: string): boolean;
  isEmpty(): boolean;
}
