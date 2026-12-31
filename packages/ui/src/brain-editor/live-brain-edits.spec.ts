/**
 * When the edits of a brain reach the project and what runs the brain: the
 * delay, the assistant's turns, content from outside, failed saves, a runner
 * updated as the editor closes, and brains that are forgotten. The brains are the
 * lamp's and the alarm's, two of a list a person made. An edit here gives the
 * brain a name, and each hand-over is written as the key and the name it got. The
 * timers are the test's.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { logger } from "@wendoo/core";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef, BrainEditOrigin, RenameBrainCommand } from "@wendoo/core/brain/model";
import { BrainTileParameterDef, TileCatalog } from "@wendoo/core/brain/tiles";
import { CoreTypeIds } from "@wendoo/core/runtime";
import type { BrainEditingState } from "./brain-editing-state";
import { type BrainTurns, LiveBrainEdits } from "./live-brain-edits";

/** The assistant's turns, started and ended by the test. */
class WrittenTurns implements BrainTurns {
  readonly asked: string[] = [];
  private readonly running = new Set<string>();
  private readonly listeners = new Set<() => void>();

  isTurnRunning = (brainId: string) => this.running.has(brainId);
  stopTurn = () => void this.asked.push("stop");
  stopAll = () => void this.asked.push("stop all");
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  start(state: BrainEditingState): void {
    this.running.add(state.brainDef.id());
    this.tell();
  }

  end(state: BrainEditingState): void {
    this.running.delete(state.brainDef.id());
    this.tell();
  }

  private tell(): void {
    for (const listener of this.listeners) listener();
  }
}

/** How the stand saves: at once, or answering a promise as a store that writes later does. */
type Saving = "at once" | "later";

function newStand(options: { saving?: Saving; delayMs?: number } = {}) {
  const services = __test__createBrainServices();
  const brainOf = (name: string) => BrainDef.emptyBrainDef(services, name);
  const sources: Partial<Record<string, BrainDef>> = { lamp: brainOf("Lamp"), alarm: brainOf("Alarm") };
  const saved: string[] = [];
  const live: string[] = [];
  const firstShown: string[] = [];
  const firstStored: string[] = [];
  const store = { isFull: false, attempts: 0 };
  const library = new TileCatalog();
  const write = (key: string, brain: BrainDef) => {
    store.attempts++;
    if (store.isFull) throw new Error("quota");
    saved.push(`${key} ${brain.name()}`);
  };
  const edits = new LiveBrainEdits<string>({
    sourceOf: (key) => sources[key],
    tileCatalogs: () => [library],
    save: options.saving === "at once" ? write : async (key, brain) => write(key, brain),
    onFirstShown: (key) => firstShown.push(key),
    onFirstStored: (key) => firstStored.push(key),
    delayMs: options.delayMs,
  });
  const setRunner = (when?: "live" | "close") =>
    edits.setRunner((key, brain) => live.push(`${key} ${brain.name()}`), when);
  return { brainOf, sources, saved, live, firstShown, firstStored, store, library, edits, setRunner };
}

/** A stand whose brains run, with an assistant beside them. */
function newStandWithTurns() {
  const stand = newStand();
  const turns = new WrittenTurns();
  const withdrawRunner = stand.setRunner();
  stand.edits.followTurns(turns);
  return { ...stand, turns, withdrawRunner };
}

function rename(state: BrainEditingState, name: string): void {
  state.history.executeCommand(new RenameBrainCommand(state.brainDef, name));
}

/** Run `work` as a tool call of the assistant's does. */
function asTool(state: BrainEditingState, work: () => void): void {
  state.history.runAs(BrainEditOrigin.Tool, work);
}

let stand: ReturnType<typeof newStandWithTurns>;
let lamp: BrainEditingState;

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  stand = newStandWithTurns();
  lamp = stand.edits.open("lamp")!;
});

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

/** Assert what has been saved so far, and what the runner has been given. */
function assertHanded(saved: readonly string[], live: readonly string[] = saved): void {
  assert.deepEqual({ saved: stand.saved, live: stand.live }, { saved, live });
}

