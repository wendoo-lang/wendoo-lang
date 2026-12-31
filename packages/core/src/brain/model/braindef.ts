import type { Localizer } from "../../localization/localizer";
import { Dict } from "../../platform/dict";
import { Error } from "../../platform/error";
import { List, type ReadonlyList } from "../../platform/list";
import { StringUtils as SU } from "../../platform/string";
import type { IBrain, IConversionRegistry, IRngServices, ITypeRegistry } from "../../runtime";
import { EventEmitter, type EventEmitterConsumer } from "../../util/event-emitter";
import { type OpResult, opFailure, opSuccess } from "../../util/op-result";
import { Brain } from "../brain";
import {
  type BrainDefEvents,
  getPageIdFromTileId,
  type IBrainDef,
  type IBrainPageDef,
  type IBrainTileDef,
  type ITileCatalog,
  isPageTileId,
  mkPageTileId,
  type RuleTriggerMode,
} from "../interfaces";
import type { BrainServices } from "../services";
import { type CatalogTileJson, TileCatalog } from "../tiles/catalog";
import { BrainTilePageDef } from "../tiles/pagetiles";
import type { PersistedIdRef } from "./brain-json-persisted";
import { mintDocumentId } from "./document-id";
import { BrainPageDef, type PageJson } from "./pagedef";
import type { RuleJson } from "./ruledef";

/** Serialized form of an {@link IBrainDef}: id, name, tile catalog, and page list. */
export interface BrainJson {
  version: number;

  /** Stable unique brain id. Optional; a missing id is minted on load. */
  id?: string;

  name: string;
  catalog: ReadonlyList<CatalogTileJson>;
  pages: ReadonlyList<PageJson>;
}

/**
 * Everything a brain holds but its id, standing in no brain. Get one from
 * {@link BrainDef.contentFromJson} or {@link BrainDef.swapContent}, and give it
 * to `swapContent` of the brain it came from. It is put in as it is, not
 * copied, so it stands in the brain from then on.
 */
export interface BrainContent {
  readonly name: string;
  readonly pages: ReadonlyList<BrainPageDef>;
  /** The tiles of the brain's own catalog. */
  readonly tiles: ReadonlyList<IBrainTileDef>;
  /** Catalogs the pages resolve tiles against beside the brain's own. */
  readonly extraCatalogs?: ReadonlyList<ITileCatalog>;
}

// Maximum allowed length for brain names.
// WARNING: This value must never be lowered, as it could invalidate existing saves. It may be safely increased.
/** Maximum length of a brain's display name. Never reduce this value. */
export const kMaxBrainNameLength = 100; // never reduce this value!

// Maximum allowed number of pages in a brain.
// WARNING: This value must never be lowered, as it could invalidate existing saves. It may be safely increased.
/** Maximum number of pages a single brain may contain. Never reduce this value. */
export const kMaxBrainPageCount = 20; // never reduce this value!

/** Warning codes emitted by {@link BrainDef} during page operations. */
export const BrainDefWarningCode = {
  MaxPagesExceeded: "MaxPagesExceeded",
  PageIndexOutOfBounds: "PageIndexOutOfBounds",
} as const;

/** Union of all {@link BrainDefWarningCode} values. */
export type BrainDefWarningCode = (typeof BrainDefWarningCode)[keyof typeof BrainDefWarningCode];

// Current serialization version.
const kVersion = 1;

function buildDeserializationCatalogs(
  brainCatalog: ITileCatalog,
  servicesTiles: ITileCatalog,
  extraCatalogs?: ReadonlyList<ITileCatalog>
): List<ITileCatalog> {
  const catalogs = new List<ITileCatalog>();

  if (extraCatalogs) {
    for (let i = 0; i < extraCatalogs.size(); i++) {
      catalogs.push(extraCatalogs.get(i)!);
    }
  }

  catalogs.push(brainCatalog);
  catalogs.push(servicesTiles);
  return catalogs;
}

// -- JSON plain-object conversion helpers ------------------------------------
// JSON.stringify serializes List<T> as T[] (via List.toJSON). When the result
// is read back with JSON.parse all collections are plain arrays, not List<T>.
// The exported brainJsonFromPlain converts the raw JSON.parse output into the
// List-based BrainJson expected by BrainDef.fromJson.

