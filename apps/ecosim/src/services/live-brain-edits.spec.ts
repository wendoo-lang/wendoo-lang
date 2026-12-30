/**
 * When the edits of a brain reach the project and the creatures: the delay, the
 * assistant's turns, content from outside, failed writes and the end of a
 * project. An edit here gives the brain a name, and each hand-over is written as
 * the creature and the name it got. The timers are the test's.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { ProjectChangeReason } from "@wendoo/app-host";
import { BrainDef, coreModule, createWendooEnvironment, logger } from "@wendoo/core/app";
import { BrainEditOrigin, RenameBrainCommand } from "@wendoo/core/brain/model";
import type { BrainEditingState } from "@wendoo/ui/brain-editor/brain-editing-state";
import type { Archetype } from "../brain/actor";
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

function newStand() {
  const env = createWendooEnvironment({ modules: [coreModule()] });
  const brainOf = (name: string) => BrainDef.emptyBrainDef(env.brainServices, name);
  const cached: Partial<Record<string, BrainDef>> = { herbivore: brainOf("Herbivore"), plant: brainOf("Plant") };
  const saved: string[] = [];
  const live: string[] = [];
  const firstStored: Archetype[] = [];
  const store = { isFull: false };
  let save = () => {};
  let unload = (_: ProjectChangeReason) => {};
  const edits = new LiveBrainEdits(
    {
      env,
      getCachedBrain: (key) => cached[key],
      saveBrainForKey: async (key, brain) => {
        if (store.isFull) throw new Error("quota");
        saved.push(`${key} ${(brain as BrainDef).name()}`);
      },
      onProjectSaving: (listener) => {
        save = listener;
        return () => {};
      },
      onProjectUnloading: (listener) => {
        unload = listener;
        return () => {};
      },
    },
    (archetype) => firstStored.push(archetype)
  );
  const connectCreatures = () => edits.setCreatures((archetype, brain) => live.push(`${archetype} ${brain.name()}`));
  const disconnectCreatures = connectCreatures();
  const turns = new WrittenTurns();
  edits.followTurns(turns);
  return {
    brainOf,
    cached,
    saved,
    live,
    firstStored,
    store,
    edits,
    turns,
    connectCreatures,
    disconnectCreatures,
    saveProject: () => save(),
    unloadProject: (reason: ProjectChangeReason) => unload(reason),
  };
}

function rename(state: BrainEditingState, name: string): void {
  state.history.executeCommand(new RenameBrainCommand(state.brainDef, name));
}

/** Run `work` as a tool call of the assistant's does. */
function asTool(state: BrainEditingState, work: () => void): void {
  state.history.runAs(BrainEditOrigin.Tool, work);
}

let stand: ReturnType<typeof newStand>;
let herbivore: BrainEditingState;

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  stand = newStand();
  herbivore = stand.edits.open("herbivore")!;
});

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

/** Assert what the project and the creatures have been given so far. */
function assertHanded(saved: readonly string[], live: readonly string[] = saved): void {
  assert.deepEqual({ saved: stand.saved, live: stand.live }, { saved, live });
}

describe("an edit of the person's", () => {
  it("goes live 700 ms after the last one, with those before it", () => {
    rename(herbivore, "One");
    mock.timers.tick(699);
    rename(herbivore, "Two");
    mock.timers.tick(699);
    assertHanded([]);

    mock.timers.tick(1);

    assertHanded(["herbivore Two"]);
    mock.timers.tick(5000);
    assertHanded(["herbivore Two"]);
  });

  it("counts an undo as one", () => {
    rename(herbivore, "One");
    mock.timers.tick(700);
    herbivore.history.undo();
    mock.timers.tick(700);

    assertHanded(["herbivore One", "herbivore Herbivore"]);
  });

  const atOnce: { title: string; happens: () => void }[] = [
    { title: "the editor closes", happens: () => stand.edits.close() },
    { title: "another creature's brain is shown", happens: () => void stand.edits.open("plant") },
    { title: "the project is saved", happens: () => stand.saveProject() },
    { title: "the project is left", happens: () => stand.unloadProject("requested") },
    { title: "the page is hidden or the project exported", happens: () => void stand.edits.flush() },
  ];
  for (const { title, happens } of atOnce) {
    it(`goes live at once, and once, as ${title}`, () => {
      rename(herbivore, "One");
      happens();
      assertHanded(["herbivore One"]);

      mock.timers.tick(5000);
      assertHanded(["herbivore One"]);
    });
  }

  it("does not wait for the creatures of a world that is still loading, which get it once they are there", () => {
    stand.disconnectCreatures();
    rename(herbivore, "One");
    mock.timers.tick(700);
    assertHanded(["herbivore One"], []);

    stand.connectCreatures();

    assertHanded(["herbivore One"]);
  });
});