describe("an edit of the person's", () => {
  it("goes live 700 ms after the last one, with those before it", () => {
    rename(lamp, "One");
    mock.timers.tick(699);
    rename(lamp, "Two");
    mock.timers.tick(699);
    assertHanded([]);

    mock.timers.tick(1);

    assertHanded(["lamp Two"]);
    mock.timers.tick(5000);
    assertHanded(["lamp Two"]);
  });

  it("counts an undo as one", () => {
    rename(lamp, "One");
    mock.timers.tick(700);
    lamp.history.undo();
    mock.timers.tick(700);

    assertHanded(["lamp One", "lamp Lamp"]);
  });

  const atOnce: { title: string; happens: () => void }[] = [
    { title: "the editor closes", happens: () => stand.edits.close() },
    { title: "another brain is shown", happens: () => void stand.edits.open("alarm") },
    { title: "every edit is handed over", happens: () => void stand.edits.flush() },
  ];
  for (const { title, happens } of atOnce) {
    it(`goes live at once, and once, as ${title}`, () => {
      rename(lamp, "One");
      happens();
      assertHanded(["lamp One"]);

      mock.timers.tick(5000);
      assertHanded(["lamp One"]);
    });
  }

  it("is saved without waiting for what runs the brain, which gets it once it is there", () => {
    stand.withdrawRunner();
    rename(lamp, "One");
    mock.timers.tick(700);
    assertHanded(["lamp One"], []);

    stand.setRunner();

    assertHanded(["lamp One"]);
  });
});

describe("an editing state", () => {
  it("is there after a close, a save and another brain, with its history", async () => {
    rename(lamp, "One");
    stand.edits.close();
    await stand.edits.flush();
    stand.sources.lamp = stand.brainOf("As it was saved");
    stand.edits.open("alarm");

    const again = stand.edits.open("lamp")!;

    assert.ok(again === lamp);
    assert.equal(again.brainDef.name(), "One");
    assert.equal(again.history.undoDepth(), 1);
  });

  it("is not made for a brain that is not loaded", () => {
    assert.equal(stand.edits.open("fan"), undefined);
  });

  it("is made anew once every brain is forgotten", () => {
    rename(lamp, "One");
    stand.edits.forgetAll();

    const next = stand.edits.open("lamp")!;

    assert.ok(next !== lamp);
    assert.equal(next.history.undoDepth(), 0);
  });
});

describe("a turn of the assistant's", () => {
  it("sends a waiting edit live as it starts, and its own edits together as it ends", () => {
    rename(lamp, "Mine");
    stand.turns.start(lamp);
    assertHanded(["lamp Mine"]);

    asTool(lamp, () => rename(lamp, "Its first"));
    mock.timers.tick(5000);
    asTool(lamp, () => rename(lamp, "Its second"));
    mock.timers.tick(5000);
    assertHanded(["lamp Mine"]);

    stand.turns.end(lamp);
    assertHanded(["lamp Mine", "lamp Its second"]);
  });

  it("is stopped as the editor turns to another brain, and what it did goes live at its end", () => {
    stand.turns.start(lamp);
    asTool(lamp, () => rename(lamp, "Its own"));
    stand.edits.open("lamp");
    assert.deepEqual(stand.turns.asked, [], "the brain it already shows is no change");

    stand.edits.open("alarm");
    assert.deepEqual(stand.turns.asked, ["stop all"]);
    assertHanded([]);
    stand.turns.end(lamp);
    assertHanded(["lamp Its own"]);
  });

  it("leaves the edits of another brain alone", () => {
    const alarm = stand.edits.open("alarm")!;
    stand.turns.start(lamp);
    rename(alarm, "Mine");
    mock.timers.tick(700);

    assertHanded(["alarm Mine"]);
  });

  it("does not hold an edit of the person's back, though it has not ended", () => {
    stand.turns.start(lamp);
    asTool(lamp, () => rename(lamp, "Its own"));
    rename(lamp, "Mine");
    mock.timers.tick(700);
    assertHanded(["lamp Mine"]);

    stand.turns.end(lamp);
    assertHanded(["lamp Mine"]);
  });

  it("that ends for an edit of the person's leaves that edit its delay", () => {
    stand.turns.start(lamp);
    asTool(lamp, () => rename(lamp, "Its own"));
    rename(lamp, "Mine");
    stand.turns.end(lamp);
    assertHanded([]);

    mock.timers.tick(700);
    assertHanded(["lamp Mine"]);
  });

  it("goes live once its last batch has closed, though the editor and the turn ended before", () => {
    stand.turns.start(lamp);
    asTool(lamp, () => lamp.history.beginBatch("Edit"));
    asTool(lamp, () => rename(lamp, "Half"));
    stand.edits.close();
    stand.turns.end(lamp);
    assertHanded([]);

    asTool(lamp, () => rename(lamp, "Whole"));
    asTool(lamp, () => lamp.history.endBatch());

    assertHanded(["lamp Whole"]);
  });

  it("is saved as far as it has got by a hand-over, and reaches what runs the brain at its end", () => {
    stand.turns.start(lamp);
    asTool(lamp, () => rename(lamp, "Its first"));
    void stand.edits.flush();
    assertHanded(["lamp Its first"], []);

    stand.turns.end(lamp);
    assertHanded(["lamp Its first"]);
  });

  it("is saved in the middle of a batch too", () => {
    stand.turns.start(lamp);
    asTool(lamp, () => lamp.history.beginBatch("Edit"));
    asTool(lamp, () => rename(lamp, "Half"));
    void stand.edits.flush();
    assertHanded(["lamp Half"], []);

    asTool(lamp, () => rename(lamp, "Whole"));
    asTool(lamp, () => lamp.history.endBatch());
    stand.turns.end(lamp);
    assertHanded(["lamp Half", "lamp Whole"], ["lamp Whole"]);
  });
});

