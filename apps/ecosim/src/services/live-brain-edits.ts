import type { AppEnvironmentHost } from "@wendoo/bridge-app";
import { type BrainDef, logger } from "@wendoo/core/app";
import { BrainEditOrigin } from "@wendoo/core/brain/model";
import { BrainEditingState } from "@wendoo/ui/brain-editor/brain-editing-state";
import type { Archetype } from "@/brain/actor";

/** How long an edit of the person's waits for a next one before it goes live. */
const LIVE_DELAY_MS = 700;

/** The assistant's turns as the live edits follow them, by the id of the brain a turn is about. An `Assistant` is one. */
export interface BrainTurns {
  isTurnRunning(brainId: string): boolean;
  stopTurn(brainId: string): void;
  /** Stop every turn and drop what waits. */
  stopAll(): void;
  /** Call `listener` when a turn starts or ends, or more often. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

/** Hands a brain to the creatures of a kind. */
export type UpdateCreatures = (archetype: Archetype, brain: BrainDef) => void;

/** One creature's brain in the editor. Its edits are counted, and what has been done with them is told by that count. */
interface KeptBrain {
  readonly archetype: Archetype;
  readonly state: BrainEditingState;
  readonly stopWatching: () => void;
  edits: number;
  /** The count at the content last handed to the project; -1 once that write has failed. */
  saved: number;
  /** The count at the content last handed to the creatures; -1 where they have to be given it again. */
  live: number;
  /** Runs while an edit of the person's waits for a next one. */
  timer: ReturnType<typeof setTimeout> | undefined;
  isTurnRunning: boolean;
  /** Content from outside that waits for the open batch to close. */
  outside: BrainDef | undefined;
  /** How often the editor was opened on the brain. */
  openings: number;
  /** The opening the last told-of first edit was stored in. */
  toldOpening: number;
}

type EditsHost = Pick<
  AppEnvironmentHost,
  "env" | "getCachedBrain" | "saveBrainForKey" | "onProjectSaving" | "onProjectUnloading"
>;

/**
 * The brains of the open project as they are edited, and the one way their edits
 * reach the project and the creatures: 700 ms after the person's last edit, or
 * at once as the editor closes, shows another creature or the project is saved;
 * an assistant's turn as one, when it ends. The rules are in
 * `docs/specs/live-brain-editor.md`, "Live edits" and "The assistant".
 *
 * Each creature's editing state is made as its brain is first opened, and kept
 * until the project closes.
 */
export class LiveBrainEdits {
  private readonly kept = new Map<Archetype, KeptBrain>();
  private updateCreatures: UpdateCreatures | undefined;
  private turns: BrainTurns | undefined;
  /** Settles once every write handed to the project so far has. */
  private writes: Promise<unknown> = Promise.resolve();

  /**
   * @param onFirstStored - Called once for each creature and opening of the
   *   editor, when the first edit is stored.
   */
  constructor(
    private readonly host: EditsHost,
    private readonly onFirstStored: (archetype: Archetype) => void = () => {}
  ) {
    host.onProjectSaving(() => void this.flush());
    host.onProjectUnloading((reason) => {
      // Edits made since the save began are handed over here.
      if (reason !== "deleted") void this.flush();
      this.drop();
    });
  }

  /**
   * The editing state of the creature's brain, for an editor that opens on it or
   * turns to it. What waits on another creature's goes live. Undefined while the
   * project's brains are not loaded.
   */
  open(archetype: Archetype): BrainEditingState | undefined {
    const next = this.kept.get(archetype) ?? this.keep(archetype);
    for (const other of this.kept.values()) {
      if (other !== next) this.deliver(other);
    }
    if (next) next.openings++;
    return next?.state;
  }

  /** Call as the editor closes, for what waits to go live. The editing states are kept. */
  close(): void {
    for (const kept of this.kept.values()) this.deliver(kept);
  }

  /**
   * Hand every edit over now. What the assistant is still at goes to the project
   * alone, as far as it has got. Resolves once all writes have settled, with
   * whether the project holds every edit; a write that fails is logged, and made
   * again with the next edit or the next hand-over.
   */
  async flush(): Promise<boolean> {
    const kept = [...this.kept.values()];
    for (const brain of kept) {
      this.deliver(brain);
      const isMidBatch = brain.state.history.isBatchOpen() && !brain.outside;
      if (brain.saved !== brain.edits || isMidBatch) this.save(brain, brain.state.snapshot());
    }
    await this.writes;
    return kept.every((brain) => brain.saved === brain.edits);
  }

