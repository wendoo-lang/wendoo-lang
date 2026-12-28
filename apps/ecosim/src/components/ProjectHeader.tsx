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
import { ToolbarButton } from "@/components/AppControls";
import { LibrariesDialog } from "@/components/LibrariesDialog";
import { SettingsDialog } from "@/components/SettingsDialog";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";
import type { ProjectActions } from "@/hooks/use-project-actions";

interface ProjectHeaderProps {
  projectName: string;
  actions: ProjectActions;
  /** The app's assistant, whose providers are managed from Settings. */
  assistant: Assistant;
}

/**
 * The toolbar with Home, Settings and the project menu, and beside it the open project's name with its rename.
 * Below the `md` breakpoint Home and Settings are items of the menu.
 */
export function ProjectHeader({ projectName, actions, assistant }: ProjectHeaderProps) {
  const store = useEcosimEnvironment();
  const { chrome } = store;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isLibrariesOpen, setIsLibrariesOpen] = useState(false);
  /** Opens the dialog chosen in the menu, until the menu has closed. */
  const openChosenDialogRef = useRef<() => void>(undefined);
  const returnKeyboardFromSettings = () => {
    settingsButtonRef.current?.focus();
    // A hidden button does not take the keyboard. Settings was opened from the menu then.
    if (document.activeElement !== settingsButtonRef.current) menuButtonRef.current?.focus();
  };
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
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields, and these are buttons. */}
      <div
        role="group"
        aria-label="App and project"
        className="flex shrink-0 items-center gap-0.5 rounded-lg border border-border bg-background/80 p-px shadow-md backdrop-blur"
      >
        {chrome.showProjectManagement && (
          <ToolbarButton
            className="max-md:hidden"
            icon={House}
            title="Home"
            aria-label="Home"
            // Not `disabled`, which would drop the keyboard while the project closes. The action itself does nothing then.
            aria-disabled={actions.isChanging}
            onClick={actions.goHome}
          />
        )}
        {chrome.showSettings && (
          <ToolbarButton
            ref={settingsButtonRef}
            className="max-md:hidden"
            icon={Settings}
            title="Settings"
            aria-label="Open settings"
            aria-disabled={actions.isChanging}
            onClick={() => {
              if (!actions.isChanging) setIsSettingsOpen(true);
            }}
          />
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ToolbarButton ref={menuButtonRef} icon={Menu} title="Project menu" aria-label="Project menu" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            sideOffset={4}
            // The dialog opens once the menu is gone, so that the two never hold the keyboard and the pointer at once.
            onCloseAutoFocus={() => {
              openChosenDialogRef.current?.();
              openChosenDialogRef.current = undefined;
            }}
          >
            {(chrome.showProjectManagement || chrome.showSettings) && (
              <div className="md:hidden">
                {chrome.showProjectManagement && (
                  <DropdownMenuItem disabled={actions.isChanging} onSelect={actions.goHome}>
                    <House className="w-4 h-4 mr-2" />
                    Home
                  </DropdownMenuItem>
                )}
                {chrome.showSettings && (
                  <DropdownMenuItem
                    disabled={actions.isChanging}
                    onSelect={() => {
                      openChosenDialogRef.current = () => setIsSettingsOpen(true);
                    }}
                  >
                    <Settings className="w-4 h-4 mr-2" />
                    Settings
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
              </div>
            )}
            <DropdownMenuItem
              disabled={actions.isChanging}
              onSelect={() => {
                openChosenDialogRef.current = () => setIsLibrariesOpen(true);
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
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <LibrariesDialog
        isOpen={isLibrariesOpen}
        onOpenChange={setIsLibrariesOpen}
        onReturnKeyboard={() => menuButtonRef.current?.focus()}
      />
      {chrome.showSettings && (
        <SettingsDialog
          open={isSettingsOpen}
          onOpenChange={setIsSettingsOpen}
          onReturnKeyboard={returnKeyboardFromSettings}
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
            className="h-8 pointer-coarse:h-12 w-48 min-w-24 bg-background/90 backdrop-blur border-border text-sm"
            autoFocus
          />
          <button
            type="button"
            className="flex items-center justify-center w-8 h-8 pointer-coarse:h-12 rounded-lg bg-background/80 backdrop-blur border border-border shadow-md hover:bg-background/90"
            onMouseDown={(e) => {
              e.preventDefault();
              commitProjectRename();
            }}
            title="Save name"
            aria-label="Save name"
          >
            <Check className="w-4 h-4" />
          </button>
          <button
            type="button"
            className="flex items-center justify-center w-8 h-8 pointer-coarse:h-12 rounded-lg bg-background/80 backdrop-blur border border-border shadow-md hover:bg-background/90"
            onMouseDown={(e) => {
              e.preventDefault();
              cancelProjectRename();
            }}
            title="Cancel rename"
            aria-label="Cancel rename"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={startEditingProject}
          className="flex h-8 pointer-coarse:h-12 min-w-32 max-w-64 items-center gap-1.5 rounded-lg border border-border bg-background/80 px-3 text-sm font-medium shadow-md backdrop-blur hover:bg-background/90"
          aria-label="Rename project"
        >
          <span className="truncate">{projectName}</span>
          <Pencil className="w-3 h-3 shrink-0 opacity-60" />
        </button>
      )}
    </div>
  );
}