describe("tiles declared anew", () => {
  /** Register the library's tile as a new object, as a compile of a changed declaration does. */
  function declareTile() {
    const tile = new BrainTileParameterDef("library.speed", CoreTypeIds.Number);
    stand.library.clear();
    stand.library.registerTileDef(tile);
    return tile;
  }

  const whenOf = ({ brainDef }: BrainEditingState) => brainDef.pages().get(0).children().get(0).when();
  const tileOf = (state: BrainEditingState) => whenOf(state).tiles().get(0);

  it("reach the brain shown and one shown before, and leave a waiting edit its delay", () => {
    const alarm = stand.edits.open("alarm")!;
    const before = declareTile();
    for (const state of [alarm, lamp]) whenOf(state).appendTile(before);
    rename(alarm, "Mine");
    mock.timers.tick(699);

    const now = declareTile();
    stand.edits.resolveTiles();

    for (const state of [alarm, lamp]) assert.equal(tileOf(state), now);
    assertHanded([]);
    mock.timers.tick(1);
    assertHanded(["alarm Mine"]);
  });

  it("are nothing to save, and leave a turn running", () => {
    whenOf(lamp).appendTile(declareTile());
    stand.turns.start(lamp);

    declareTile();
    stand.edits.resolveTiles();
    mock.timers.tick(5000);
    void stand.edits.flush();
    stand.turns.end(lamp);

    assert.deepEqual(stand.turns.asked, []);
    assertHanded([]);
  });
});

describe("content from outside", () => {
  it("takes the place of a waiting edit as one step that is not written back, and whose undo is", () => {
    rename(lamp, "Mine");
    stand.edits.replaceFromOutside("lamp", stand.brainOf("Theirs"));
    mock.timers.tick(5000);
    stand.edits.close();
    assert.equal(lamp.brainDef.name(), "Theirs");
    assertHanded([]);

    lamp.history.undo();
    mock.timers.tick(700);

    assertHanded(["lamp Mine"]);
  });

  it("stops a running turn, and waits for the batch it still plays", async () => {
    stand.turns.start(lamp);
    asTool(lamp, () => lamp.history.beginBatch("Edit"));
    asTool(lamp, () => rename(lamp, "Half"));

    stand.edits.replaceFromOutside("lamp", stand.brainOf("Theirs"));
    assert.deepEqual(stand.turns.asked, ["stop"]);
    assert.equal(lamp.brainDef.name(), "Half");
    void stand.edits.flush();
    asTool(lamp, () => rename(lamp, "Whole"));
    asTool(lamp, () => lamp.history.endBatch());
    stand.turns.end(lamp);
    await Promise.resolve();

    assert.equal(lamp.brainDef.name(), "Theirs");
    assertHanded([]);
    lamp.history.undo();
    assert.equal(lamp.brainDef.name(), "Whole");
  });

  it("asks nothing of a brain that has not been opened", () => {
    stand.edits.replaceFromOutside("alarm", stand.brainOf("Theirs"));

    stand.sources.alarm = stand.brainOf("Theirs");
    assert.equal(stand.edits.open("alarm")!.history.undoDepth(), 0);
  });
});

describe("a write that fails", () => {
  it("is logged, told of, and made again as the editor closes, with what runs the brain left alone", async () => {
    const logged = mock.method(logger, "error", () => {});
    stand.store.isFull = true;
    rename(lamp, "One");
    mock.timers.tick(700);
    assert.equal(await stand.edits.flush(), false);
    assert.equal(logged.mock.callCount() > 0, true);
    assertHanded([], ["lamp One"]);

    stand.store.isFull = false;
    stand.edits.close();

    assert.equal(await stand.edits.flush(), true);
    assertHanded(["lamp One"]);
  });
});

