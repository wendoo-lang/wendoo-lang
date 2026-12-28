import type { ProjectManifest } from "@wendoo/app-host";
import { AppHostError } from "@wendoo/app-host";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";

/** A project of a list, and the picture stored with it. */
export interface ListedProject {
  readonly manifest: ProjectManifest;
  /** A data URL, or undefined when the project has no picture. */
  readonly picture: string | undefined;
}

/**
 * The projects of the project collection `projectCollectionId` with their
 * pictures, followed as the list changes; undefined until they have loaded, and while no id is given. A
 * collection that was never created has none, and so has one that cannot be
 * read, of which the person is told.
 */
export function useProjectList(projectCollectionId: string | undefined): readonly ListedProject[] | undefined {
  const store = useEcosimEnvironment();
  const [loaded, setLoaded] = useState<{ readonly of: string; readonly projects: readonly ListedProject[] }>();
  useEffect(() => {
    if (projectCollectionId === undefined) return;
    let active = true;
    let unsubscribe = () => {};
    let latest: readonly ProjectManifest[] | undefined;
    const setProjects = async (manifests: readonly ProjectManifest[]): Promise<void> => {
      latest = manifests;
      const projects = await Promise.all(
        manifests.map(async (manifest) => ({ manifest, picture: await store.loadProjectPicture(manifest.id) }))
      );
      if (active && latest === manifests) setLoaded({ of: projectCollectionId, projects });
    };
    store.projectManager.watchProjectListForCollection(projectCollectionId, setProjects).then(
      (subscription) => {
        if (!active) {
          subscription.unsubscribe();
          return;
        }
        unsubscribe = subscription.unsubscribe;
        void setProjects(subscription.initial);
      },
      (error: unknown) => {
        if (!active) return;
        void setProjects([]);
        if (!(error instanceof AppHostError && error.code === "PROJECT_COLLECTION_NOT_FOUND")) {
          toast.error("Failed to load projects");
        }
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [projectCollectionId, store]);
  return loaded?.of === projectCollectionId ? loaded?.projects : undefined;
}