describe("an editing state", () => {
  it("is there after a close, a save and another creature, with its history", async () => {
    rename(herbivore, "One");
    stand.edits.close();
    stand.saveProject();
    await stand.edits.flush();
    stand.cached.herbivore = stand.brainOf("As it was saved");
    stand.edits.open("plant");

    const again = stand.edits.open("herbivore")!;

    assert.ok(again === herbivore);
    assert.equal(again.brainDef.name(), "One");
    assert.equal(again.history.undoDepth(), 1);
  });

  it("is not made for a brain that is not loaded", () => {
    assert.equal(stand.edits.open("carnivore"), undefined);
  });

  it("is made anew for the next project", () => {
    rename(herbivore, "One");
    stand.unloadProject("requested");

    const next = stand.edits.open("herbivore")!;

    assert.ok(next !== herbivore);
    assert.equal(next.history.undoDepth(), 0);
  });
});

describe("a turn of the assistant's", () => {
  it("sends a waiting edit live as it starts, and its own edits together as it ends", () => {
    rename(herbivore, "Mine");
    stand.turns.start(herbivore);
    assertHanded(["herbivore Mine"]);

    asTool(herbivore, () => rename(herbivore, "Its first"));
    mock.timers.tick(5000);
    asTool(herbivore, () => rename(herbivore, "Its second"));
    mock.timers.tick(5000);
    assertHanded(["herbivore Mine"]);

    stand.turns.end(herbivore);
    assertHanded(["herbivore Mine", "herbivore Its second"]);
  });

  it("leaves the edits of another creature alone", () => {
    const plant = stand.edits.open("plant")!;
    stand.turns.start(herbivore);
    rename(plant, "Mine");
    mock.timers.tick(700);

    assertHanded(["plant Mine"]);
  });

  it("does not hold an edit of the person's back, though it has not ended", () => {
    stand.turns.start(herbivore);
    asTool(herbivore, () => rename(herbivore, "Its own"));
    rename(herbivore, "Mine");
    mock.timers.tick(700);
    assertHanded(["herbivore Mine"]);

    stand.turns.end(herbivore);
    assertHanded(["herbivore Mine"]);
  });

  it("that ends for an edit of the person's leaves that edit its delay", () => {
    stand.turns.start(herbivore);
    asTool(herbivore, () => rename(herbivore, "Its own"));
    rename(herbivore, "Mine");
    stand.turns.end(herbivore);
    assertHanded([]);

    mock.timers.tick(700);
    assertHanded(["herbivore Mine"]);
  });

  it("goes live once its last batch has closed, though the editor and the turn ended before", () => {
    stand.turns.start(herbivore);
    asTool(herbivore, () => herbivore.history.beginBatch("Edit"));
    asTool(herbivore, () => rename(herbivore, "Half"));
    stand.edits.close();
    stand.turns.end(herbivore);
    assertHanded([]);

    asTool(herbivore, () => rename(herbivore, "Whole"));
    asTool(herbivore, () => herbivore.history.endBatch());

    assertHanded(["herbivore Whole"]);
  });

  it("is saved as far as it has got while the page is hidden, and reaches the creatures at its end", () => {
    stand.turns.start(herbivore);
    asTool(herbivore, () => rename(herbivore, "Its first"));
    void stand.edits.flush();
    assertHanded(["herbivore Its first"], []);

    stand.turns.end(herbivore);
    assertHanded(["herbivore Its first"]);
  });

  it("is saved in the middle of a batch too", () => {
    stand.turns.start(herbivore);
    asTool(herbivore, () => herbivore.history.beginBatch("Edit"));
    asTool(herbivore, () => rename(herbivore, "Half"));
    void stand.edits.flush();
    assertHanded(["herbivore Half"], []);

    asTool(herbivore, () => rename(herbivore, "Whole"));
    asTool(herbivore, () => herbivore.history.endBatch());
    stand.turns.end(herbivore);
    assertHanded(["herbivore Half", "herbivore Whole"], ["herbivore Whole"]);
  });
});