describe("the first edit stored", () => {
  it("is told of once for each brain and opening of the editor", async () => {
    for (const name of ["One", "Two"]) {
      rename(lamp, name);
      await stand.edits.flush();
    }
    assert.deepEqual(stand.firstStored, ["lamp"]);

    stand.edits.close();
    stand.edits.open("lamp");
    await stand.edits.flush();
    assert.deepEqual(stand.firstStored, ["lamp"], "an opening without an edit tells nothing");
    rename(lamp, "Three");
    await stand.edits.flush();
    assert.deepEqual(stand.firstStored, ["lamp", "lamp"]);
  });

  it("is told of once in an opening that turns to another brain and back", async () => {
    rename(lamp, "One");
    rename(stand.edits.open("alarm")!, "Two");
    stand.edits.open("lamp");
    rename(lamp, "Three");
    stand.edits.close();
    await stand.edits.flush();

    assert.deepEqual(stand.firstStored, ["lamp", "alarm"]);
  });
});

describe("a brain first shown", () => {
  it("is told of once for each brain and opening of the editor", () => {
    stand.edits.open("alarm");
    stand.edits.open("lamp");
    assert.deepEqual(stand.firstShown, ["lamp", "alarm"], "turning back to a brain is not another opening");

    stand.edits.close();
    stand.edits.open("lamp");
    assert.deepEqual(stand.firstShown, ["lamp", "alarm", "lamp"]);
  });

  it("is not told of where there is no brain", () => {
    stand.edits.open("fan");
    assert.deepEqual(stand.firstShown, ["lamp"]);
  });
});

describe("a save that is done at once", () => {
  it("is stored, and told of, before the hand-over returns", () => {
    const { edits, saved, firstStored } = newStand({ saving: "at once" });
    rename(edits.open("lamp")!, "One");
    assert.equal(edits.hasUnsaved("lamp"), true);

    edits.close();

    assert.deepEqual({ saved, firstStored }, { saved: ["lamp One"], firstStored: ["lamp"] });
    assert.equal(edits.hasUnsaved("lamp"), false);
  });

  it("is made again after a throw, by the next hand-over and by the next edit", async () => {
    const logged = mock.method(logger, "error", () => {});
    const { edits, saved, firstStored, store } = newStand({ saving: "at once" });
    const state = edits.open("lamp")!;
    store.isFull = true;
    rename(state, "One");
    mock.timers.tick(700);
    assert.equal(edits.hasUnsaved("lamp"), true);
    assert.equal(await edits.flush(), false);
    assert.equal(store.attempts, 2, "one attempt for each hand-over");
    assert.equal(logged.mock.callCount(), 2);
    assert.deepEqual({ saved, firstStored }, { saved: [], firstStored: [] });

    store.isFull = false;
    assert.equal(await edits.flush(), true);
    assert.deepEqual({ saved, firstStored }, { saved: ["lamp One"], firstStored: ["lamp"] });

    store.isFull = true;
    rename(state, "Two");
    mock.timers.tick(700);
    store.isFull = false;
    rename(state, "Three");
    mock.timers.tick(700);
    assert.deepEqual(saved, ["lamp One", "lamp Three"]);
    assert.equal(edits.hasUnsaved("lamp"), false);
  });
});

describe("a runner updated as the editor closes", () => {
  beforeEach(() => {
    stand.withdrawRunner();
    stand.setRunner("close");
  });

  it("gets one update at the close, while the project gets the edits as they are made", () => {
    rename(lamp, "One");
    mock.timers.tick(700);
    rename(lamp, "Two");
    mock.timers.tick(700);
    assertHanded(["lamp One", "lamp Two"], []);

    rename(lamp, "Three");
    stand.edits.close();
    assertHanded(["lamp One", "lamp Two", "lamp Three"], ["lamp Three"]);
  });

  it("gets none at a close without an edit since the last one", () => {
    stand.edits.close();
    assertHanded([]);

    stand.edits.open("lamp");
    rename(lamp, "One");
    stand.edits.close();
    stand.edits.open("lamp");
    stand.edits.close();
    assertHanded(["lamp One"]);
  });

  it("gets none while the editor stays open, though every edit is handed over", () => {
    rename(lamp, "One");
    void stand.edits.flush();
    assertHanded(["lamp One"], []);
  });

  it("gets the brain the editor turns away from", () => {
    rename(lamp, "One");
    mock.timers.tick(700);
    rename(stand.edits.open("alarm")!, "Two");
    mock.timers.tick(700);
    assertHanded(["lamp One", "alarm Two"], ["lamp One"]);

    stand.edits.close();
    assertHanded(["lamp One", "alarm Two"]);
  });

  it("gets a turn that ends in the open editor at the close", () => {
    stand.turns.start(lamp);
    asTool(lamp, () => rename(lamp, "Its own"));
    stand.turns.end(lamp);
    assertHanded(["lamp Its own"], []);

    stand.edits.close();
    assertHanded(["lamp Its own"]);
  });

  it("gets a turn that ends after the close at its end", () => {
    stand.turns.start(lamp);
    asTool(lamp, () => rename(lamp, "Its own"));
    stand.edits.close();
    assertHanded([]);

    stand.turns.end(lamp);
    assertHanded(["lamp Its own"]);
  });
});

