/**
 * What the live edits of the creatures' brains take from the project the host has
 * open: where a brain comes from and goes to, and what the saving and the
 * unloading of the project do to edits that wait. An edit here gives the brain a
 * name, and each hand-over is written as the creature and the name it got. The
 * timers are the test's.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { ProjectChangeReason } from "@wendoo/app-host";
import { BrainDef, coreModule, createWendooEnvironment } from "@wendoo/core/app";
import { RenameBrainCommand } from "@wendoo/core/brain/model";
import type { BrainEditingState } from "@wendoo/ui/brain-editor/brain-editing-state";
import type { BrainTurns } from "@wendoo/ui/brain-editor/live-brain-edits";
import type { Archetype } from "../brain/actor";
import { createLiveBrainEdits } from "./live-brain-edits";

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
  const told: string[] = [];
  let save = () => {};
  let unload = (_: ProjectChangeReason) => {};
  const edits = createLiveBrainEdits(
    {
      env,
      getCachedBrain: (key) => cached[key],
      saveBrainForKey: async (key, brain) => {
        saved.push(`${key} ${(brain as BrainDef).name()}`);
      },
      subscribeToDocRevision: () => () => {},
      onProjectSaving: (listener) => {
        save = listener;
        return () => {};
      },
      onProjectUnloading: (listener) => {
        unload = listener;
        return () => {};
      },
    },
    {
      onFirstShown: (archetype) => told.push(`shown ${archetype}`),
      onFirstStored: (archetype) => told.push(`stored ${archetype}`),
    }
  );
  edits.setRunner((archetype, brain) => live.push(`${archetype} ${brain.name()}`));
  const turns = new WrittenTurns();
  edits.followTurns(turns);
  return {
    cached,
    saved,
    live,
    told,
    edits,
    turns,
    saveProject: () => save(),
    unloadProject: (reason: ProjectChangeReason) => unload(reason),
  };
}

function rename(state: BrainEditingState, name: string): void {
  state.history.executeCommand(new RenameBrainCommand(state.brainDef, name));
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

describe("an edit that waits", () => {
  const atOnce: { title: string; happens: () => void }[] = [
    { title: "the project is saved", happens: () => stand.saveProject() },
    { title: "the project is left", happens: () => stand.unloadProject("requested") },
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

  it("goes live after 700 ms, and is told of once stored, as its brain was once shown", async () => {
    rename(herbivore, "One");
    mock.timers.tick(699);
    assertHanded([]);

    mock.timers.tick(1);
    assertHanded(["herbivore One"]);
    await stand.edits.flush();
    assert.deepEqual(stand.told, ["shown herbivore", "stored herbivore"]);
  });
});

describe("an editing state", () => {
  it("is there after the project is saved, with its history", () => {
    rename(herbivore, "One");
    stand.saveProject();
    stand.cached.herbivore = undefined;

    const again = stand.edits.open("herbivore")!;

    assert.ok(again === herbivore);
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