function convertPlainRule_(plain: unknown): RuleJson {
  const r = plain as {
    version: number;
    ruleId?: string;
    when: string[];
    do: string[];
    children: unknown[];
    comment?: string;
    trigger?: RuleTriggerMode;
  };
  const plainChildren = List.from(r.children);
  const children = new List<RuleJson>();
  for (let i = 0; i < plainChildren.size(); i++) {
    children.push(convertPlainRule_(plainChildren.get(i)));
  }
  const json: RuleJson = { version: r.version, when: List.from(r.when), do: List.from(r.do), children };
  if (r.ruleId !== undefined) {
    json.ruleId = r.ruleId;
  }
  if (r.comment !== undefined) {
    json.comment = r.comment;
  }
  if (r.trigger !== undefined) {
    json.trigger = r.trigger;
  }
  return json;
}

function convertPlainPage_(plain: unknown): PageJson {
  const p = plain as { version: number; pageId: string; name: string; rules: unknown[] };
  const plainRules = List.from(p.rules);
  const rules = new List<RuleJson>();
  for (let i = 0; i < plainRules.size(); i++) {
    rules.push(convertPlainRule_(plainRules.get(i)));
  }
  return { version: p.version, pageId: p.pageId, name: p.name, rules };
}

/**
 * Convert a plain JavaScript object produced by JSON.parse into the
 * List-based BrainJson required by BrainDef.fromJson.
 *
 * JSON.stringify serializes List<T> as a plain T[] array, so a JSON
 * round-trip through JSON.parse produces plain arrays rather than Lists.
 * Call this function on the JSON.parse output before passing it to fromJson.
 */
export function brainJsonFromPlain(plain: unknown): BrainJson {
  const obj = plain as { version: number; id?: string; name: string; catalog: CatalogTileJson[]; pages: unknown[] };
  const catalog = List.from(obj.catalog);
  const plainPages = List.from(obj.pages);
  const pages = new List<PageJson>();
  for (let i = 0; i < plainPages.size(); i++) {
    pages.push(convertPlainPage_(plainPages.get(i)));
  }
  return { version: obj.version, id: obj.id, name: obj.name, catalog, pages };
}

/** Concrete {@link IBrainDef} implementation: in-memory brain model with mutation, serialization, and compilation. */
export class BrainDef implements IBrainDef {
  private name_: string = "Unnamed Brain";
  private readonly pages_ = new List<BrainPageDef>();
  private readonly emitter_ = new EventEmitter<BrainDefEvents>();
  private readonly pageSubscriptions_ = new Dict<BrainPageDef, () => void>();
  private readonly catalog_ = new TileCatalog();
  private readonly services_: BrainServices;
  private readonly id_: string;
  private extraCatalogs_?: ReadonlyList<ITileCatalog>;
  private readonly persistedIdRefs_ = new Dict<string, PersistedIdRef>();

  constructor(services: BrainServices, id?: string) {
    this.services_ = services;
    this.id_ = id ?? mintDocumentId(services.app.rng);
  }

  deserializationCatalogs(): List<ITileCatalog> {
    return buildDeserializationCatalogs(this.catalog_, this.servicesTiles(), this.extraCatalogs_);
  }

  servicesTiles(): ITileCatalog {
    return this.services_.edit.tiles;
  }

  servicesConversions(): IConversionRegistry {
    return this.services_.shared.conversions;
  }

  servicesTypeRegistry(): ITypeRegistry {
    return this.services_.runtime.types;
  }

  servicesLocalizer(): Localizer {
    return this.services_.app.localizer;
  }

  servicesRng(): IRngServices {
    return this.services_.app.rng;
  }

  static emptyBrainDef(services: BrainServices, name?: string): BrainDef {
    const brainDef = new BrainDef(services);
    if (name) {
      brainDef.setName(name);
    }
    brainDef.appendNewPage();
    return brainDef;
  }

  pages(): List<IBrainPageDef> {
    return this.pages_ as unknown as List<IBrainPageDef>;
  }

  events(): EventEmitterConsumer<BrainDefEvents> {
    return this.emitter_.consumer();
  }

  id(): string {
    return this.id_;
  }

  name(): string {
    return this.name_;
  }

  catalog(): ITileCatalog {
    return this.catalog_;
  }

  setName(newName: string) {
    newName = newName || "Unnamed Brain";
    if (newName === this.name_) {
      return;
    }
    if (SU.length(newName) > kMaxBrainNameLength) {
      newName = SU.substring(newName, 0, kMaxBrainNameLength);
    }
    const oldName = this.name_;
    this.name_ = newName;
    this.emitter_.emit("name_changed", { oldName, newName });
  }

