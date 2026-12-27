import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { ProjectChangeReason, ProjectStore } from "@wendoo/app-host";
import { createIdbProjectStore, DEFAULT_PROJECT_COLLECTION_ID, ProjectManager } from "@wendoo/app-host";
import { logger } from "@wendoo/core/app";
import type { CurrentIdentity } from "@wendoo/identity";
import { createCurrentIdentity } from "@wendoo/identity";
import type { FakeIdentity } from "@wendoo/identity/testing";
import { createFakeIdentity } from "@wendoo/identity/testing";
import type { IdentityProjectsOutcome } from "./identity-projects";
import { followIdentity, projectCollectionIdOf } from "./identity-projects";

let storeCounter = 0;

/**
 * A page of the app over a real project store and manager: signed out at first,
 * with the automatic project the manager made open.
 */
describe("the projects follow who is signed in", () => {
  let session: FakeIdentity;
  let identity: CurrentIdentity;
  let store: ProjectStore;
  let manager: ProjectManager;
  let stop: (() => void) | undefined;
  let sharedId: string;
  let isEditorOpen: boolean;
  let savePending: () => Promise<void>;
  let outcomes: IdentityProjectsOutcome[];
  let loads: string[];
  let save: () => Promise<void>;
  /** How many calls that following the identity made have not settled. */
  let underWay: number;

  beforeEach(async () => {
    session = createFakeIdentity();
    identity = createCurrentIdentity([session]);
    store = await createIdbProjectStore(`identity-projects-${storeCounter++}`);
    manager = new ProjectManager(store);
    isEditorOpen = false;
    savePending = async () => {};
    outcomes = [];
    loads = [];
    save = async () => {};
    underWay = 0;
    await manager.init("Shared", {
      save: () => save(),
      unload: () => {},
      load: async (reason: ProjectChangeReason) => void loads.push(`${openId()}:${reason}`),
    });
    loads = [];
    sharedId = openId();
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    manager.dispose();
    mock.restoreAll();
  });

  const openId = (): string => manager.activeProject!.manifest.id;
  const idFor = (userId: string): string => projectCollectionIdOf({ providerId: session.id, userId, name: userId });

  async function counted<T>(call: Promise<T>): Promise<T> {
    underWay++;
    try {
      return await call;
    } finally {
      underWay--;
    }
  }

  function follow(): void {
    stop = followIdentity({
      identity,
      projectManager: {
        get activeProjectCollection() {
          return manager.activeProjectCollection;
        },
        moveToProjectCollection: (...args) => counted(manager.moveToProjectCollection(...args)),
        switchProjectCollection: (...args) => counted(manager.switchProjectCollection(...args)),
      },
      isBrainEditorOpen: () => isEditorOpen,
      savePending: () => counted(savePending()),
      onOutcome: (outcome) => outcomes.push(outcome),
    });
  }

  async function signIn(userId: string): Promise<void> {
    session.answerWith({ userId, name: userId });
    await session.signIn(new AbortController().signal);
  }

  /** Resolves once every change of project that the identity asked for has settled. */
  async function settled(): Promise<void> {
    do {
      await new Promise((resolve) => setTimeout(resolve, 0));
    } while (underWay > 0);
  }

  async function projectOf(userId: string): Promise<string> {
    await store.getOrCreateProjectCollection(idFor(userId));
    return (await store.createProject(idFor(userId), `${userId}'s`)).id;
  }

  /** The ids of the projects stored for `userId`, or of the shared ones. */
  async function projectsOf(userId?: string): Promise<string[]> {
    const collectionId = userId === undefined ? DEFAULT_PROJECT_COLLECTION_ID : idFor(userId);
    return (await store.listProjects(collectionId)).map(({ id }) => id);
  }

  it("takes the open project along with a person who has none, once what is pending is saved", async () => {
    let savedFrom: string | undefined;
    savePending = async () => {
      await manager.saveAppData("counts", "{}");
      savedFrom = (await store.getProject(sharedId))?.projectCollectionId;
    };
    follow();
    await signIn("ada");
    await settled();

    assert.equal(openId(), sharedId);
    assert.deepEqual([await projectsOf(), await projectsOf("ada")], [[], [sharedId]]);
    assert.equal(savedFrom, DEFAULT_PROJECT_COLLECTION_ID);
    assert.deepEqual([outcomes, loads], [["moved"], []]);
  });

  it("leaves an untouched project for a person who has projects, and takes it when a brain editor is open", async () => {
    const adas = await projectOf("ada");
    follow();
    await signIn("ada");
    await settled();
    assert.deepEqual([await projectsOf(), await projectsOf("ada")], [[sharedId], [adas]]);
    assert.deepEqual([outcomes, loads], [["opened"], [`${adas}:requested`]]);

    await session.signOut();
    await settled();
    isEditorOpen = true;
    await signIn("ada");
    await settled();
    assert.equal(openId(), sharedId);
    assert.deepEqual([await projectsOf(), outcomes], [[], ["opened", "moved"]]);
  });

  it("opens the shared projects when the person signs out, and leaves theirs with them", async () => {
    follow();
    await signIn("ada");
    await settled();
    await session.signOut();
    await settled();

    assert.equal(manager.activeProjectCollection?.projectCollectionId, DEFAULT_PROJECT_COLLECTION_ID);
    assert.notEqual(openId(), sharedId);
    assert.deepEqual(await projectsOf("ada"), [sharedId]);
    assert.deepEqual([outcomes, loads], [["moved"], [`${openId()}:signed-out`]]);
  });

  it("opens the projects of another person who signs in, moving nothing between them", async () => {
    const graces = await projectOf("grace");
    follow();
    await signIn("ada");
    await settled();
    session.expire();
    await signIn("grace");
    await settled();

    assert.equal(openId(), graces);
    assert.deepEqual([await projectsOf("ada"), await projectsOf("grace")], [[sharedId], [graces]]);
    assert.deepEqual([outcomes, loads], [["moved", "opened"], [`${graces}:requested`]]);
  });

  it("does nothing for a new sign-in or an expiry of the same person", async () => {
    follow();
    await signIn("ada");
    await settled();
    const active = manager.activeProject;
    session.expire();
    await signIn("ada");
    await settled();

    assert.equal(manager.activeProject, active);
    assert.deepEqual([outcomes, loads], [["moved"], []]);
  });

  it("ends with the last of several quick changes", async () => {
    follow();
    const signingIn = signIn("ada");
    const signingOut = session.signOut();
    await Promise.all([signingIn, signingOut]);
    await settled();
    assert.equal(openId(), sharedId);
    assert.deepEqual(await projectsOf(), [sharedId]);

    const adas = await projectOf("ada");
    // Signing out arrives while the move to Ada is under way, held up by its save.
    let letSave = () => {};
    const saving = new Promise<void>((reached) => {
      savePending = () =>
        new Promise((resolve) => {
          letSave = resolve;
          reached();
        });
    });
    await signIn("ada");
    await saving;
    await session.signOut();
    await signIn("grace");
    await session.signOut();
    letSave();
    await settled();

    assert.equal(identity.profile(), undefined);
    assert.equal(manager.activeProjectCollection?.projectCollectionId, DEFAULT_PROJECT_COLLECTION_ID);
    assert.equal(openId(), sharedId);
    assert.deepEqual([await projectsOf("ada"), await projectsOf("grace")], [[adas], []]);
  });

  it("catches up with a sign-in from before it began to follow", async () => {
    await signIn("ada");
    follow();
    await settled();

    assert.deepEqual([openId(), await projectsOf("ada"), outcomes], [sharedId, [sharedId], ["moved"]]);
  });

  it("keeps the project open and says so when it cannot be saved", async () => {
    mock.method(logger, "error", () => {});
    follow();
    save = () => Promise.reject(new Error("quota"));
    await signIn("ada");
    await settled();
    session.expire();
    await signIn("ada");
    await settled();
    assert.deepEqual([openId(), await projectsOf(), outcomes], [sharedId, [sharedId], ["not-moved"]]);

    await session.signOut();
    await settled();
    save = async () => {};
    await signIn("ada");
    await settled();
    save = () => Promise.reject(new Error("quota"));
    await session.signOut();
    await settled();

    assert.deepEqual([openId(), await projectsOf("ada")], [sharedId, [sharedId]]);
    assert.deepEqual([outcomes, loads], [["not-moved", "moved", "still-open"], []]);
  });
});
