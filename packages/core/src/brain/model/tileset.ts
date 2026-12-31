import { Error } from "../../platform/error";
import { List, type ReadonlyList } from "../../platform/list";
import { logger } from "../../platform/logger";
import { StringUtils as SU } from "../../platform/string";
import { EventEmitter, type EventEmitterConsumer } from "../../util";
import type { TypecheckResult } from "../compiler";
import { printExpr } from "../compiler/expr-printer";
import type { Expr } from "../compiler/types";
import {
  type BrainTileSetEvents,
  type IBrainRuleDef,
  type IBrainTileDef,
  type IBrainTileSet,
  type ITileCatalog,
  parseTileId,
  RuleSide,
} from "../interfaces";
import { BrainTileMissingDef } from "../tiles/missing";

/** Maximum number of tiles in a single rule's WHEN or DO tile set. Never reduce this value. */
export const kMaxTileSetSize = 20; // never reduce this value!

/** Stable error codes thrown when a tile set is given a tile the document cannot carry. */
export const UnregisteredTileErrorCode = {
  /**
   * A document-scoped tile def -- one whose only persisted home is the owning
   * brain's catalog -- was placed in a rule without being registered there.
   */
  NotInDocumentCatalog: "UNREGISTERED_TILE_NOT_IN_DOCUMENT_CATALOG",
} as const;

/** Union of all {@link UnregisteredTileErrorCode} values. */
export type UnregisteredTileErrorCode = (typeof UnregisteredTileErrorCode)[keyof typeof UnregisteredTileErrorCode];

function createMissingTileFallback(tileId: string): BrainTileMissingDef {
  logger.warn(`BrainTileSet: tileId '${tileId}' not found -- inserting missing-tile placeholder`);
  const parsed = parseTileId(tileId);
  const kind = parsed ? parsed.area : "undefined";
  const id = parsed ? parsed.id : tileId;
  const dotIdx = SU.lastIndexOf(id, ".");
  const label = dotIdx >= 0 ? SU.substring(id, dotIdx + 1) : id;
  return new BrainTileMissingDef(tileId, kind, label);
}

/** The tile that a reference to `tileId` resolves to: that of the first of `catalogs` holding it, or undefined. */
function findTileDef(catalogs: ReadonlyList<ITileCatalog>, tileId: string): IBrainTileDef | undefined {
  for (let i = 0; i < catalogs.size(); i++) {
    const tileDef = catalogs.get(i).get(tileId);
    if (tileDef) return tileDef;
  }
  return undefined;
}

/** Concrete {@link IBrainTileSet}: ordered list of tiles backing one side of a rule. */
export class BrainTileSet implements IBrainTileSet {
  private readonly tiles_ = new List<IBrainTileDef>();
  private readonly emitter_ = new EventEmitter<BrainTileSetEvents>();
  private typecheckResult_: TypecheckResult | undefined;
  private sideExpr_: Expr | undefined;
  private dirty: boolean = false; // dirty = needs recompilation

  constructor(
    private readonly rule_: IBrainRuleDef | undefined,
    private readonly side_: RuleSide
  ) {}

  tiles(): ReadonlyList<IBrainTileDef> {
    return this.tiles_.asReadonly();
  }

  events(): EventEmitterConsumer<BrainTileSetEvents> {
    return this.emitter_.consumer();
  }

  /**
   * Returns the parsed expression for this side, or undefined if no typecheck
   * has been performed yet or the tileset is dirty.
   */
  expr(): Expr | undefined {
    if (this.dirty) return undefined;
    return this.sideExpr_;
  }

  rule(): IBrainRuleDef | undefined {
    return this.rule_;
  }

  side(): RuleSide {
    return this.side_;
  }

  /**
   * Returns the most recent typecheck result stored for this tileset, or
   * undefined if the tileset has never been typechecked.
   */
  typecheckResult(): TypecheckResult | undefined {
    return this.typecheckResult_;
  }

  /** Whether this side is marked dirty: set by `markDirty`, cleared by a stored typecheck result or `markClean`. */
  isDirty(): boolean {
    return this.dirty;
  }

  markDirty(): void {
    this.dirty = true;
    this.emitter_.emit("tileSet_dirtyChanged", { side: this.side_, isDirty: true });
  }

  markClean(): void {
    this.dirty = false;
    this.emitter_.emit("tileSet_dirtyChanged", { side: this.side_, isDirty: false });
  }

  gatherCatalogs(): List<ITileCatalog> {
    const catalogs = List.empty<ITileCatalog>();
    const brain = this.rule_?.page()?.brain();
    if (brain) {
      catalogs.push(brain.servicesTiles());
    }
    const brainCatalog = brain?.catalog();
    if (brainCatalog) {
      catalogs.push(brainCatalog);
    }
    // FUTURE: push ancestor rule catalogs
    let currentRule: IBrainRuleDef | undefined = this.rule_;
    while (currentRule) {
      currentRule = currentRule.ancestor();
    }
    return catalogs;
  }