  typecheck(): void {
    this.pages_.forEach((page) => {
      page.typecheck();
    });
  }

  compile(): IBrain {
    return new Brain(this, this.services_);
  }

  /**
   * Name for a new page going in at `index`: "Page N", N counting from one,
   * raised until no page of the brain has the name in any letter case.
   */
  private newPageName_(index: number): string {
    const taken = new Dict<string, boolean>();
    this.pages_.forEach((page) => {
      taken.set(SU.toLowerCase(page.name()), true);
    });
    let pageNumber = index + 1;
    while (taken.has(`page ${pageNumber}`)) {
      pageNumber++;
    }
    return `Page ${pageNumber}`;
  }

  appendNewPage(): OpResult<{ page: BrainPageDef; index: number }> {
    const page = new BrainPageDef(this.services_.app.rng);
    page.setName(this.newPageName_(this.pages_.size()));
    const addPageResult = this.addPage(page);
    if (!addPageResult.success) {
      return opFailure(BrainDefWarningCode.MaxPagesExceeded);
    }
    // Add a blank rule to the new page
    const rule = page.appendNewRule();
    const index = this.pages_.size() - 1;
    this.emitter_.emit("brain_changed", { what: "page_added" });
    rule.typecheck();
    return opSuccess({ page, index });
  }

  addPage(page: BrainPageDef): OpResult<{ page: BrainPageDef; index: number }> {
    if (this.pages_.size() >= kMaxBrainPageCount) {
      return opFailure(BrainDefWarningCode.MaxPagesExceeded);
    }
    this.pages_.push(page);
    page.setBrain(this);
    this.subscribeToPage_(page);
    const index = this.pages_.size() - 1;
    this.syncPageTiles_();
    this.emitter_.emit("brain_changed", { what: "page_added" });
    page.typecheck();
    return opSuccess({ page, index });
  }

  removePageAtIndex(index: number): OpResult<boolean> {
    const page = this.pages_.get(index);
    if (page) {
      this.unsubscribeFromPage_(page);
      page.leaveBrain_();
      this.pages_.remove(index);
      this.syncPageTiles_();
      this.emitter_.emit("brain_changed", { what: "page_removed" });
      return opSuccess(true);
    }
    return opFailure(BrainDefWarningCode.PageIndexOutOfBounds);
  }

  insertPageAtIndex(index: number, page: BrainPageDef): OpResult<{ page: BrainPageDef; index: number }> {
    if (this.pages_.size() >= kMaxBrainPageCount) {
      return opFailure(BrainDefWarningCode.MaxPagesExceeded);
    }
    this.pages_.insert(index, page);
    page.setBrain(this);
    this.subscribeToPage_(page);
    this.syncPageTiles_();
    this.emitter_.emit("brain_changed", { what: "page_added" });
    page.typecheck();
    return opSuccess({ page, index });
  }

  insertNewPageAtIndex(index: number): OpResult<{ page: BrainPageDef; index: number }> {
    const page = new BrainPageDef(this.services_.app.rng);
    page.setName(this.newPageName_(index));
    // Add a blank rule to the new page
    page.appendNewRule();
    return this.insertPageAtIndex(index, page);
  }

  containsTileId(tileId: string): boolean {
    for (let i = 0; i < this.pages_.size(); i++) {
      const page = this.pages_.get(i);
      if (page.containsTileId(tileId)) {
        return true;
      }
    }
    return false;
  }

  resolvePlacedTiles(extraCatalogs: ReadonlyList<ITileCatalog>): boolean {
    this.extraCatalogs_ = extraCatalogs;
    const catalogs = this.deserializationCatalogs();
    let changed = false;
    this.pages_.forEach((page) => {
      if (page.resolveTiles_(catalogs)) changed = true;
    });
    return changed;
  }

  purgeUnusedTiles(): void {
    const allTiles = this.catalog_.getAll();
    const tilesToRemove = new List<string>();

    for (let i = 0; i < allTiles.size(); i++) {
      const tile = allTiles.get(i);
      if (!this.containsTileId(tile.tileId)) {
        tilesToRemove.push(tile.tileId);
      }
    }

    for (let i = 0; i < tilesToRemove.size(); i++) {
      const tileId = tilesToRemove.get(i);
      this.catalog_.delete(tileId);
    }

    // Re-sync page tiles after purge to ensure all living pages have tiles
    this.syncPageTiles_();
  }

