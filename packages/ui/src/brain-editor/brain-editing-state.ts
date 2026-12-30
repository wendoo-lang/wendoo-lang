import { List, type ReadonlyList } from "@wendoo/core";
import type { IBrainRuleDef, IBrainTileSet, ITileCatalog } from "@wendoo/core/brain";
import {
  AddRuleCommand,
  BrainChangeKind,
  BrainCommandHistory,
  type BrainDef,
  BrainEditOrigin,
  type BrainJson,
  type BrainPageDef,
  BrainTileSet,
  ReplaceBrainCommand,
} from "@wendoo/core/brain/model";
import { detachedBrainSnapshot, replaceBrainContent, watchBrainEdits } from "./editor-session";

/** How far the rules of a page are scrolled, in CSS pixels of the rules at their own size, which no zoom changes. */
export interface ScrollPlace {
  readonly left: number;
  readonly top: number;
}

const kScrollStart: ScrollPlace = { left: 0, top: 0 };

/**
 * The page an editing state shows. A new object stands for each move to another
 * page and each change to the list of pages.
 */
export interface ShownPage {
  /** The page, or undefined in a brain without pages. */
  readonly pageDef: BrainPageDef | undefined;
  /** Its number, counting from one; zero in a brain without pages. */
  readonly pageNumber: number;
  readonly pageCount: number;
  /** Tells this object from every other, of any editing state. */
  readonly key: number;
}

let lastShownPageKey = 0;

/** Options of a {@link BrainEditingState}. */
export interface BrainEditingStateOptions {
  /**
   * Answers the catalogs of the app and of the project's libraries, as they are
   * at the call. Without it the brain resolves its tiles against the catalogs it
   * was made with.
   */
  readonly tileCatalogs?: () => readonly ITileCatalog[] | undefined;
}

/** True when no page of `brainDef` holds a rule. */
function brainHoldsNoRule(brainDef: BrainDef): boolean {
  return brainDef
    .pages()
    .toArray()
    .every((pageDef) => pageDef.children().size() === 0);
}

/**
 * What `brainDef` holds, as text that is equal for equal content: its name, its
 * pages, and the tiles they place. Tiles placed nowhere, the order of the
 * catalog and the ids of the rules make no difference.
 */
function contentText(brainDef: BrainDef): string {
  const { name, catalog, pages } = brainDef.toJson();
  const placed = catalog
    .toArray()
    .filter(({ tileId }) => brainDef.containsTileId(tileId))
    .sort((a, b) => (a.tileId < b.tileId ? -1 : 1));
  const pagesText = JSON.stringify(pages, (key, value) => (key === "ruleId" ? undefined : value));
  return JSON.stringify([name, placed, pagesText]);
}

/** Have `side` hold for each of its tiles what loading the tile's id against `catalogs` gives. */
function resolveSide(side: IBrainTileSet, catalogs: List<ITileCatalog>): void {
  side.tiles().forEach((tile, index) => {
    const found = catalogs.toArray().find((catalog) => catalog.has(tile.tileId));
    if (found ? found.get(tile.tileId) === tile : tile.kind === "missing") return;
    const loaded = new BrainTileSet(undefined, side.side());
    loaded.deserializeJson(List.from([tile.tileId]), catalogs);
    side.replaceTileAtIndex(index, loaded.tiles().get(0));
  });
}

/**
 * Have every placed tile of `brainDef` be what loading the brain now would make
 * of it: the tile the catalogs hold, or a placeholder where none does. Rules and
 * ids stay as they are.
 */
function resolvePlacedTiles(brainDef: BrainDef): void {
  const catalogs = brainDef.deserializationCatalogs();
  const resolveRule = (rule: IBrainRuleDef): void => {
    resolveSide(rule.when(), catalogs);
    resolveSide(rule.do(), catalogs);
    rule.children().forEach(resolveRule);
  };
  brainDef.pages().forEach((pageDef) => {
    pageDef.children().forEach(resolveRule);
  });
}

