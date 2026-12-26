import type { ProjectManifest } from "@wendoo/app-host";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";

/**
 * The projects of the project collection `projectCollectionId`, or undefined
 * until they have loaded for the first time. They load each time `isShown`
 * turns true and follow changes while it stays true.
 */
export function useProjectList(
  projectCollectionId: string | undefined,
  isShown: boolean
): readonly ProjectManifest[] | undefined {
  const store = useEcosimEnvironment();
  const [projects, setProjects] = useState<readonly ProjectManifest[] | undefined>();
  useEffect(() => {
    if (!isShown || projectCollectionId === undefined) return;
    let active = true;
    let unsubscribe = () => {};
    store.projectManager.watchProjectListForCollection(projectCollectionId, setProjects).then(
      (subscription) => {
        if (!active) {
          subscription.unsubscribe();
          return;
        }
        unsubscribe = subscription.unsubscribe;
        setProjects(subscription.initial);
      },
      () => {
        if (active) toast.error("Failed to load projects");
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [projectCollectionId, isShown, store]);
  return projects;
}
