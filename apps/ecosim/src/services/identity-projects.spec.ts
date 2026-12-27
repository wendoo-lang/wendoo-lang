import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createIdbProjectStore, followProjectCollection, ProjectManager } from "@wendoo/app-host";
import { createCurrentIdentity } from "@wendoo/identity";
import { createFakeIdentity } from "@wendoo/identity/testing";
import { projectCollectionIdOf } from "./identity-projects";

// `followProjectCollection` has its own tests. This one pins what the ends of a
// sign-in mean for it: an expired one is still that person's.
test("the open project stays through an expiry and a new sign-in of one person, and closes for another", async () => {
  const session = createFakeIdentity();
  const identity = createCurrentIdentity([session]);
  const manager = new ProjectManager(await createIdbProjectStore("identity-projects"), { allowsNoProject: true });
  const signIn = async (userId: string): Promise<void> => {
    session.answerWith({ userId, name: userId });
    await session.signIn(new AbortController().signal);
  };
  let changed = () => {};
  const nextChange = (): Promise<void> =>
    new Promise((resolve) => {
      changed = resolve;
    });
  const outcomes: string[] = [];
  await manager.init();
  const { id } = await manager.create("Shared");
  const stop = followProjectCollection(manager, {
    collectionId: () => projectCollectionIdOf(identity.profile()),
    subscribe: identity.subscribe,
    savePending: async () => {},
    onChange: ({ outcome }) => {
      outcomes.push(outcome);
      changed();
    },
  });

  const duplicated = nextChange();
  await signIn("ada");
  await duplicated;
  session.expire();
  await signIn("ada");
  assert.equal(manager.activeProject?.manifest.id, id);
  const adas = manager.activeProjectCollection?.projectCollectionId;

  session.expire();
  const switched = nextChange();
  await signIn("grace");
  await switched;
  assert.equal(manager.activeProject, undefined);
  assert.notEqual(manager.activeProjectCollection?.projectCollectionId, adas);
  assert.deepEqual(outcomes, ["duplicated", "switched"]);
  stop();
  manager.dispose();
});
