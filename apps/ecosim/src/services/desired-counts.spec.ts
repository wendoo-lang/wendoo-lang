import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createIdbProjectStore, ProjectManager, type ProjectStore } from "@wendoo/app-host";
import { AppEnvironmentHost } from "@wendoo/bridge-app";
import { coreModule, logger } from "@wendoo/core/app";
import { createEcosimModule } from "../brain";
import { DesiredCounts } from "./desired-counts";
import { DESIRED_COUNTS_KEY } from "./project-io";

let storeCounter = 0;

describe("DesiredCounts", () => {
  let store: ProjectStore;
  let host: AppEnvironmentHost;
  let counts: DesiredCounts;
  let firstId: string;

  beforeEach(async () => {
    store = await createIdbProjectStore(`desired-counts-${storeCounter++}`);
    host = new AppEnvironmentHost({
      projectManager: new ProjectManager(store),
      modules: [coreModule(), createEcosimModule()],
      mounts: [],
    });
    counts = new DesiredCounts(host);
    await host.initialize("First");
    await counts.reload();
    firstId = host.activeProjectManifest!.id;
  });

  afterEach(() => {
    host.dispose();
    mock.restoreAll();
  });

  /** The plant count stored in a project, or undefined when it stores no counts. */
  async function storedPlants(projectId: string): Promise<number | undefined> {
    const raw = await store.loadAppData(projectId, DESIRED_COUNTS_KEY);
    return raw === undefined ? undefined : JSON.parse(raw).plant;
  }

  it("saves a pending change to its own project when another one is created", async () => {
    counts.set("plant", 41);
    const second = await host.createProject("Second");

    assert.equal(await storedPlants(firstId), 41);
    assert.equal(await storedPlants(second.id), undefined);
  });

  it("saves a pending change to its own project when another one is opened", async () => {
    const second = await host.projectManager.createFromSnapshot("Second", "", new Map());
    counts.set("plant", 42);
    await host.switchProject(second.id);

    assert.equal(await storedPlants(firstId), 42);
    assert.equal(await storedPlants(second.id), undefined);
  });

  it("saves a change made while the switch is already under way", async () => {
    const second = await host.projectManager.createFromSnapshot("Second", "", new Map());
    const switched = host.switchProject(second.id);
    counts.set("plant", 43);
    await switched;

    assert.equal(await storedPlants(firstId), 43);
    assert.equal(await storedPlants(second.id), undefined);
  });

  it("writes nothing into a project whose counts have not been loaded", async () => {
    const second = await host.createProject("Second");
    counts.set("plant", 44);
    await counts.flush();
    assert.equal(await storedPlants(second.id), undefined);

    await counts.reload();
    counts.set("plant", 45);
    await counts.flush();
    assert.equal(await storedPlants(second.id), 45);
  });

  it("switches projects when the pending write fails", async () => {
    const second = await host.projectManager.createFromSnapshot("Second", "", new Map());
    const save = store.saveAppData.bind(store);
    mock.method(store, "saveAppData", (id: string, key: string, data: string) =>
      key === DESIRED_COUNTS_KEY ? Promise.reject(new Error("quota")) : save(id, key, data)
    );
    const logged = mock.method(logger, "error", () => {});
    counts.set("plant", 46);

    await host.switchProject(second.id);

    assert.equal(host.activeProjectManifest?.id, second.id);
    assert.equal(logged.mock.callCount(), 1);
  });

  it("saves after the delay when the project stays open, and at flush without it", async () => {
    counts.set("plant", 47);
    await counts.flush();
    assert.equal(await storedPlants(firstId), 47);

    mock.timers.enable({ apis: ["setTimeout"] });
    counts.set("plant", 48);
    mock.timers.tick(1000);
    mock.timers.reset();
    assert.equal(await storedPlants(firstId), 48);
  });
});