describe("content from outside", () => {
  it("takes the place of a waiting edit as one step that is not written back, and whose undo is", () => {
    rename(herbivore, "Mine");
    stand.edits.replaceFromOutside("herbivore", stand.brainOf("Theirs"));
    mock.timers.tick(5000);
    stand.edits.close();
    assert.equal(herbivore.brainDef.name(), "Theirs");
    assertHanded([]);

    herbivore.history.undo();
    mock.timers.tick(700);

    assertHanded(["herbivore Mine"]);
  });

  it("stops a running turn, and waits for the batch it still plays", async () => {
    stand.turns.start(herbivore);
    asTool(herbivore, () => herbivore.history.beginBatch("Edit"));
    asTool(herbivore, () => rename(herbivore, "Half"));

    stand.edits.replaceFromOutside("herbivore", stand.brainOf("Theirs"));
    assert.deepEqual(stand.turns.asked, ["stop"]);
    assert.equal(herbivore.brainDef.name(), "Half");
    void stand.edits.flush();
    asTool(herbivore, () => rename(herbivore, "Whole"));
    asTool(herbivore, () => herbivore.history.endBatch());
    stand.turns.end(herbivore);
    await Promise.resolve();

    assert.equal(herbivore.brainDef.name(), "Theirs");
    assertHanded([]);
    herbivore.history.undo();
    assert.equal(herbivore.brainDef.name(), "Whole");
  });

  it("asks nothing of a creature whose brain has not been opened", () => {
    stand.edits.replaceFromOutside("plant", stand.brainOf("Theirs"));

    stand.cached.plant = stand.brainOf("Theirs");
    assert.equal(stand.edits.open("plant")!.history.undoDepth(), 0);
  });
});

describe("a write that fails", () => {
  it("is logged, told of, and made again as the editor closes, with the creatures left alone", async () => {
    const logged = mock.method(logger, "error", () => {});
    stand.store.isFull = true;
    rename(herbivore, "One");
    mock.timers.tick(700);
    assert.equal(await stand.edits.flush(), false);
    assert.equal(logged.mock.callCount() > 0, true);
    assertHanded([], ["herbivore One"]);

    stand.store.isFull = false;
    stand.edits.close();

    assert.equal(await stand.edits.flush(), true);
    assertHanded(["herbivore One"]);
  });
});

describe("the first edit stored", () => {
  it("is told of once for each creature and opening of the editor", async () => {
    for (const name of ["One", "Two"]) {
      rename(herbivore, name);
      await stand.edits.flush();
    }
    assert.deepEqual(stand.firstStored, ["herbivore"]);

    stand.edits.close();
    stand.edits.open("herbivore");
    await stand.edits.flush();
    assert.deepEqual(stand.firstStored, ["herbivore"], "an opening without an edit tells nothing");
    rename(herbivore, "Three");
    await stand.edits.flush();
    assert.deepEqual(stand.firstStored, ["herbivore", "herbivore"]);
  });
});

describe("the end of a project", () => {
  it("stops the assistant and leaves nothing to be written later", () => {
    stand.turns.start(herbivore);
    stand.unloadProject("requested");
    assert.deepEqual(stand.turns.asked, ["stop all"]);

    rename(herbivore, "Late");
    stand.turns.end(herbivore);
    mock.timers.tick(5000);
    void stand.edits.flush();

    assertHanded([]);
  });

  it("saves nothing of a project deleted in another tab", () => {
    rename(herbivore, "One");
    stand.unloadProject("deleted");
    mock.timers.tick(5000);

    assertHanded([]);
  });
});