/**
 * What the editor keeps of one brain: the working copy being edited, its undo
 * history, the page shown and how far that is scrolled.
 *
 * A host creates one for a brain, hands it to a continuous `BrainEditorDialog`
 * as `editingState`, and keeps it for as long as the editor is to find
 * everything as it was left. The working copy carries the id of the brain it
 * was made from and never follows that brain; give it content from elsewhere
 * with {@link replaceFromOutside}, and hear of its edits with
 * {@link watchEdits}. An editor shows one state at a time, and a state stands in
 * one editor at a time. A batch still open as the state goes out of sight plays
 * on.
 */
export class BrainEditingState {
  /** The working copy. It is the same object for the life of the state. */
  readonly brainDef: BrainDef;
  /** The history every edit of the working copy runs through. */
  readonly history = new BrainCommandHistory();

  private readonly readTileCatalogs: () => readonly ITileCatalog[] | undefined;
  private readonly listeners = new Set<() => void>();
  private version_ = 0;
  private shownPage_: ShownPage;
  private scroll_: ScrollPlace = kScrollStart;
  private hasBeenShown = false;
  private opening?: object;
  /** What Undo All Changes returns to; undefined until the state is first shown. */
  private baseline?: { readonly json: BrainJson; readonly text: string };
  /** Whether the content differs from the baseline; undefined until it is next read. */
  private differs?: boolean;

  /** @param source - The brain to edit a copy of. It is left untouched. */
  constructor(source: BrainDef, options: BrainEditingStateOptions = {}) {
    this.readTileCatalogs = options.tileCatalogs ?? (() => undefined);
    this.brainDef = this.copyToEdit(source);
    this.shownPage_ = this.pageAt(0);

    this.brainDef.events().on("brain_changed", ({ what }) => {
      if (what === "page_added" || what === "page_removed") {
        this.standPage(Math.max(this.shownPage_.pageNumber - 1, 0));
      } else if (what === "brain_replaced") {
        this.refreshTileCatalogs();
        const pageId = this.shownPage_.pageDef?.pageId();
        this.standPage(pageId === undefined ? 0 : Math.max(this.pageIndexOf(pageId), 0));
      }
    });
    this.history.onChange((_, kind) => {
      // A step holds the tiles as they were when it was made.
      if (kind === BrainChangeKind.Undo || kind === BrainChangeKind.Redo) resolvePlacedTiles(this.brainDef);
      this.differs = undefined;
      this.notify();
    });
  }

  /**
   * Call `listener` after each change of the history, of the page shown or of
   * what Undo All Changes returns to. Returns the unsubscribe.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Call `listener` after each edit of the person or a tool, whether the state is
   * shown or not: each command, undo and redo, and a batch once as it closes. The
   * editor's own changes and {@link replaceFromOutside} are not told of.
   * `snapshot` takes a {@link snapshot} of the brain as it stands when called.
   * Returns the unsubscribe.
   */
  watchEdits(listener: (snapshot: () => BrainDef, origin: BrainEditOrigin) => void): () => void {
    return watchBrainEdits(
      this.history,
      () => this.brainDef,
      (_, origin) => listener(() => this.snapshot(), origin)
    );
  }

  /** A number that changes with everything {@link subscribe} tells of. */
  version(): number {
    return this.version_;
  }

  /**
   * A detached copy of the brain as it stands, its unused tiles purged. It can be
   * read whether or not an editor shows the state.
   */
  snapshot(): BrainDef {
    this.refreshTileCatalogs();
    return detachedBrainSnapshot(this.brainDef);
  }

  /**
   * Replace the whole content with that of `brain`, which came from outside the
   * editor, as one step of the history. The step is not reported as an edit; its
   * undo is. An open batch is closed first, keeping its commands as a step of
   * their own; end a running assistant turn before calling this.
   */
  replaceFromOutside(brain: BrainDef): void {
    this.history.runAs(BrainEditOrigin.Editor, () => {
      this.history.endBatch();
      replaceBrainContent(this.history, this.brainDef, this.copyToEdit(brain), this.currentTileCatalogs());
    });
  }

  /** Whether {@link undoAllChanges} has something to do now. */
  canUndoAllChanges(): boolean {
    if (this.baseline === undefined || this.history.isBatchOpen()) return false;
    this.differs ??= contentText(this.brainDef) !== this.baseline.text;
    return this.differs;
  }

