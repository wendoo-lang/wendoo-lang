import { logger } from "@wendoo/core";
import { DEFAULT_PROJECT_COLLECTION_ID } from "./project-collection.js";
import type { ProjectManager } from "./project-manager.js";

/** What became of the open project as an app went from one project collection to another. */
export interface ProjectCollectionChange {
  /** The id of the project collection that was active. */
  readonly from: string;
  /** The id of the one the app wants. */
  readonly to: string;
  /**
   * `duplicated`: the open project is in `to` now, and a copy of it stayed in
   * `from`. `switched`: `to` is active and no project went along. `failed`: the
   * open project could not be saved, so it is still open in `from`.
   */
  readonly outcome: "duplicated" | "switched" | "failed";
}

/** What {@link followProjectCollection} works with. */
export interface ProjectCollectionFollowing {
  /** The id of the project collection the app wants active now. */
  collectionId(): string;
  /** Call `listener` whenever that id may have changed. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Save the changes the app holds back for the open project. Called before the project is copied. */
  savePending(): Promise<void>;
  onChange(change: ProjectCollectionChange): void;
}

/**
 * Keep the active project collection of `projectManager`, which has been
 * initialized, on the one the app wants, from now on and as of now. From the
 * default collection the open project goes along and leaves a copy; between any
 * two others it is closed. Changes are followed one at a time, each to the
 * collection wanted when its turn comes. One that fails is tried again when the
 * app wants another collection, or another project or none is open. Returns the
 * function that ends the following.
 */
export function followProjectCollection(
  projectManager: Pick<
    ProjectManager,
    | "activeProject"
    | "activeProjectCollection"
    | "moveLeavingCopy"
    | "onActiveProjectChange"
    | "switchProjectCollection"
  >,
  { collectionId, subscribe, savePending, onChange }: ProjectCollectionFollowing
): () => void {
  let steps: Promise<void> = Promise.resolve();
  /** The collection followed to last, whether or not that succeeded. */
  let followed: string | undefined;
  let openProjectId = projectManager.activeProject?.manifest.id;

  const step = async (): Promise<void> => {
    const from = projectManager.activeProjectCollection!.projectCollectionId;
    const to = collectionId();
    if (to === followed) return;
    followed = to;
    if (from === to) return;
    try {
      let isDuplicated = false;
      if (from === DEFAULT_PROJECT_COLLECTION_ID) {
        await savePending();
        if (collectionId() !== to) return;
        isDuplicated = await projectManager.moveLeavingCopy(to);
      } else {
        await projectManager.switchProjectCollection(to);
      }
      onChange({ from, to, outcome: isDuplicated ? "duplicated" : "switched" });
    } catch (error) {
      logger.error("[app-host] following a change of project collection failed", error);
      onChange({ from, to, outcome: "failed" });
    }
  };

  const follow = (): void => {
    steps = steps.then(step);
  };
  const stopWatchingProject = projectManager.onActiveProjectChange((project) => {
    if (project?.manifest.id === openProjectId) return;
    openProjectId = project?.manifest.id;
    followed = undefined;
    follow();
  });
  follow();
  const unsubscribe = subscribe(follow);
  return () => {
    stopWatchingProject();
    unsubscribe();
  };
}
