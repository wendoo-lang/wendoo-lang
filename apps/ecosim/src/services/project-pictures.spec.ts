/**
 * What becomes of a stored picture: it goes with every copy of its project
 * inside the app and is gone with the project, and nothing that leaves the app
 * carries it. Each case drives the real store over a real host, with the
 * projects in IndexedDB.
 */

import "fake-indexeddb/auto";
import "./test-only-vite-modules";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  createIdbProjectStore,
  type ProjectCollectionChange,
  ProjectManager,
  type ProjectStore,
  profileProjectCollectionId,
  WENDOO_JSON_PATH,
} from "@wendoo/app-host";
import { AppEnvironmentHost } from "@wendoo/bridge-app";
import { coreModule } from "@wendoo/core/app";
import { type CurrentIdentity, createCurrentIdentity } from "@wendoo/identity";
import { createFakeIdentity } from "@wendoo/identity/testing";
import { createEcosimModule } from "../brain";
import type { EcosimEnvironmentStore } from "./ecosim-environment-store";
import { PICTURE_KEY } from "./project-io";

const { EcosimEnvironmentStore: StoreClass } = await import("./ecosim-environment-store");

const globalShim = globalThis as unknown as { localStorage?: unknown; sessionStorage?: unknown };
globalShim.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalShim.sessionStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const PICTURE = "data:image/jpeg;base64,cGljdHVyZQ==";
const LATER_PICTURE = "data:image/jpeg;base64,bGF0ZXI=";
const PERSON = profileProjectCollectionId("provider", "ada");

type StoreCtor = new (
  host: AppEnvironmentHost,
  folderSession: undefined,
  identity: CurrentIdentity
) => EcosimEnvironmentStore;

let databaseCount = 0;

describe("a stored project picture", () => {
  let projects: ProjectStore;
  let store: EcosimEnvironmentStore;
  let id: string;
  let session: ReturnType<typeof createFakeIdentity>;

  beforeEach(async () => {
    projects = await createIdbProjectStore(`project-pictures-${databaseCount++}`);
    const host = new AppEnvironmentHost({
      projectManager: new ProjectManager(projects, { allowsNoProject: true }),
      modules: [coreModule(), createEcosimModule()],
      mounts: [],
    });
    session = createFakeIdentity();
    store = new (StoreClass as unknown as StoreCtor)(host, undefined, createCurrentIdentity([session]));
    await store.initialize();
    await store.createProject();
    id = store.activeProjectManifest!.id;
    store.setPictureSource(() => PICTURE);
    await store.saveProjectPicture();
  });

  afterEach(async () => {
    await store.closeProject();
    store.dispose();
  });

  it("is read by the project's id, whether or not the project is open", async () => {
    assert.equal(await store.loadProjectPicture(id), PICTURE);
    await store.closeProject();
    assert.equal(await store.loadProjectPicture(id), PICTURE);
  });

  it("goes along with a project copied out of another collection", async () => {
    await store.closeProject();
    await store.projectManager.switchProjectCollection(PERSON);
    await store.openCopyOfProject(id, "Copy");

    const copy = store.activeProjectManifest!;
    assert.notEqual(copy.id, id);
    assert.equal(await store.loadProjectPicture(copy.id), PICTURE);
  });

  const atSignIn = [
    { title: "is taken anew just before a project moves at sign-in", shown: LATER_PICTURE, stored: LATER_PICTURE },
    { title: "stays as it is at sign-in when there is nothing to show", shown: undefined, stored: PICTURE },
  ];
  for (const { title, shown, stored } of atSignIn) {
    it(`${title}, for the project and the copy it leaves`, async () => {
      const { projectCollectionId: from } = store.activeProjectManifest!;
      store.setPictureSource(() => shown);
      const moved = new Promise<ProjectCollectionChange>((resolve) => store.onProjectCollectionChange(resolve));
      session.answerWith({ userId: "ada", name: "Ada" });
      await session.signIn(new AbortController().signal);

      assert.equal((await moved).outcome, "duplicated");
      const [left] = await projects.listProjects(from);
      assert.notEqual(left!.id, id);
      assert.equal(await store.loadProjectPicture(left!.id), stored);
      assert.equal(await store.loadProjectPicture(id), stored);
    });
  }

  it("is gone once the project is deleted, and the copy keeps its own", async () => {
    await store.closeProject();
    const copy = await store.projectManager.duplicate(id, "Copy");
    await store.deleteProject(id);

    assert.equal(await projects.loadAppData(id, PICTURE_KEY), undefined);
    assert.equal(await store.loadProjectPicture(copy.id), PICTURE);
  });

  it("is in neither an export nor wendoo.json, and leaves the manifest's thumbnailUrl alone", async () => {
    const wendooJson = store.servedProjectFileSystem.exportSnapshot().get(WENDOO_JSON_PATH);
    assert.ok(wendooJson?.kind === "file");
    const exported = await store.exportProject();

    for (const text of [String(wendooJson.content), exported]) {
      assert.equal(text.includes(PICTURE), false);
      assert.equal(text.includes("thumbnailUrl"), false);
    }
    const { projectId } = await store.importProject(new File([exported], "exported.wendoo"));
    assert.equal(await store.loadProjectPicture(projectId!), undefined);
  });
});
