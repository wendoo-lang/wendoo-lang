import { logger } from "@wendoo/core";
import type { ITileCatalog } from "@wendoo/core/brain";
import { type BrainDef, BrainEditOrigin } from "@wendoo/core/brain/model";
import { BrainEditingState } from "./brain-editing-state";

/** An assistant's turns as the live edits follow them, by the id of the brain a turn is about. */
export interface BrainTurns {
  isTurnRunning(brainId: string): boolean;
  stopTurn(brainId: string): void;
  /** Stop every turn and drop what waits. */
  stopAll(): void;
  /** Call `listener` when a turn starts or ends, or more often. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

/** What a host gives {@link LiveBrainEdits}. `K` is what it knows its brains by. */
export interface LiveBrainEditsOptions<K extends string> {
  /** The brain an editing state is to be made from, or undefined while there is none. It is left untouched. */
  readonly sourceOf: (key: K) => BrainDef | undefined;
  /** The catalogs of the app and of the project's libraries, as they are at the call. */
  readonly tileCatalogs: () => readonly ITileCatalog[] | undefined;
  /** Store the brain. A throw or a rejection says that it is not stored. */
  readonly save: (key: K, brain: BrainDef) => void | Promise<void>;
  /** Called once for each brain and opening of the editor, as the brain is first shown. */
  readonly onFirstShown?: (key: K) => void;
  /** Called once for each brain and opening of the editor, when the first edit is stored. */
  readonly onFirstStored?: (key: K) => void;
  /** How long an edit of the person's waits for a next one before it goes live, in milliseconds; 700 when omitted. */
  readonly delayMs?: number;
}

const kDefaultDelayMs = 700;

/** One brain in the editor. Its edits are counted, and what has been done with them is told by that count. */
interface KeptBrain<K extends string> {
  readonly key: K;
  readonly state: BrainEditingState;
  readonly stopWatching: () => void;
  edits: number;
  /** The count at the content last handed to `save`; -1 once that has failed. */
  saved: number;
  /** The count at the content last handed to the runner; -1 where it has to be given it again. */
  live: number;
  /** Runs while an edit of the person's waits for a next one. */
  timer: ReturnType<typeof setTimeout> | undefined;
  isTurnRunning: boolean;
  /** Content from outside that waits for the open batch to close. */
  outside: BrainDef | undefined;
  /** The opening of the editor the brain was last shown in; 0 before it has been. */
  shownIn: number;
  /** The opening the last told-of first edit was stored in. */
  toldOpening: number;
}

/**
 * The brains of a project as they are edited, and the one way their edits reach
 * the project and what runs the brains: a delay after the person's last edit, or
 * at once as the editor closes or shows another brain; an assistant's turn as
 * one, when it ends. The rules are in `docs/specs/live-brain-editor.md`, "Live
 * edits" and "The assistant".
 *
 * Each brain's {@link BrainEditingState} is made as the brain is first opened,
 * and kept until it is forgotten.
 */
export class LiveBrainEdits<K extends string> {
  private readonly kept = new Map<K, KeptBrain<K>>();
  /** The brain the open editor shows. */
  private shown: KeptBrain<K> | undefined;
  private isEditorOpen = false;
  /** How often the editor has been opened. Turning to another brain is not another opening. */
  private openings = 0;
  private updateRunner: ((key: K, brain: BrainDef) => void) | undefined;
  private updatesAtClose = false;
  private turns: BrainTurns | undefined;
  /** Settles once every write begun so far has. */
  private writes: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: LiveBrainEditsOptions<K>) {}

  /**
   * The editing state of a brain, for an editor that opens on it or turns to it.
   * Turning from another brain stops the assistant, whose edits stay, and what
   * waits on that brain goes live. The editor counts as open until {@link close}.
   * Undefined where there is no brain.
   */
  open(key: K): BrainEditingState | undefined {
    const next = this.kept.get(key) ?? this.keep(key);
    if (this.shown && this.shown !== next) this.turns?.stopAll();
    this.shown = next;
    for (const other of this.kept.values()) {
      if (other !== next) this.deliver(other);
    }
    if (!next) return undefined;
    if (!this.isEditorOpen) this.openings++;
    this.isEditorOpen = true;
    if (next.shownIn !== this.openings) {
      next.shownIn = this.openings;
      this.options.onFirstShown?.(key);
    }
    return next.state;
  }

