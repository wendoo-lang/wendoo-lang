/**
 * The project a new project is a copy of, `projects/starter.wendoo`: that it is
 * a sound document, and that the store makes new projects from it. Each case
 * drives the real store over a real host, with the projects in IndexedDB.
 */

import "fake-indexeddb/auto";
import "./test-only-vite-modules";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createIdbProjectStore, ProjectManager, type ProjectStore, readProjectDocument } from "@wendoo/app-host";
import { AppEnvironmentHost, collectBrainErrorDiagnostics } from "@wendoo/bridge-app";
import { type BrainDef, coreModule } from "@wendoo/core/app";
import { name as simName } from "../../package.json";
import { createEcosimModule } from "../brain";
import { ARCHETYPE_NAMES } from "../brain/archetypes";
import type { EcosimEnvironmentStore } from "./ecosim-environment-store";
import { ECOSIM_TARGET_COORDINATE, ECOSIM_TARGET_REFERENCE } from "./ecosim-extension-coordinates";
import {
  BRAINS_KEY,
  DESIRED_COUNTS_KEY,
  type EcosimAppChunk,
  OBSTACLES_KEY,
  translateEcosimAppChunk,
} from "./project-io";

const { EcosimEnvironmentStore: StoreClass } = await import("./ecosim-environment-store");

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, String(value));
    },
  } as Storage;
}
const globalShim = globalThis as unknown as { localStorage?: Storage; sessionStorage?: Storage };
globalShim.localStorage ??= memoryStorage();
globalShim.sessionStorage ??= memoryStorage();

const DOCUMENT_TEXT = readFileSync(new URL("../../projects/starter.wendoo", import.meta.url), "utf8");
const MANIFEST = JSON.parse(DOCUMENT_TEXT).manifest as {
  brains: Record<string, unknown>;
  app: Record<string, EcosimAppChunk>;
};
const CHUNK = MANIFEST.app[simName]!;

const APP_DATA_KEYS = [BRAINS_KEY, DESIRED_COUNTS_KEY, OBSTACLES_KEY] as const;

let databaseCount = 0;

describe("the starter project", () => {
  let projects: ProjectStore;
  let store: EcosimEnvironmentStore;

  beforeEach(async () => {
    projects = await createIdbProjectStore(`starter-project-${databaseCount++}`);
    const host = new AppEnvironmentHost({
      projectManager: new ProjectManager(projects, { allowsNoProject: true }),
      modules: [coreModule(), createEcosimModule()],
      mounts: [],
    });
    store = new (StoreClass as unknown as new (host: AppEnvironmentHost) => EcosimEnvironmentStore)(host);
    await store.initialize();
  });

  afterEach(async () => {
    await store.closeProject();
    store.dispose();
  });

  /** The stored app data of a project: its brains, counts and obstacles, parsed; undefined for one that is absent. */
  async function storedAppData(projectId: string): Promise<unknown[]> {
    const entries = await Promise.all(APP_DATA_KEYS.map((key) => projects.loadAppData(projectId, key)));
    return entries.map((entry) => (entry === undefined ? undefined : JSON.parse(entry)));
  }

  it("reads with no diagnostics, needs the ecosim target alone, and carries no rule comment", () => {
    const { content, diagnostics } = readProjectDocument(DOCUMENT_TEXT, simName, {
      appChunkCallback: translateEcosimAppChunk,
    });

    assert.deepEqual(diagnostics, []);
    assert.deepEqual(content?.extensions, { [ECOSIM_TARGET_COORDINATE]: ECOSIM_TARGET_REFERENCE });
    assert.equal(content?.appData[BRAINS_KEY]?.includes('"comment"'), false);
  });

  it("holds a brain for every kind that loads and compiles without a problem", async () => {
    await store.createProject();

    for (const archetype of ARCHETYPE_NAMES) {
      const brain = store.host.getCachedBrain(archetype) as BrainDef | undefined;
      assert.ok(brain, `the ${archetype} brain loads`);
      assert.deepEqual(collectBrainErrorDiagnostics(brain), []);
      assert.doesNotThrow(() => store.env.createBrain(brain, {}));
    }
  });

  it("is stored whole in a new project before the project opens", async () => {
    const storedAtOpen: Promise<unknown[]>[] = [];
    store.projectManager.onActiveProjectChange((project) => {
      if (project) storedAtOpen.push(storedAppData(project.manifest.id));
    });

    await store.createProject();

    const counts = Object.fromEntries(CHUNK.actors.map(({ archetype, desiredCount }) => [archetype, desiredCount]));
    assert.deepEqual(await Promise.all(storedAtOpen), [[MANIFEST.brains, counts, CHUNK.obstacles]]);
    assert.deepEqual(store.getDesiredCounts(), counts);
    assert.deepEqual(store.getObstacles(), CHUNK.obstacles);
  });

  it("gives each new project the next free name", async () => {
    await store.createProject();
    await store.createProject();

    const names = (await store.projectManager.listProjects()).map(({ name }) => name);
    assert.deepEqual(names.sort(), ["Project 1", "Project 2"]);
  });

  it("is what Load Default Brain loads, whatever the project holds", async () => {
    assert.equal(store.getDefaultBrain("carnivore"), undefined, "no brain while no project is open");
    await store.createProject();
    await store.saveBrainForArchetype("carnivore", store.getDefaultBrain("plant")!);

    for (const archetype of ARCHETYPE_NAMES) {
      const brain = store.getDefaultBrain(archetype)!;
      assert.deepEqual(store.host.serializeBrainForStorage(brain), MANIFEST.brains[archetype]);
    }
  });

  it("leaves a project with no obstacles without any, through a reopening and through export and import", async () => {
    await store.createProject();
    const { id } = store.activeProjectManifest!;
    store.setObstacles([]);
    await store.closeProject();

    await store.switchProject(id);
    assert.deepEqual(store.getObstacles(), []);

    const file = new File([await store.exportProject()], "empty.wendoo");
    const { projectId, diagnostics } = await store.importProject(file);
    assert.deepEqual(diagnostics, []);
    assert.equal(await projects.loadAppData(projectId!, OBSTACLES_KEY), "[]");
    await store.switchProject(projectId!);
    assert.deepEqual(store.getObstacles(), []);
  });
});
