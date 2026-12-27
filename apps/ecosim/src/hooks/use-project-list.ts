import type { ProjectManifest } from "@wendoo/app-host";
import { AppHostError } from "@wendoo/app-host";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";

/**
 * The projects of the project collection `projectCollectionId`, or undefined
 * until they have loaded for the first time. They load each time `isShown`
 * turns true and follow changes while it stays true. A collection that was
 * never created has none.
 */
export function useProjectList(
  projectCollectionId: string | undefined,
  isShown: boolean
): readonly ProjectManifest[] | undefined {
  const store = useEcosimEnvironment();
  const [loaded, setLoaded] = useState<{ readonly of: string; readonly projects: readonly ProjectManifest[] }>();
  useEffect(() => {
    if (!isShown || projectCollectionId === undefined) return;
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
        if (error instanceof AppHostError && error.code === "PROJECT_COLLECTION_NOT_FOUND") setProjects([]);
        else toast.error("Failed to load projects");
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [projectCollectionId, isShown, store]);
  return loaded?.of === projectCollectionId ? loaded?.projects : undefined;
}