  /**
   * Return the brain to how it was when it was first shown in the present opening
   * of the editor, as one step of the history. Does nothing while nothing
   * differs, or while a batch is open.
   */
  undoAllChanges(): void {
    if (this.baseline === undefined || !this.canUndoAllChanges()) return;
    this.history.executeCommand(new ReplaceBrainCommand(this.brainDef, this.baseline.json, this.currentTileCatalogs()));
  }

  /** The page shown. */
  shownPage(): ShownPage {
    return this.shownPage_;
  }

  /** Show the page numbered `pageNumber`, or the nearest there is. */
  showPage(pageNumber: number): void {
    const next = this.pageAt(pageNumber - 1);
    if (next.pageDef !== this.shownPage_.pageDef) this.standPage(pageNumber - 1);
  }

  /** Show the page of the id `pageId`. Answers false, changing nothing, where the brain holds none. */
  showPageOfId(pageId: string): boolean {
    const index = this.pageIndexOf(pageId);
    if (index < 0) return false;
    this.showPage(index + 1);
    return true;
  }

  /** How far the page shown is scrolled. */
  scroll(): ScrollPlace {
    return this.scroll_;
  }

  /** Keep how far `pageDef` is scrolled, unless another page is shown by now. */
  noteScroll(pageDef: BrainPageDef, place: ScrollPlace): void {
    if (pageDef === this.shownPage_.pageDef) this.scroll_ = place;
  }

  /**
   * Ready the state for an editor that shows it. `opening` is one object from the
   * editor's opening to its close, and each new one sets anew what
   * {@link undoAllChanges} returns to. Tiles whose library has gone or come back
   * since they were placed are resolved again. The first call ever gives a brain
   * that holds no rule one to start from, as a change of the editor's own.
   */
  showIn(opening: object): void {
    this.refreshTileCatalogs();
    resolvePlacedTiles(this.brainDef);
    if (!this.hasBeenShown) {
      this.hasBeenShown = true;
      if (brainHoldsNoRule(this.brainDef)) {
        const firstPage = this.brainDef.pages().get(0) as BrainPageDef;
        this.history.runAs(BrainEditOrigin.Editor, () => this.history.executeCommand(new AddRuleCommand(firstPage)));
      }
    }
    if (this.opening === opening) return;
    this.opening = opening;
    this.baseline = { json: this.brainDef.toJson(), text: contentText(this.brainDef) };
    this.differs = false;
    this.notify();
  }

  /** Have the working copy resolve tiles against the catalogs as they are now. Call it when those change. */
  refreshTileCatalogs(): void {
    const catalogs = this.currentTileCatalogs();
    if (catalogs !== undefined) this.brainDef.setExtraCatalogs(catalogs);
  }

  private currentTileCatalogs(): ReadonlyList<ITileCatalog> | undefined {
    const catalogs = this.readTileCatalogs();
    return catalogs && List.from(catalogs);
  }

  /** A copy of `source`, under its id, that holds a page at least. */
  private copyToEdit(source: BrainDef): BrainDef {
    const copy = source.workingCopy(this.currentTileCatalogs());
    if (copy.pages().size() === 0) copy.appendNewPage();
    return copy;
  }

  private pageIndexOf(pageId: string): number {
    return this.brainDef
      .pages()
      .toArray()
      .findIndex((pageDef) => pageDef.pageId() === pageId);
  }

  /** The page at `index`, or the nearest there is. */
  private pageAt(index: number): ShownPage {
    const pages = this.brainDef.pages();
    const pageCount = pages.size();
    const at = Math.max(0, Math.min(index, pageCount - 1));
    return {
      pageDef: pageCount === 0 ? undefined : (pages.get(at) as BrainPageDef),
      pageNumber: pageCount === 0 ? 0 : at + 1,
      pageCount,
      key: ++lastShownPageKey,
    };
  }

  private standPage(index: number): void {
    const next = this.pageAt(index);
    if (next.pageDef?.pageId() !== this.shownPage_.pageDef?.pageId()) this.scroll_ = kScrollStart;
    this.shownPage_ = next;
    this.notify();
  }

  private notify(): void {
    this.version_++;
    for (const listener of [...this.listeners]) listener();
  }
}