  /**
   * Structured persisted references keyed by the runtime identifier they
   * minted at load time. Consulted when this brain is serialized so
   * identifiers without a live model backing (unresolved tiles, unregistered
   * variable types) keep their persisted identity.
   */
  persistedIdRefs(): Dict<string, PersistedIdRef> {
    return this.persistedIdRefs_;
  }

  private copyPersistedIdRefsFrom_(source: BrainDef): void {
    source.persistedIdRefs_.forEach((ref, id) => {
      this.persistedIdRefs_.set(id, ref);
    });
  }

  /**
   * A separate brain holding a copy of this brain's content, carrying a freshly
   * minted id of its own. Use it to duplicate a brain into a second brain.
   *
   * @param extraCatalogs Catalogs the copy resolves tiles against; this brain's
   * own extra catalogs when omitted.
   */
  clone(extraCatalogs?: ReadonlyList<ITileCatalog>): BrainDef {
    return this.copyContent_(undefined, extraCatalogs);
  }

  /**
   * A detached copy of this brain to edit, carrying this brain's id. Content
   * changes made to it do not reach this brain, and saving it back over this
   * brain keeps the brain's identity.
   *
   * @param extraCatalogs Catalogs the copy resolves tiles against; this brain's
   * own extra catalogs when omitted.
   */
  workingCopy(extraCatalogs?: ReadonlyList<ITileCatalog>): BrainDef {
    return this.copyContent_(this.id_, extraCatalogs);
  }

  private copyContent_(id: string | undefined, extraCatalogs?: ReadonlyList<ITileCatalog>): BrainDef {
    const json: BrainJson = { ...this.toJson(), id };
    const copy = BrainDef.fromJson(json, this.services_, extraCatalogs ?? this.extraCatalogs_);
    copy.copyPersistedIdRefsFrom_(this);
    return copy;
  }

  /**
   * Replace all content of this brain in-place with the content of the source
   * brain. The replacement is performed via a JSON round-trip so the resulting
   * data is fully independent of the source.
   */
  replaceContentFrom(source: BrainDef, extraCatalogs?: ReadonlyList<ITileCatalog>): void {
    this.copyPersistedIdRefsFrom_(source);
    this.replaceContentFromJson(source.toJson(), extraCatalogs);
  }

  /**
   * Replace all content of this brain in-place using the provided JSON
   * snapshot. Equivalent to replaceContentFrom but avoids an extra toJson()
   * call when the caller already holds a BrainJson.
   */
  replaceContentFromJson(json: BrainJson, extraCatalogs?: ReadonlyList<ITileCatalog>): void {
    this.swapContent(this.contentFromJson(json, extraCatalogs));
  }

  /**
   * Build from `json` a content that {@link swapContent} can put into this
   * brain. The brain itself is left as it is.
   *
   * @param extraCatalogs Catalogs the content resolves tiles against; this
   * brain's own extra catalogs when omitted.
   */
  contentFromJson(json: BrainJson, extraCatalogs?: ReadonlyList<ITileCatalog>): BrainContent {
    const catalog = new TileCatalog();
    catalog.deserializeJson(json.catalog, this.services_);
    const extras = extraCatalogs ?? this.extraCatalogs_;
    const catalogs = buildDeserializationCatalogs(catalog, this.servicesTiles(), extras);
    const pages = new List<BrainPageDef>();
    for (let i = 0; i < json.pages.size(); i++) {
      const pageJson = json.pages.get(i);
      const page = new BrainPageDef(this.services_.app.rng, pageJson.pageId);
      page.deserializeJson(pageJson, catalogs);
      pages.push(page);
    }
    return { name: json.name, pages, tiles: catalog.getAll(), extraCatalogs: extras };
  }

  /**
   * Put `content` into this brain in place of what it holds, and return what it
   * held. Swapping that back in restores the very pages, rules and tiles that
   * stood before, so an edit that holds one of them still applies. The brain
   * keeps its id and its catalog object.
   *
   * Emits a single "brain_changed" event with what="brain_replaced".
   */
  swapContent(content: BrainContent): BrainContent {
    const held: BrainContent = {
      name: this.name_,
      pages: List.from(this.pages_.toArray()),
      tiles: this.catalog_.getAll(),
      extraCatalogs: this.extraCatalogs_,
    };
    held.pages.forEach((page) => {
      this.unsubscribeFromPage_(page);
      page.leaveBrain_();
    });
    this.pages_.clear();
    this.catalog_.clear();

    this.setName(content.name);
    this.extraCatalogs_ = content.extraCatalogs;
    content.tiles.forEach((tile) => {
      this.catalog_.registerTileDef(tile);
    });
    content.pages.forEach((page) => {
      this.pages_.push(page);
      page.setBrain(this);
      this.subscribeToPage_(page);
    });
    this.syncPageTiles_();
    this.typecheck();
    this.emitter_.emit("brain_changed", { what: "brain_replaced" });
    return held;
  }

