/**
 * The projects the app ships, `projects/*.wendoo`: that each is a sound
 * document, and that the store makes new projects from the starter and from
 * the examples. Each case drives the real store over a real host, with the
 * projects in IndexedDB.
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
const { exampleCardItems, shippedExamples } = await import("./shipped-examples");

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

/** The text of the shipped project in `projects/<file>.wendoo`. */
function documentText(file: string): string {
  return readFileSync(new URL(`../../projects/${file}.wendoo`, import.meta.url), "utf8");
}

/** What a shipped document stores in a project: its brains, counts and obstacles. */
function contentOf(file: string) {
  const manifest = JSON.parse(documentText(file)).manifest as {
    brains: Record<string, unknown>;
    app: Record<string, EcosimAppChunk>;
  };
  const { actors, obstacles } = manifest.app[simName]!;
  const counts = Object.fromEntries(actors.map(({ archetype, desiredCount }) => [archetype, desiredCount]));
  return { brains: manifest.brains, counts, obstacles };
}

/** Every shipped project, by the name of its file. */
const SHIPPED_FILES = ["starter", "meadow", "fish-school", "pinball", "freeze-tag"] as const;

const STARTER = contentOf("starter");

const APP_DATA_KEYS = [BRAINS_KEY, DESIRED_COUNTS_KEY, OBSTACLES_KEY] as const;

let databaseCount = 0;

describe("the shipped projects", () => {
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

  /** Watch the stored app data of each project at the moment it opens. */
  function watchOpenings(): Promise<unknown[]>[] {
    const storedAtOpen: Promise<unknown[]>[] = [];
    store.projectManager.onActiveProjectChange((project) => {
      if (project) storedAtOpen.push(storedAppData(project.manifest.id));
    });
    return storedAtOpen;
  }

  async function projectNames(): Promise<string[]> {
    return (await store.projectManager.listProjects()).map(({ name }) => name).sort();
  }

  for (const file of SHIPPED_FILES) {
    it(`${file} reads with no diagnostics, needs the ecosim target alone, and carries no rule comment`, () => {
      const { content, diagnostics } = readProjectDocument(documentText(file), simName, {
        appChunkCallback: translateEcosimAppChunk,
      });

      assert.deepEqual(diagnostics, []);
      assert.deepEqual(content?.extensions, { [ECOSIM_TARGET_COORDINATE]: ECOSIM_TARGET_REFERENCE });
      assert.equal(content?.appData[BRAINS_KEY]?.includes('"comment"'), false);
    });

    it(`${file} holds a brain for every kind that loads and compiles without a problem`, async () => {
      const { projectId } = await store.importProject(new File([documentText(file)], `${file}.wendoo`));
      await store.switchProject(projectId!);

      for (const archetype of ARCHETYPE_NAMES) {
        const brain = store.host.getCachedBrain(archetype) as BrainDef | undefined;
        assert.ok(brain, `the ${archetype} brain loads`);
        assert.deepEqual(collectBrainErrorDiagnostics(brain), []);
        assert.doesNotThrow(() => store.env.createBrain(brain, {}));
      }
    });
  }

  it("the starter is stored whole in a new project before the project opens", async () => {
    const storedAtOpen = watchOpenings();

    await store.createProject();

    assert.deepEqual(await Promise.all(storedAtOpen), [[STARTER.brains, STARTER.counts, STARTER.obstacles]]);
    assert.deepEqual(store.getDesiredCounts(), STARTER.counts);
    assert.deepEqual(store.getObstacles(), STARTER.obstacles);
  });

  it("each new project gets the next free name", async () => {
    await store.createProject();
    await store.createProject();

    assert.deepEqual(await projectNames(), ["Project 1", "Project 2"]);
  });

  it("the examples stand in a fixed order, each with its own document, a name, a description and a picture", () => {
    assert.deepEqual(
      shippedExamples.map(({ id, document }) => [id, document]),
      [
        ["meadow", documentText("meadow")],
        ["fish-school", documentText("fish-school")],
        ["pinball", documentText("pinball")],
        ["freeze-tag", documentText("freeze-tag")],
      ]
    );
    for (const { title, description, picture } of exampleCardItems()) {
      assert.ok(title && description);
      assert.equal(readFileSync(new URL(picture)).toString("latin1", 8, 12), "WEBP");
    }
  });

  it("an example is stored whole in a new project before the project opens", async () => {
    const storedAtOpen = watchOpenings();

    for (const example of shippedExamples) await store.openCopyOfExample(example);

    const expected = ["meadow", "fish-school", "pinball", "freeze-tag"].map(contentOf);
    assert.deepEqual(
      await Promise.all(storedAtOpen),
      expected.map(({ brains, counts, obstacles }) => [brains, counts, obstacles])
    );
  });

  it("opening an example again makes another project, under the next free name", async () => {
    const [meadow] = shippedExamples;
    await store.openCopyOfExample(meadow!);
    const first = store.activeProjectManifest!;
    await store.openCopyOfExample(meadow!);
    const second = store.activeProjectManifest!;

    assert.notEqual(second.id, first.id);
    assert.equal(second.name, `${first.name} 2`);
    assert.deepEqual(await projectNames(), [first.name, second.name]);
  });

  it("the starter's brain is what Load Default Brain loads, whatever the project holds", async () => {
    assert.equal(store.getDefaultBrain("carnivore"), undefined, "no brain while no project is open");
    await store.createProject();
    await store.saveBrainForArchetype("carnivore", store.getDefaultBrain("plant")!);

    for (const archetype of ARCHETYPE_NAMES) {
      const brain = store.getDefaultBrain(archetype)!;
      assert.deepEqual(store.host.serializeBrainForStorage(brain), STARTER.brains[archetype]);
    }
  });

  it("a project with no obstacles stays without any, through a reopening and through export and import", async () => {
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
