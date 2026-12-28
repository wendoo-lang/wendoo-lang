import { AppHostError } from "@wendoo/app-host";
import { downloadTextFile, pickFile } from "@wendoo/ui";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";
import type { ShippedExample } from "@/services/shipped-examples";

/** What a person does with projects, on the home screen and in the open project's header. */
export interface ProjectActions {
  /** Whether a project is being opened or closed. Until it is done, asking for another change does nothing. */
  readonly isChanging: boolean;
  openProject(id: string): void;
  /** Copy the shared project `id`, named `name`, into the person's own projects and open the copy. */
  openCopy(id: string, name: string): void;
  createProject(): void;
  /** Copy the shipped example `example` into the active projects and open the copy. */
  openExample(example: ShippedExample): void;
  /** Have the person choose a file, and open the project it holds. */
  importProject(): void;
  exportProject(): void;
  deleteProject(id: string): void;
  /** Save and close the open project, which leads to the home screen. */
  goHome(): void;
}

/** Runs `work` unless a change of project it began before is still under way, and reports its failure. */
type RunChange = (work: () => Promise<void>, failureText: (error: unknown) => string) => Promise<void>;

/** The actions over the page's store. Use it once, above both views, so that one change is made at a time. */
export function useProjectActions(): ProjectActions {
  const store = useEcosimEnvironment();
  const [isChanging, setIsChanging] = useState(false);
  const isChangingRef = useRef(false);
  const actions = useMemo(
    () =>
      createActions(store, async (work, failureText) => {
        if (isChangingRef.current) return;
        isChangingRef.current = true;
        setIsChanging(true);
        try {
          await work();
        } catch (error) {
          toast.error(failureText(error));
        }
        isChangingRef.current = false;
        setIsChanging(false);
      }),
    [store]
  );
  return useMemo(() => ({ ...actions, isChanging }), [actions, isChanging]);
}

function openFailureText(error: unknown): string {
  return error instanceof AppHostError && error.code === "PROJECT_ALREADY_OPEN_IN_ANOTHER_TAB"
    ? "This project is already open in another tab"
    : "Failed to open project";
}

function createActions(store: EcosimEnvironmentStore, runChange: RunChange): Omit<ProjectActions, "isChanging"> {
  const openChosen = (open: () => Promise<void>): void => {
    void runChange(async () => {
      await open();
      store.track("project.select");
    }, openFailureText);
  };

  return {
    openProject: (id) => openChosen(() => store.switchProject(id)),
    openCopy: (id, name) => openChosen(() => store.openCopyOfProject(id, name)),
    createProject: () =>
      void runChange(
        async () => {
          await store.createProject();
          store.track("project.new");
        },
        () => "Failed to create project"
      ),
    openExample: (example) =>
      void runChange(
        async () => {
          await store.openCopyOfExample(example);
          store.track("project.example", { example: example.id });
        },
        () => "Failed to open example"
      ),
    importProject: () =>
      void pickFile(".wendoo,.json").then((file) => {
        if (!file) return;
        return runChange(
          () => importFrom(store, file),
          (error) => (error instanceof Error ? error.message : "Failed to import project")
        );
      }),
    exportProject: () =>
      void exportOpenProject(store).catch(() => {
        toast.error("Failed to export project");
      }),
    deleteProject: (id) =>
      void store.deleteProject(id).then(
        () => store.track("project.delete"),
        () => toast.error("Failed to delete project")
      ),
    goHome: () =>
      void runChange(
        () => store.closeProject(),
        () => "This project could not be saved, so it is still open"
      ),
  };
}

async function importFrom(store: EcosimEnvironmentStore, file: File): Promise<void> {
  const { success, projectId, diagnostics } = await store.importProject(file);
  if (!success || !projectId) {
    toast.error(diagnostics.find(({ severity }) => severity === "error")?.message ?? "Import failed");
    return;
  }
  await store.switchProject(projectId);
  store.track("project.import");

  const warnings = diagnostics.filter(({ severity }) => severity === "warning");
  if (warnings.length > 0) {
    toast.warning(`Imported with ${warnings.length} warning(s)`, {
      description: warnings.map(({ message }) => message).join("\n"),
    });
  } else {
    toast.success("Project imported successfully");
  }
}

async function exportOpenProject(store: EcosimEnvironmentStore): Promise<void> {
  const unstable = await store.host.collectUnstableProjectDependencies();
  if (unstable.length > 0) {
    const detail = unstable.map((dependency) => `${dependency.coordinate} (${dependency.code})`).join(", ");
    const proceed = window.confirm(
      `This project depends on libraries that are not stable for consumers: ${detail}. ` +
        "The exported project may not work, or may not keep working, for anyone else. Export anyway?"
    );
    if (!proceed) {
      return;
    }
  }
  const json = await store.exportProject();
  const safeName =
    (store.activeProjectManifest?.name ?? "project")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "project";
  downloadTextFile(json, `${safeName}.wendoo`);
  store.track("project.export");
}