  /** Call as the editor closes, for what waits to go live. The editing states are kept. */
  close(): void {
    this.shown = undefined;
    this.isEditorOpen = false;
    for (const kept of this.kept.values()) this.deliver(kept);
  }

  /**
   * Hand every edit over now. What the assistant is still at is saved alone, as
   * far as it has got. Saves are begun before this returns. Resolves once all have
   * settled, with whether every edit is stored; a save that fails is logged, and
   * made again with the next edit or the next hand-over.
   */
  async flush(): Promise<boolean> {
    const kept = [...this.kept.values()];
    for (const brain of kept) {
      if (!this.deliver(brain) && this.lacksSave(brain)) this.save(brain, brain.state.snapshot());
    }
    await this.writes;
    return kept.every((brain) => brain.saved === brain.edits);
  }

  /**
   * Whether the brain has an edit that has not been handed to `save`, or whose
   * save failed. Ask it before {@link replaceFromOutside} where the person's own
   * edits are to win over content from outside.
   */
  hasUnsaved(key: K): boolean {
    const kept = this.kept.get(key);
    return kept !== undefined && this.lacksSave(kept);
  }

  /**
   * Set how what runs the brains is given an edited one, once it runs the brains
   * the project holds. `when` is `live` for each time edits go live, and `close`
   * for once as the editor closes or turns to another brain, if there were edits
   * since the last time. Returns the function that withdraws it.
   */
  setRunner(update: (key: K, brain: BrainDef) => void, when: "live" | "close" = "live"): () => void {
    this.updateRunner = update;
    this.updatesAtClose = when === "close";
    for (const brain of this.kept.values()) {
      // It was given the stored brains, which can be older.
      if (brain.edits > 0) brain.live = -1;
      if (brain.timer === undefined) this.deliver(brain);
    }
    return () => {
      if (this.updateRunner === update) this.updateRunner = undefined;
    };
  }

  /** Follow an assistant's turns. Returns the function that stops following them. */
  followTurns(turns: BrainTurns): () => void {
    this.turns = turns;
    this.noteTurns();
    const unsubscribe = turns.subscribe(() => this.noteTurns());
    return () => {
      unsubscribe();
      if (this.turns !== turns) return;
      this.turns = undefined;
      this.noteTurns();
    };
  }

  /**
   * Take up `brain`, which the project was given from outside, in place of what
   * the editing state holds, as one undoable step that is not saved again. It
   * ends a running turn on that brain and takes the place of an edit that waits.
   * Hand it to what runs the brain yourself. Does nothing for a brain that has not
   * been opened.
   */
  replaceFromOutside(key: K, brain: BrainDef): void {
    const kept = this.kept.get(key);
    if (!kept) return;
    if (kept.isTurnRunning) this.turns?.stopTurn(kept.state.brainDef.id());
    this.settle(kept);
    if (kept.state.history.isBatchOpen()) kept.outside = brain;
    else kept.state.replaceFromOutside(brain);
  }

  /**
   * Have every kept brain hold the tiles the catalogs hold now, as
   * {@link BrainEditingState.resolveTiles} does. Call it when they change, before
   * an open editor is rendered with them. Nothing is saved, and no waiting edit
   * goes live by it.
   */
  resolveTiles(): void {
    for (const { state } of this.kept.values()) state.resolveTiles();
  }

  /**
   * Forget the brain, as when it was removed or the environment its state was made
   * in was replaced. A turn on it is stopped, and what waits is dropped without
   * being saved. An editor that shows its state has to close or {@link open} anew.
   */
  forget(key: K): void {
    const kept = this.kept.get(key);
    if (!kept) return;
    this.drop(kept);
    if (kept.isTurnRunning) this.turns?.stopTurn(kept.state.brainDef.id());
  }

  /** Forget every brain, as {@link forget} does, and stop the assistant. Call {@link flush} first to keep the edits. */
  forgetAll(): void {
    for (const kept of this.kept.values()) this.drop(kept);
    this.turns?.stopAll();
  }

