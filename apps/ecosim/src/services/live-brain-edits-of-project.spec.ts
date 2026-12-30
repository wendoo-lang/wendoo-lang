/**
 * The edits of a brain and the project they belong to: what leaving, exporting
 * and reading the project find of an edit that still waits for its delay. Each
 * case drives the real store over a real host, with the projects in IndexedDB.
 * No case waits the delay out, so an edit is handed over by what the case does.
 */

import "fake-indexeddb/auto";
import "./test-only-vite-modules";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createIdbProjectStore, ProjectManager, type ProjectStore } from "@wendoo/app-host";
import { AppEnvironmentHost } from "@wendoo/bridge-app";
import { coreModule, logger } from "@wendoo/core/app";
import { mkOperatorTileId, RuleSide } from "@wendoo/core/brain";
import { AddTileCommand, type BrainRuleDef, RenameBrainCommand } from "@wendoo/core/brain/model";
import { CoreOpId } from "@wendoo/core/runtime";
import type { BrainEditingState } from "@wendoo/ui/brain-editor/brain-editing-state";
import { createEcosimModule } from "../brain";
import type { EcosimEnvironmentStore } from "./ecosim-environment-store";
import { BRAINS_KEY } from "./project-io";

const { EcosimEnvironmentStore: StoreClass } = await import("./ecosim-environment-store");

const globalShim = globalThis as unknown as { localStorage?: unknown; sessionStorage?: unknown };
globalShim.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalShim.sessionStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

type StoreCtor = new (host: AppEnvironmentHost) => EcosimEnvironmentStore;

let databaseCount = 0;
let projects: ProjectStore;
let store: EcosimEnvironmentStore;
let events: string[];
let plant: BrainEditingState;
let id: string;

beforeEach(async () => {
  projects = await createIdbProjectStore(`live-brain-edits-${databaseCount++}`);
  events = [];
  const host = new AppEnvironmentHost({
    projectManager: new ProjectManager(projects, { allowsNoProject: true }),
    modules: [coreModule(), createEcosimModule()],
    mounts: [],
    telemetry: { track: (event, props) => void events.push(`${event} ${props?.archetype}`) },
  });
  store = new (StoreClass as unknown as StoreCtor)(host);
  await store.initialize();
  await store.createProject();
  id = store.activeProjectManifest!.id;
  plant = store.brainEdits.open("plant")!;
});

afterEach(async () => {
  mock.restoreAll();
  await store.closeProject();
  store.dispose();
});

function rename(state: BrainEditingState, name: string): void {
  state.history.executeCommand(new RenameBrainCommand(state.brainDef, name));
}

/** The name of the plant's brain stored in a project. */
async function storedName(projectId: string): Promise<string> {
  return JSON.parse((await projects.loadAppData(projectId, BRAINS_KEY))!).plant.name;
}

describe("an edit that waits", () => {
  it("is saved in its project as another one takes its place, and nothing of it reaches that one", async () => {
    const started = plant.brainDef.name();
    rename(plant, "Mine");
    await store.createProject();
    const next = store.activeProjectManifest!.id;

    const nextPlant = store.brainEdits.open("plant")!;
    assert.equal(nextPlant.brainDef.name(), started);
    assert.equal(nextPlant.history.undoDepth(), 0);
    rename(plant, "Late");
    await store.brainEdits.flush();
    assert.equal(await storedName(id), "Mine");
    assert.equal(await storedName(next), started);

    await store.switchProject(id);
    assert.equal(store.brainEdits.open("plant")!.brainDef.name(), "Mine");
  });

  it("keeps its state and history where the project cannot be saved, and so stays open", async () => {
    mock.method(logger, "error", () => {});
    const failing = mock.method(projects, "saveAppData", async () => assert.fail("quota"));
    rename(plant, "Mine");
    await assert.rejects(store.closeProject());
    await assert.rejects(store.exportProject(), "an export would lack the edit");

    failing.mock.restore();
    assert.ok(store.brainEdits.open("plant") === plant);
    assert.equal(plant.history.undoDepth(), 1);
    await store.closeProject();
    assert.equal(await storedName(id), "Mine");
  });

  it("is in an export, and is there for the world that loads the brains", async () => {
    rename(plant, "Mine");
    const exported = JSON.parse(await store.exportProject());
    assert.equal(exported.manifest.brains.plant.name, "Mine");

    rename(plant, "Mine, further");
    void store.brainEdits.flush();
    assert.equal((await store.loadBrainFromProject("plant"))!.name(), "Mine, further");
  });

  it("is saved as the page goes hidden, and reported once stored", async () => {
    rename(plant, "Mine");
    assert.deepEqual(events, ["brain.edit plant"]);
    await store.flushPendingSaves();

    assert.equal(await storedName(id), "Mine");
    assert.deepEqual(events, ["brain.edit plant", "brain.submit plant"]);
  });
});

describe("the creature the editor opens on", () => {
  it("is the herbivore in a project whose brains it has not shown", () => {
    assert.equal(store.getLastShownBrain(), "herbivore");
  });

  it("is the one it last showed in the project that is open, after leaving it too", async () => {
    store.showBrain("carnivore");
    store.showBrain("plant");
    store.brainEdits.close();
    assert.equal(store.getLastShownBrain(), "plant");

    await store.createProject();
    assert.equal(store.getLastShownBrain(), "herbivore");
    store.showBrain("carnivore");
    await store.switchProject(id);
    assert.equal(store.getLastShownBrain(), "plant");
  });
});

describe("edits of two creatures at once", () => {
  it("are both stored", async () => {
    const herbivore = store.brainEdits.open("herbivore")!;
    rename(plant, "Mine");
    rename(herbivore, "Mine too");
    await store.brainEdits.flush();

    const stored = JSON.parse((await projects.loadAppData(id, BRAINS_KEY))!);
    assert.deepEqual([stored.plant.name, stored.herbivore.name], ["Mine", "Mine too"]);
  });
});

describe("the problems of a brain", () => {
  it("are those of the edits that have gone live", async () => {
    const equals = store.env.brainServices.edit.tiles.get(mkOperatorTileId(CoreOpId.EqualTo))!;
    const rule = plant.brainDef.pages().get(0).children().get(0) as BrainRuleDef;
    assert.equal(store.getBrainDiagnostics("plant").length, 0);
    let revisions = 0;
    const stop = store.subscribeToBrainDiagnostics(() => {
      revisions++;
    });

    plant.history.executeCommand(new AddTileCommand(rule, RuleSide.When, equals));
    assert.equal(store.getBrainDiagnostics("plant").length, 0);
    store.brainEdits.close();
    assert.ok(store.getBrainDiagnostics("plant").length > 0);
    assert.equal(revisions, 1);

    plant.history.undo();
    store.brainEdits.close();
    assert.equal(store.getBrainDiagnostics("plant").length, 0);
    stop();
  });
});
