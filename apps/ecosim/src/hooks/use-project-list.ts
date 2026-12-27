import type { ProjectManifest } from "@wendoo/app-host";
import { AppHostError } from "@wendoo/app-host";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";

/**
 * The projects of the project collection `projectCollectionId`, followed as they
 * change; undefined until they have loaded, and while no id is given. A
 * collection that was never created has none, and so has one that cannot be
 * read, of which the person is told.
 */
export function useProjectList(projectCollectionId: string | undefined): readonly ProjectManifest[] | undefined {
  const store = useEcosimEnvironment();
  const [loaded, setLoaded] = useState<{ readonly of: string; readonly projects: readonly ProjectManifest[] }>();
  useEffect(() => {
    if (projectCollectionId === undefined) return;
    let active = true;
    let unsubscribe = () => {};
    const setProjects = (projects: readonly ProjectManifest[]) => setLoaded({ of: projectCollectionId, projects });
    store.projectManager.watchProjectListForCollection(projectCollectionId, setProjects).then(
      (subscription) => {
        if (!active) {
          subscription.unsubscribe();
          return;
        }
        unsubscribe = subscription.unsubscribe;
        setProjects(subscription.initial);
      },
      (error: unknown) => {
        if (!active) return;
        setProjects([]);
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
