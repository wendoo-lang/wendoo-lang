import type { ProjectManifest } from "@wendoo/app-host";
import { DEFAULT_PROJECT_COLLECTION_ID } from "@wendoo/app-host";
import type { Assistant } from "@wendoo/assistant-panel";
import { type ProjectCardItem, ProjectGroups } from "@wendoo/ui";
import { Settings } from "lucide-react";
import type { RefObject } from "react";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppControls, ToolbarButton } from "./components/AppControls";
import { SettingsDialog } from "./components/SettingsDialog";
import { WendooLogotype } from "./components/WendooLogo";
import { useEcosimEnvironment } from "./contexts/ecosim-environment";
import type { ProjectActions } from "./hooks/use-project-actions";
import { useProjectList } from "./hooks/use-project-list";
import { pageIdentity } from "./services/page-identity";

const SHARED_TITLE = "On this computer";
const SHARED_NOTE = pageIdentity
  ? "Everyone who uses this browser sees these projects. Sign in to have projects of your own."
  : "Everyone who uses this browser sees these projects.";

/** `projects` as their cards show them, or undefined until they have loaded. */
function cardItemsOf(projects: readonly ProjectManifest[] | undefined): ProjectCardItem[] | undefined {
  return projects?.map(({ id, name, updatedAt }) => ({ id, title: name, lastUsedAt: updatedAt }));
}

interface HomeViewProps {
  assistant: Assistant;
  projectActions: ProjectActions;
  /** Set to the element that takes the keyboard when the app comes to this view. */
  arrivalRef: RefObject<HTMLElement | null>;
}

/** The home screen: the projects of whoever is signed in, and the shared ones, while no project is open. */
export function HomeView({ assistant, projectActions, arrivalRef }: HomeViewProps) {
  const store = useEcosimEnvironment();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const collectionId = useSyncExternalStore(store.subscribeToHomeCollection, store.getHomeCollectionId);
  const isSignedIn = collectionId !== undefined && collectionId !== DEFAULT_PROJECT_COLLECTION_ID;
  const ownProjects = useProjectList(collectionId);
  const sharedProjects = useProjectList(isSignedIn ? DEFAULT_PROJECT_COLLECTION_ID : undefined);
  const own = useMemo(() => cardItemsOf(ownProjects), [ownProjects]);
  const shared = useMemo(() => cardItemsOf(sharedProjects), [sharedProjects]);
  const { isChanging, openProject, openCopy, createProject, importProject, deleteProject } = projectActions;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <header className="flex shrink-0 items-center gap-3 border-b border-border px-3 py-2 sm:px-6">
        <div className="flex shrink-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
          <WendooLogotype className="h-5 w-auto self-start sm:h-7 sm:self-auto" />
          <h1
            ref={(element) => {
              arrivalRef.current = element;
            }}
            tabIndex={-1}
            className="text-xs font-semibold tracking-tight outline-none sm:text-base"
          >
            Ecosystem Simulator
          </h1>
        </div>
        <div className="ml-auto flex w-64 min-w-0 items-center justify-end gap-1">
          <AppControls profileAlign="end" />
          <ToolbarButton
            ref={settingsButtonRef}
            icon={Settings}
            title="Settings"
            aria-label="Open settings"
            onClick={() => setIsSettingsOpen(true)}
          />
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto" aria-label="Projects">
        <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
          {own && (!isSignedIn || shared) && (
            <ProjectGroups
              title={isSignedIn ? "Your projects" : SHARED_TITLE}
              note={isSignedIn ? undefined : SHARED_NOTE}
              projects={own}
              onOpen={openProject}
              onDelete={deleteProject}
              onCreate={createProject}
              onImport={importProject}
              isBusy={isChanging}
              copySource={
                shared && {
                  title: SHARED_TITLE,
                  note: "Opening one of these makes a copy in your projects. The original stays here.",
                  projects: shared,
                  onCopy: (id) => {
                    const source = shared.find((project) => project.id === id);
                    if (source) openCopy(id, source.title);
                  },
                }
              }
            />
          )}
        </div>
      </main>
      <output className="pointer-events-none fixed inset-x-0 bottom-6 flex justify-center text-sm">
        {isChanging && (
          <span className="rounded-lg border border-border bg-popover px-4 py-2 shadow-md">Opening project...</span>
        )}
      </output>

      <SettingsDialog
        open={isSettingsOpen}
        onOpenChange={setIsSettingsOpen}
        onReturnKeyboard={() => settingsButtonRef.current?.focus()}
        assistant={assistant}
      />
    </div>
  );
}