  toJson(): BrainJson {
    const pages = new List<PageJson>();
    for (let i = 0; i < this.pages_.size(); i++) {
      pages.push(this.pages_.get(i).toJson());
    }

    return { version: kVersion, id: this.id_, name: this.name_, catalog: this.catalog_.toJson(), pages };
  }

  static fromJson(json: BrainJson, services: BrainServices, extraCatalogs?: ReadonlyList<ITileCatalog>): BrainDef {
    if (json.version !== kVersion) {
      throw new Error(`BrainDef.fromJson: unsupported version ${json.version}`);
    }

    const brain = new BrainDef(services, json.id);
    brain.extraCatalogs_ = extraCatalogs;
    brain.setName(json.name);

    // Restore the local catalog first so tile references can be resolved
    brain.catalog_.deserializeJson(json.catalog, brain.services_);

    // Build the catalog chain: local catalog + global catalog
    const catalogs = buildDeserializationCatalogs(brain.catalog_, brain.servicesTiles(), extraCatalogs);

    // Restore pages
    for (let i = 0; i < json.pages.size(); i++) {
      const pageJson = json.pages.get(i);
      const page = new BrainPageDef(brain.services_.app.rng, pageJson.pageId);
      brain.addPage(page);
      page.deserializeJson(pageJson, catalogs);
    }

    // addPage() ran syncPageTiles_() while pages still had their default
    // names; page.deserializeJson() assigns name_ directly without emitting
    // name_changed. Re-sync so tile labels reflect the deserialized names.
    brain.syncPageTiles_();

    return brain;
  }

  /**
   * Ensures that every living page has a corresponding BrainTilePageDef in the
   * local catalog with an up-to-date display label, and that tiles whose pages
   * no longer exist are marked hidden.
   */
  private syncPageTiles_(): void {
    // Collect the set of pageIds that currently exist
    const livingPageIds = new Dict<string, BrainPageDef>();
    for (let i = 0; i < this.pages_.size(); i++) {
      const page = this.pages_.get(i);
      livingPageIds.set(page.pageId(), page);
    }

    // Ensure each living page has a tile; update label if needed
    const pageIds = livingPageIds.keys();
    for (let i = 0; i < pageIds.size(); i++) {
      const pageId = pageIds.get(i);
      const page = livingPageIds.get(pageId)!;
      const tileId = mkPageTileId(pageId);

      const existing = this.catalog_.get(tileId) as BrainTilePageDef | undefined;
      if (existing && existing.kind === "page") {
        // Update label and unhide
        if (existing.metadata) {
          existing.metadata.label = page.name();
        }
        existing.hidden = false;
      } else {
        // Create a new page tile
        const tileDef = new BrainTilePageDef(pageId, page.name());
        this.catalog_.registerTileDef(tileDef);
      }
    }

    // Hide orphaned page tiles (page was removed)
    const allTiles = this.catalog_.getAll();
    for (let i = 0; i < allTiles.size(); i++) {
      const tile = allTiles.get(i);
      if (isPageTileId(tile.tileId)) {
        const tilePageId = getPageIdFromTileId(tile.tileId);
        if (tilePageId !== undefined && !livingPageIds.has(tilePageId)) {
          tile.hidden = true;
        }
      }
    }
  }

  private subscribeToPage_(page: BrainPageDef): void {
    // Unsubscribe first if already subscribed (safety)
    this.unsubscribeFromPage_(page);

    const unsubPageChanged = page.events().on("page_changed", (data) => {
      this.emitter_.emit("brain_changed", {
        what: "page_changed",
        pageWhat: data.what,
        ruleWhat: data.ruleWhat,
      });
    });
    const unsubNameChanged = page.events().on("name_changed", () => {
      this.syncPageTiles_();
    });
    const unsubscribe = () => {
      unsubPageChanged();
      unsubNameChanged();
    };
    this.pageSubscriptions_.set(page, unsubscribe);
  }

  private unsubscribeFromPage_(page: BrainPageDef): void {
    const unsubscribe = this.pageSubscriptions_.get(page);
    if (unsubscribe) {
      unsubscribe();
      this.pageSubscriptions_.delete(page);
    }
  }
}
