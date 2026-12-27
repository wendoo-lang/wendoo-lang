import type { ProjectCollectionChange } from "@wendoo/app-host";
import { DEFAULT_PROJECT_COLLECTION_ID } from "@wendoo/app-host";
import { useEffect } from "react";
import { toast } from "sonner";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";

/** Tell the person what became of the open project when they did not ask for it by name. Use it once. */
export function useProjectNotices(): void {
  const store = useEcosimEnvironment();
  useEffect(() => {
    const unsubUnloading = store.onProjectUnloading((reason) => {
      if (reason === "deleted") {
        toast.info("Your project was deleted in another tab", { description: store.activeProjectManifest?.name });
      }
    });
    const unsubCollection = store.onProjectCollectionChange((change) => {
      noticeOfCollectionChange(change, store.activeProjectManifest?.name);
    });
    const unsubPersistenceError = store.projectManager.onProjectPersistenceError(() => {
      toast.error("Autosave failed");
    });
    return () => {
      unsubUnloading();
      unsubCollection();
      unsubPersistenceError();
    };
  }, [store]);
}

/** Tell what a change of who is signed in did. `openName` names the project that is open after it. */
function noticeOfCollectionChange({ from, to, outcome }: ProjectCollectionChange, openName: string | undefined): void {
  const isSigningIn = from === DEFAULT_PROJECT_COLLECTION_ID;
  switch (outcome) {
    case "duplicated":
      toast.success('A copy of this project is now in "Your projects"', {
        description: `${openName} also stays with the projects on this computer.`,
      });
      return;
    case "switched":
      if (to === DEFAULT_PROJECT_COLLECTION_ID) {
        toast.info("You are signed out", { description: "Your projects are here again when you sign in." });
      } else if (!isSigningIn) {
        toast.info("Your own projects are shown now");
      }
      return;
    case "failed":
      if (openName === undefined) {
        toast.error("The projects could not be opened", { description: "Reload the page to try again." });
      } else if (isSigningIn) {
        toast.error('This project could not be saved, so it is not in "Your projects" yet', {
          description: `${openName} is still open. Your own projects show when it closes or when you reload the page.`,
        });
      } else {
        toast.error("This project could not be saved, so it is still open", {
          description: `Reloading the page closes ${openName}, without the changes that were not saved.`,
        });
      }
  }
}
