import type { ProjectManager } from "@wendoo/app-host";
import { DEFAULT_PROJECT_COLLECTION_ID, profileProjectCollectionId } from "@wendoo/app-host";
import { logger } from "@wendoo/core/app";
import type { CurrentIdentity, Profile } from "@wendoo/identity";

/**
 * What became of the open project at a change of identity, where the person is
 * to be told: it is now among their own projects, one of their own opened in its
 * place, it could not be put among theirs, or it could not be closed for the
 * projects of the new identity.
 */
export type IdentityProjectsOutcome = "moved" | "opened" | "not-moved" | "still-open";

/** The id of the project collection a person works in: their own, or the shared one while nobody is signed in. */
export function projectCollectionIdOf(profile: Profile | undefined): string {
  return profile ? profileProjectCollectionId(profile.providerId, profile.userId) : DEFAULT_PROJECT_COLLECTION_ID;
}

/** What {@link followIdentity} works with. */
export interface IdentityProjectsOptions {
  readonly identity: Pick<CurrentIdentity, "profile" | "subscribe">;
  /** The initialized manager of the app's projects. */
  readonly projectManager: Pick<
    ProjectManager,
    "activeProjectCollection" | "moveToProjectCollection" | "switchProjectCollection"
  >;
  /** Whether a brain editor is open, under which the project always goes along with a person who signs in. */
  isBrainEditorOpen(): boolean;
  /** Save the changes the app holds back for the open project. Called before that project moves. */
  savePending(): Promise<void>;
  onOutcome(outcome: IdentityProjectsOutcome): void;
}

/**
 * Keeps the active project collection on who is signed in, from now on and as
 * of now. A person who signs in takes the open project of the shared collection
 * along; every other change opens a project of the new identity's collection.
 * Changes are followed one at a time, each by the identity as it then stands. One
 * that fails is not tried again until the person changes.
 * Returns the function that ends the following.
 */
export function followIdentity(options: IdentityProjectsOptions): () => void {
  const { identity, projectManager, isBrainEditorOpen, savePending, onOutcome } = options;
  let steps: Promise<void> = Promise.resolve();
  /** The collection of the identity followed last, whether or not that succeeded. */
  let followed: string | undefined;

  const step = async (): Promise<void> => {
    const from = projectManager.activeProjectCollection?.projectCollectionId;
    const to = projectCollectionIdOf(identity.profile());
    if (to === followed) return;
    followed = to;
    if (from === to) return;
    try {
      if (to === DEFAULT_PROJECT_COLLECTION_ID) {
        await projectManager.switchProjectCollection(to, "signed-out");
      } else if (from === DEFAULT_PROJECT_COLLECTION_ID) {
        await savePending();
        const hasMoved = await projectManager.moveToProjectCollection(to, () => !isBrainEditorOpen());
        onOutcome(hasMoved ? "moved" : "opened");
      } else {
        await projectManager.switchProjectCollection(to);
        onOutcome("opened");
      }
    } catch (error) {
      logger.error("[ecosim] following a change of identity failed", error);
      onOutcome(from === DEFAULT_PROJECT_COLLECTION_ID ? "not-moved" : "still-open");
    }
  };

  const follow = (): void => {
    steps = steps.then(step);
  };
  follow();
  return identity.subscribe(follow);
}