  /**
   * Set how the creatures are given an edited brain, once they run the brains the
   * project holds. Returns the function that withdraws it.
   */
  setCreatures(update: UpdateCreatures): () => void {
    this.updateCreatures = update;
    for (const brain of this.kept.values()) {
      // They were given the stored brains, which can be older.
      if (brain.edits > 0) brain.live = -1;
      if (brain.timer === undefined) this.deliver(brain);
    }
    return () => {
      if (this.updateCreatures === update) this.updateCreatures = undefined;
    };
  }

  /** Follow the assistant's turns. Returns the function that stops following them. */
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
   * the editing state holds, as one undoable step that is not written back. It
   * ends a running turn on that brain and takes the place of an edit that waits.
   * Does nothing for a creature whose brain has not been opened.
   */
  replaceFromOutside(archetype: Archetype, brain: BrainDef): void {
    const kept = this.kept.get(archetype);
    if (!kept) return;
    if (kept.isTurnRunning) this.turns?.stopTurn(kept.state.brainDef.id());
    this.settle(kept);
    if (kept.state.history.isBatchOpen()) kept.outside = brain;
    else kept.state.replaceFromOutside(brain);
  }

  private keep(archetype: Archetype): KeptBrain | undefined {
    const source = this.host.getCachedBrain(archetype) as BrainDef | undefined;
    if (!source) return undefined;
    const state = new BrainEditingState(source, { tileCatalogs: () => this.host.env.tileCatalogs() });
    const kept: KeptBrain = {
      archetype,
      state,
      stopWatching: state.watchEdits((_, origin) => this.noteEdit(kept, origin)),
      edits: 0,
      saved: 0,
      live: 0,
      timer: undefined,
      isTurnRunning: this.turns?.isTurnRunning(state.brainDef.id()) ?? false,
      outside: undefined,
      openings: 0,
      toldOpening: 0,
    };
    this.kept.set(archetype, kept);
    return kept;
  }

  private noteEdit(kept: KeptBrain, origin: BrainEditOrigin): void {
    if (kept.outside) {
      // The batch has closed. What played it is still to finish with the brain.
      queueMicrotask(() => this.putOutsideIn(kept));
      return;
    }
    kept.edits++;
    if (origin === BrainEditOrigin.Person) {
      clearTimeout(kept.timer);
      kept.timer = setTimeout(() => this.goLive(kept), LIVE_DELAY_MS);
    } else if (!kept.isTurnRunning) {
      this.goLive(kept);
    }
  }

  private putOutsideIn(kept: KeptBrain): void {
    const { outside } = kept;
    if (!outside || this.kept.get(kept.archetype) !== kept) return;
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

  /** Have what waits go live at once, but for what only the running turn has done. */
  private deliver(kept: KeptBrain): void {
    if (!kept.isTurnRunning || kept.timer !== undefined) this.goLive(kept);
  }

  /** Hand the brain as it stands to the project and to the creatures, to each that lacks an edit. An open batch does it as it closes. */
  private goLive(kept: KeptBrain): void {
    clearTimeout(kept.timer);
    kept.timer = undefined;
    const { edits, state } = kept;
    if (state.history.isBatchOpen()) return;
    const update = kept.live === edits ? undefined : this.updateCreatures;
    const isUnsaved = kept.saved !== edits;
    if (!update && !isUnsaved) return;
    const brain = state.snapshot();
    if (isUnsaved) this.save(kept, brain);
    if (update) {
      kept.live = edits;
      update(kept.archetype, brain);
    }
  }

  private save(kept: KeptBrain, brain: BrainDef): void {
    const { archetype, edits, openings, state } = kept;
    kept.saved = edits;
    const write = this.host.saveBrainForKey(archetype, brain).then(
      () => {
        if (kept.toldOpening >= openings) return;
        kept.toldOpening = openings;
        this.onFirstStored(archetype);
      },
      (error: unknown) => {
        if (kept.saved === edits) kept.saved = -1;
        logger.error(`[ecosim] saving the ${archetype} brain failed`, error);
      }
    );
    this.writes = Promise.all([this.writes, write]);
    // Saving gives the ids of tiles and types a form that outlasts their library.
    const refs = state.brainDef.persistedIdRefs();
    brain.persistedIdRefs().forEach((ref, id) => {
      refs.set(id, ref);
    });
  }

  /** Count every edit so far as handed over. */
  private settle(kept: KeptBrain): void {
    clearTimeout(kept.timer);
    kept.timer = undefined;
    kept.saved = kept.live = kept.edits;
  }

  /** Forget the project's brains, stopping the assistant. */
  private drop(): void {
    this.turns?.stopAll();
    for (const kept of this.kept.values()) {
      this.settle(kept);
      kept.stopWatching();
    }
    this.kept.clear();
  }
}