  /**
   * Set the compile result for this tileset. Called from BrainRuleDef.compile().
   * @param result The combined compile result for both WHEN and DO sides
   */
  setTypecheckResult(result: TypecheckResult): void {
    this.typecheckResult_ = result;

    // Extract per-side expression
    const sideResult = this.side_ === RuleSide.When ? result.whenParseResult : result.doParseResult;
    this.sideExpr_ = sideResult.exprs.size() > 0 ? sideResult.exprs.get(0) : undefined;

    if (logger.isDebugEnabled()) {
      const locationPath =
        (this.side_ === RuleSide.When ? "WHEN: " : "DO: ") + (this.rule_ ? this.rule_.getLocationPath() : "<unruled>");
      logger.debug(`${locationPath}\n${printExpr(this.typecheckResult_.parseResult.exprs)}`);
      // Log diagnostics
      this.typecheckResult_.parseResult.diags.forEach((diag) => {
        logger.debug(`  PARSE DIAG: ${diag.message} (from ${diag.span.from} to ${diag.span.to})`);
      });
      this.typecheckResult_.typeInfo.diags.forEach((diag) => {
        logger.debug(`  TYPE DIAG: ${diag.message} (node #${diag.nodeId})`);
      });
    }

    this.dirty = false;
    this.emitter_.emit("tileSet_typechecked", { side: this.side_, typecheckResult: this.typecheckResult_ });
    this.emitter_.emit("tileSet_dirtyChanged", { side: this.side_, isDirty: false });
  }

  /**
   * Rejects `tileDef` when its `persist` flag makes the owning brain's catalog
   * its only persisted home and that catalog does not hold it. Throws
   * {@link UnregisteredTileErrorCode.NotInDocumentCatalog}; register the tile in
   * the brain's catalog before placing it. A placeholder for a missing tile needs
   * no entry: the rule persists the id it is made from.
   */
  private requireDocumentCatalogEntry_(tileDef: IBrainTileDef): void {
    if (!tileDef.persist || tileDef.kind === "missing") return;
    const brain = this.rule_?.page()?.brain();
    if (!brain || brain.catalog().has(tileDef.tileId)) return;
    throw new Error(
      `${UnregisteredTileErrorCode.NotInDocumentCatalog}: tile '${tileDef.tileId}' is not registered in the brain's catalog`
    );
  }

  appendTile(tileDef: IBrainTileDef): void {
    this.requireDocumentCatalogEntry_(tileDef);
    this.tiles_.push(tileDef);
    this.markDirty();
  }

  insertTileAtIndex(index: number, tileDef: IBrainTileDef): void {
    this.requireDocumentCatalogEntry_(tileDef);
    this.tiles_.insert(index, tileDef);
    this.markDirty();
  }

  replaceTileAtIndex(index: number, tileDef: IBrainTileDef): boolean {
    if (index < 0 || index >= this.tiles_.size()) {
      return false;
    }
    this.requireDocumentCatalogEntry_(tileDef);
    this.tiles_.set(index, tileDef);
    this.markDirty();
    return true;
  }

  removeTileAtIndex(index: number): void {
    if (index < 0 || index >= this.tiles_.size()) {
      return;
    }
    this.tiles_.remove(index);
    this.markDirty();
  }

  containsTileId(tileId: string): boolean {
    for (let i = 0; i < this.tiles_.size(); i++) {
      const tileDef = this.tiles_.get(i);
      if (tileDef.tileId === tileId) {
        return true;
      }
    }
    return false;
  }

  isEmpty(): boolean {
    return this.tiles_.size() === 0;
  }

  // -- JSON serialization (parallel to binary below) -------------------------

  toJson(): List<string> {
    const tileIds = new List<string>();
    this.tiles_.forEach((tileDef) => {
      tileIds.push(tileDef.tileId);
    });
    return tileIds;
  }

  deserializeJson(json: ReadonlyList<string>, catalogs: List<ITileCatalog>): void {
    for (let i = 0; i < json.size(); i++) {
      const tileId = json.get(i);
      this.tiles_.push(findTileDef(catalogs, tileId) ?? createMissingTileFallback(tileId));
    }
  }

  /**
   * Have each tile be the one {@link deserializeJson} makes of its id with
   * `catalogs`. Marks this side dirty where that changes a tile. Returns whether
   * it did.
   */
  resolveTiles_(catalogs: ReadonlyList<ITileCatalog>): boolean {
    let changed = false;
    for (let i = 0; i < this.tiles_.size(); i++) {
      const tileDef = this.tiles_.get(i);
      const found = findTileDef(catalogs, tileDef.tileId);
      if (found === tileDef || (found === undefined && tileDef.kind === "missing")) continue;
      this.tiles_.set(i, found ?? createMissingTileFallback(tileDef.tileId));
      changed = true;
    }
    if (changed) this.markDirty();
    return changed;
  }
}