  private keep(key: K): KeptBrain<K> | undefined {
    const source = this.options.sourceOf(key);
    if (!source) return undefined;
    const state = new BrainEditingState(source, { tileCatalogs: this.options.tileCatalogs });
    const kept: KeptBrain<K> = {
      key,
      state,
      stopWatching: state.watchEdits((_, origin) => this.noteEdit(kept, origin)),
      edits: 0,
      saved: 0,
      live: 0,
      timer: undefined,
      isTurnRunning: this.turns?.isTurnRunning(state.brainDef.id()) ?? false,
      outside: undefined,
      shownIn: 0,
      toldOpening: 0,
    };
    this.kept.set(key, kept);
    return kept;
  }

  private noteEdit(kept: KeptBrain<K>, origin: BrainEditOrigin): void {
    if (kept.outside) {
      // The batch has closed. What played it is still to finish with the brain.
      queueMicrotask(() => this.putOutsideIn(kept));
      return;
    }
    kept.edits++;
    if (origin === BrainEditOrigin.Person) {
      clearTimeout(kept.timer);
      kept.timer = setTimeout(() => this.goLive(kept), this.options.delayMs ?? kDefaultDelayMs);
    } else if (!kept.isTurnRunning) {
      this.goLive(kept);
    }
  }

  private putOutsideIn(kept: KeptBrain<K>): void {
    const { outside } = kept;
    if (!outside || this.kept.get(kept.key) !== kept) return;
    kept.outside = undefined;
    kept.state.replaceFromOutside(outside);
  }

  private noteTurns(): void {
    for (const kept of this.kept.values()) {
      const isRunning = this.turns?.isTurnRunning(kept.state.brainDef.id()) ?? false;
      if (isRunning === kept.isTurnRunning) continue;
      kept.isTurnRunning = isRunning;
      // An edit the person made during the turn keeps its own delay.
      if (isRunning || kept.timer === undefined) this.goLive(kept);
    }
  }

  private lacksSave(kept: KeptBrain<K>): boolean {
    return kept.saved !== kept.edits || (kept.state.history.isBatchOpen() && !kept.outside);
  }

  /** Have what waits go live at once, but for what only the running turn has done. Answers as {@link goLive} does. */
  private deliver(kept: KeptBrain<K>): boolean {
    return (!kept.isTurnRunning || kept.timer !== undefined) && this.goLive(kept);
  }

  /**
   * Hand the brain as it stands to `save` and to the runner, to each that lacks
   * an edit and is due one. Answers false, handing nothing over, while a batch is
   * open, which does it as it closes.
   */
  private goLive(kept: KeptBrain<K>): boolean {
    clearTimeout(kept.timer);
    kept.timer = undefined;
    const { edits, state } = kept;
    if (state.history.isBatchOpen()) return false;
    const isRunnerDue = kept.live !== edits && !(this.updatesAtClose && this.shown === kept);
    const update = isRunnerDue ? this.updateRunner : undefined;
    const isUnsaved = kept.saved !== edits;
    if (!update && !isUnsaved) return true;
    const brain = state.snapshot();
    if (isUnsaved) this.save(kept, brain);
    if (update) {
      kept.live = edits;
      update(kept.key, brain);
    }
    return true;
  }

  private save(kept: KeptBrain<K>, brain: BrainDef): void {
    const { key, edits, shownIn, state } = kept;
    kept.saved = edits;
    const noteStored = () => {
      if (kept.toldOpening >= shownIn) return;
      kept.toldOpening = shownIn;
      this.options.onFirstStored?.(key);
    };
    const noteFailed = (error: unknown) => {
      if (kept.saved === edits) kept.saved = -1;
      logger.error(`[brain-editor] saving the brain ${key} failed`, error);
    };
    let write: ReturnType<typeof this.options.save>;
    try {
      write = this.options.save(key, brain);
    } catch (error) {
      noteFailed(error);
      return;
    }
    if (write) this.writes = Promise.all([this.writes, write.then(noteStored, noteFailed)]);
    else noteStored();
    // Saving gives the ids of tiles and types a form that outlasts their library.
    const refs = state.brainDef.persistedIdRefs();
    brain.persistedIdRefs().forEach((ref, id) => {
      refs.set(id, ref);
    });
  }

  /** Count every edit so far as handed over. */
  private settle(kept: KeptBrain<K>): void {
    clearTimeout(kept.timer);
    kept.timer = undefined;
    kept.saved = kept.live = kept.edits;
  }

  private drop(kept: KeptBrain<K>): void {
    this.settle(kept);
    kept.stopWatching();
    this.kept.delete(kept.key);
  }
}
