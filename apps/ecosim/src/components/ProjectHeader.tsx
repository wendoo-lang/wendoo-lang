import type { Assistant } from "@wendoo/assistant-panel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
} from "@wendoo/ui";
import { Blocks, Check, Download, House, Menu, Pencil, Settings, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { LibrariesDialog } from "@/components/LibrariesDialog";
import { SettingsDialog } from "@/components/SettingsDialog";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";
import type { ProjectActions } from "@/hooks/use-project-actions";

/** A dialog the project menu opens. */
type MenuDialog = "libraries" | "settings";

interface ProjectHeaderProps {
  projectName: string;
  actions: ProjectActions;
  /** The app's assistant, whose providers are managed from Settings. */
  assistant: Assistant;
}

/** The way home, the project menu with the dialogs it opens, and the open project's name with its rename. */
export function ProjectHeader({ projectName, actions, assistant }: ProjectHeaderProps) {
  const store = useEcosimEnvironment();
  const { chrome } = store;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const [openDialog, setOpenDialog] = useState<MenuDialog>();
  /** The dialog chosen in the menu, until the menu has closed. */
  const chosenDialogRef = useRef<MenuDialog>(undefined);
  const closeDialog = () => setOpenDialog(undefined);
  const returnKeyboard = () => menuButtonRef.current?.focus();
  const [isEditingProject, setIsEditingProject] = useState(false);
  const [projectNameValue, setProjectNameValue] = useState("");
  const projectInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditingProject) {
      projectInputRef.current?.select();
    }
  }, [isEditingProject]);

  const startEditingProject = useCallback(() => {
    setProjectNameValue(projectName);
    setIsEditingProject(true);
  }, [projectName]);

  const commitProjectRename = useCallback(() => {
    const trimmed = projectNameValue.trim();
    if (trimmed && trimmed !== projectName) {
      store.updateProjectMetadata({ name: trimmed }).catch(() => setProjectNameValue(projectName));
    }
    setIsEditingProject(false);
  }, [projectNameValue, projectName, store]);

  const cancelProjectRename = useCallback(() => {
    setIsEditingProject(false);
  }, []);

  const handleProjectKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        commitProjectRename();
      } else if (e.key === "Escape") {
        cancelProjectRename();
      }
    },
    [commitProjectRename, cancelProjectRename]
  );

  return (
    <div className="absolute top-3 left-3 right-16 z-40 flex min-w-0 items-center gap-1 md:right-auto md:max-w-[calc(100%-24rem)]">
      {chrome.showProjectManagement && (
        <button
          type="button"
          className="flex shrink-0 items-center justify-center w-8 h-8 rounded-lg bg-background/80 backdrop-blur border border-border shadow-md hover:bg-background/90 aria-disabled:cursor-default aria-disabled:opacity-50"
          title="Home"
          aria-label="Home"
          // Not `disabled`, which would drop the keyboard while the project closes. The action itself does nothing then.
          aria-disabled={actions.isChanging}
          onClick={actions.goHome}
        >
          <House className="w-4 h-4" aria-hidden="true" />
        </button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            ref={menuButtonRef}
            type="button"
            className="flex shrink-0 items-center justify-center w-8 h-8 rounded-lg bg-background/80 backdrop-blur border border-border shadow-md hover:bg-background/90"
            aria-label="Project menu"
          >
            <Menu className="w-4 h-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={4}
          // The dialog opens once the menu is gone, so that the two never hold the keyboard and the pointer at once.
          onCloseAutoFocus={() => {
            setOpenDialog(chosenDialogRef.current);
            chosenDialogRef.current = undefined;
          }}
        >
          <DropdownMenuItem
            disabled={actions.isChanging}
            onSelect={() => {
              chosenDialogRef.current = "libraries";
            }}
          >
            <Blocks className="w-4 h-4 mr-2" />
            Libraries
          </DropdownMenuItem>
          {chrome.showProjectManagement && (
            <DropdownMenuItem disabled={actions.isChanging} onSelect={actions.exportProject}>
              <Download className="w-4 h-4 mr-2" />
              Export Project
            </DropdownMenuItem>
          )}
          {chrome.showSettings && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={actions.isChanging}
                onSelect={() => {
                  chosenDialogRef.current = "settings";
                }}
              >
                <Settings className="w-4 h-4 mr-2" />
                Settings
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <LibrariesDialog
        isOpen={openDialog === "libraries"}
        onOpenChange={closeDialog}
        onReturnKeyboard={returnKeyboard}
      />
      {chrome.showSettings && (
        <SettingsDialog
          open={openDialog === "settings"}
          onOpenChange={closeDialog}
          onReturnKeyboard={returnKeyboard}
          assistant={assistant}
        />
      )}

      {isEditingProject ? (
        <div className="flex min-w-0 items-center gap-1">
          <Input
            ref={projectInputRef}
            value={projectNameValue}
            onChange={(e) => setProjectNameValue(e.target.value)}
            onBlur={commitProjectRename}
            onKeyDown={handleProjectKeyDown}
            className="h-8 w-48 min-w-32 bg-background/90 backdrop-blur border-border text-sm"
            autoFocus
          />
          <button
            type="button"
            className="flex items-center justify-center w-8 h-8 rounded-lg bg-background/80 backdrop-blur border border-border shadow-md hover:bg-background/90"
            onMouseDown={(e) => {
              e.preventDefault();
              commitProjectRename();
            }}
            aria-label="Save name"
          >
            <Check className="w-4 h-4" />
          </button>
          <button
            type="button"
            className="flex items-center justify-center w-8 h-8 rounded-lg bg-background/80 backdrop-blur border border-border shadow-md hover:bg-background/90"
            onMouseDown={(e) => {
              e.preventDefault();
              cancelProjectRename();
            }}
            aria-label="Cancel rename"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={startEditingProject}
          className="flex h-8 min-w-32 max-w-64 items-center gap-1.5 rounded-lg border border-border bg-background/80 px-3 text-sm font-medium shadow-md backdrop-blur hover:bg-background/90"
          aria-label="Rename project"
        >
          <span className="truncate">{projectName}</span>
          <Pencil className="w-3 h-3 shrink-0 opacity-60" />
        </button>
      )}
    </div>
  );
}
