import { DEFAULT_PROJECT_COLLECTION_ID } from "@wendoo/app-host";
import type { Assistant } from "@wendoo/assistant-panel";
import { type ProjectCardItem, ProjectGroups } from "@wendoo/ui";
import { Settings } from "lucide-react";
import type { RefObject } from "react";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppControls, ToolbarButton } from "./components/AppControls";
import { HomeBand } from "./components/home/HomeBand";
import { SettingsDialog } from "./components/SettingsDialog";
import { WendooLogotype } from "./components/WendooLogo";
import { useEcosimEnvironment } from "./contexts/ecosim-environment";
import type { ProjectActions } from "./hooks/use-project-actions";
import { type ListedProject, useProjectList } from "./hooks/use-project-list";
import { pageIdentity } from "./services/page-identity";
import { exampleCardItems, shippedExamples } from "./services/shipped-examples";

const SHARED_TITLE = "On this computer";
const SHARED_NOTE = pageIdentity
  ? "Everyone who uses this browser sees these projects. Sign in to have projects of your own."
  : "Everyone who uses this browser sees these projects.";

const EXAMPLE_CARDS = exampleCardItems();

/** `projects` as their cards show them, or undefined until they have loaded. */
function cardItemsOf(projects: readonly ListedProject[] | undefined): ProjectCardItem[] | undefined {
  return projects?.map(({ manifest: { id, name, updatedAt }, picture }) => ({
    id,
    title: name,
    lastUsedAt: updatedAt,
    picture,
  }));
}

interface HomeViewProps {
  assistant: Assistant;
  projectActions: ProjectActions;
  /** Set to the element that takes the keyboard when the app comes to this view. */
  arrivalRef: RefObject<HTMLElement | null>;
}

/**
 * The home screen, while no project is open: what the app is over a live world,
 * the projects of whoever is signed in, the examples, and the shared projects.
 */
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
  const { isChanging, openProject, openCopy, createProject, openExample, importProject, deleteProject } =
    projectActions;
  const areProjectsLoaded = own !== undefined && (!isSignedIn || shared !== undefined);

  return (
    <div className="h-dvh scroll-pt-16 overflow-y-auto max-[22.5rem]:scroll-pt-20 bg-background text-foreground [scrollbar-gutter:stable]">
      <header className="sticky top-0 z-20 border-b border-border bg-background">
        <div className="mx-auto flex w-full max-w-[77.5rem] items-center gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex shrink-0 flex-col gap-1 max-[22.5rem]:w-min sm:flex-row sm:items-center sm:gap-4">
            {/* The area to tap grows around the link, so that the header keeps its height. */}
            <a
              href="https://wendoo.com"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="wendoo.com (opens in a new tab)"
              className="relative self-start rounded-sm outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background pointer-coarse:min-h-0 pointer-coarse:before:absolute pointer-coarse:before:-inset-x-1 pointer-coarse:before:-top-2 pointer-coarse:before:-bottom-4 sm:self-auto"
            >
              <WendooLogotype className="block h-5 w-auto sm:h-7" />
            </a>
            <h1
              ref={(element) => {
                arrivalRef.current = element;
              }}
              tabIndex={-1}
              className="text-[0.8125rem] font-semibold tracking-tight outline-none max-[22.5rem]:leading-tight sm:text-base"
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
        </div>
      </header>

      <main aria-label="Home">
        <HomeBand assistant={assistant} onCreate={createProject} isBusy={isChanging} isPageReady={areProjectsLoaded} />
        <div className="mx-auto w-full max-w-[77.5rem] space-y-12 px-4 pt-9 pb-14 sm:px-6 lg:pt-11">
          {areProjectsLoaded && (
            <ProjectGroups
              title={isSignedIn ? "Your projects" : SHARED_TITLE}
              note={isSignedIn ? undefined : SHARED_NOTE}
              projects={own}
              onOpen={openProject}
              onDelete={deleteProject}
              onCreate={createProject}
              createNote="Starts with a small working world"
              onImport={importProject}
              isBusy={isChanging}
              examples={{
                title: "Examples",
                note: "Opening one of these makes a copy in your projects.",
                examples: EXAMPLE_CARDS,
                onOpen: (id) => {
                  const example = shippedExamples.find((candidate) => candidate.id === id);
                  if (example) openExample(example);
                },
              }}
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