describe("a brain that is forgotten", () => {
  it("leaves nothing of its waiting edit, and is made anew from its source", async () => {
    rename(lamp, "One");
    stand.edits.forget("lamp");
    assert.equal(stand.edits.hasUnsaved("lamp"), false);
    rename(lamp, "Late");
    mock.timers.tick(5000);
    stand.edits.close();
    assert.equal(await stand.edits.flush(), true);
    assertHanded([]);

    stand.sources.lamp = stand.brainOf("Another");
    const next = stand.edits.open("lamp")!;
    assert.ok(next !== lamp);
    assert.equal(next.brainDef.name(), "Another");
    assert.equal(next.history.undoDepth(), 0);
  });

  it("leaves the edits of another brain waiting", () => {
    const alarm = stand.edits.open("alarm")!;
    rename(lamp, "One");
    rename(alarm, "Two");
    stand.edits.forget("lamp");
    mock.timers.tick(700);

    assertHanded(["alarm Two"]);
  });

  it("has its turn stopped, whose end hands nothing over", () => {
    stand.turns.start(lamp);
    asTool(lamp, () => rename(lamp, "Its own"));
    stand.edits.forget("lamp");
    assert.deepEqual(stand.turns.asked, ["stop"]);
    stand.turns.end(lamp);

    assertHanded([]);
  });

  it("with all the others stops every turn and leaves nothing to be written later", () => {
    rename(stand.edits.open("alarm")!, "Two");
    stand.turns.asked.length = 0;
    stand.turns.start(lamp);
    asTool(lamp, () => rename(lamp, "Its own"));
    stand.edits.forgetAll();
    assert.deepEqual(stand.turns.asked, ["stop all"]);
    stand.turns.end(lamp);
    mock.timers.tick(5000);
    void stand.edits.flush();

    assertHanded([]);
  });
});

describe("whether a brain has edits that are not saved", () => {
  it("is told of an edit that waits, and no longer once it is handed over", () => {
    assert.equal(stand.edits.hasUnsaved("lamp"), false);
    rename(lamp, "One");
    assert.equal(stand.edits.hasUnsaved("lamp"), true);
    assert.equal(stand.edits.hasUnsaved("alarm"), false);

    mock.timers.tick(700);
    assert.equal(stand.edits.hasUnsaved("lamp"), false);
  });

  it("is told of a turn from its first edit to its end", () => {
    stand.turns.start(lamp);
    asTool(lamp, () => lamp.history.beginBatch("Edit"));
    assert.equal(stand.edits.hasUnsaved("lamp"), true);
    asTool(lamp, () => rename(lamp, "Its own"));
    asTool(lamp, () => lamp.history.endBatch());
    assert.equal(stand.edits.hasUnsaved("lamp"), true);

    stand.turns.end(lamp);
    assert.equal(stand.edits.hasUnsaved("lamp"), false);
  });
});

describe("a host with no assistant and nothing that runs its brains", () => {
  it("gets the edits of the person's and of a tool's, content from outside, and a brain forgotten", async () => {
    const { edits, saved, brainOf } = newStand();
    const state = edits.open("lamp")!;
    rename(state, "One");
    mock.timers.tick(700);
    asTool(state, () => rename(state, "By a tool"));
    assert.deepEqual(saved, ["lamp One", "lamp By a tool"]);

    edits.replaceFromOutside("lamp", brainOf("Theirs"));
    edits.close();
    assert.equal(state.brainDef.name(), "Theirs");
    edits.forget("lamp");
    edits.forgetAll();
    assert.equal(await edits.flush(), true);
    assert.deepEqual(saved, ["lamp One", "lamp By a tool"]);
  });
});

describe("the delay", () => {
  it("is the one the host states", () => {
    const { edits, saved } = newStand({ delayMs: 2000 });
    rename(edits.open("lamp")!, "One");
    mock.timers.tick(1999);
    assert.deepEqual(saved, []);

    mock.timers.tick(1);
    assert.deepEqual(saved, ["lamp One"]);
  });
});
