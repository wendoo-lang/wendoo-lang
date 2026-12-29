import type { Assistant, EditedBrainWorkspaces } from "@wendoo/assistant-panel";
import { AssistantPanel, brainPlacesOf, brainSurfaceOf } from "@wendoo/assistant-panel";
import { DocMarkdown } from "@wendoo/docs";
import { useEditedBrain, useOptionalBrainEditorConfig } from "@wendoo/ui";
import { useEffect, useMemo } from "react";

/** What the side region's tenant is given by the app that put it there. */
export interface AssistantSidePanelProps {
  /** The entity's name to show while the editor stands no working copy of it yet. */
  fallbackName: string;
  /** The workspaces a turn's tool calls run against. */
  workspaces: EditedBrainWorkspaces;
  /** The assistant the region holds, and the person's way to its providers. */
  assistant: Assistant;
  /**
   * How many times the person themselves opened the region. Each new count
   * lands the keyboard in the intent box. Absent while the region stands as the
   * editor opened it, which lands the keyboard nowhere.
   */
  opensByPerson?: number | undefined;
  /** How many of those opens were made by touch, which land the keyboard on the region instead. */
  opensByTouch?: number | undefined;
}

/**
 * The assistant's panel as this app mounts it: it stands the brain the editor is
 * editing as the one an assistant turn may reach, and shows that brain's
 * conversation.
 */
export function AssistantSidePanel({
  fallbackName,
  workspaces,
  assistant,
  opensByPerson,
  opensByTouch,
}: AssistantSidePanelProps) {
  const edited = useEditedBrain();
  const editorConfig = useOptionalBrainEditorConfig();
  const brainSurface = useMemo(() => brainSurfaceOf(editorConfig, edited?.brainDef.catalog()), [editorConfig, edited]);
  const brainPlaces = useMemo(() => brainPlacesOf(edited, workspaces), [edited, workspaces]);

  useEffect(() => {
    workspaces.setEditedBrain(edited);
    return () => workspaces.setEditedBrain(undefined);
  }, [edited, workspaces]);

  return (
    <AssistantPanel
      assistant={assistant}
      brainId={edited?.brainDef.id()}
      renderGuide={(markdown) => <DocMarkdown>{markdown}</DocMarkdown>}
      name={edited?.brainDef.name() ?? fallbackName}
      onLeaveIntent={edited?.takeKeyboard}
      opensByPerson={opensByPerson}
      opensByTouch={opensByTouch}
      brainSurface={brainSurface}
      brainPlaces={brainPlaces}
      libraryOffers={workspaces.libraryOffers}
      signOutHindrance="To sign out, close the brain editor first."
    />
  );
}
