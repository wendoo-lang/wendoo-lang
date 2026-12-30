import type { Assistant, EditedBrainWorkspaces } from "@wendoo/assistant-panel";
import { AssistantPanel, brainPlacesOf, brainSurfaceOf } from "@wendoo/assistant-panel";
import { DocMarkdown } from "@wendoo/docs";
import { useEditedBrain, useOptionalBrainEditorConfig } from "@wendoo/ui";
import { useMemo } from "react";

/** What the assistant's panel is given by the view that stands it. */
export interface AssistantSidePanelProps {
  /** The creature whose brain is open, which the panel names in place of the brain. */
  creatureName: string;
  /** The workspaces a turn's tool calls run against. */
  workspaces: EditedBrainWorkspaces;
  /** The assistant the panel holds, and the person's way to its providers. */
  assistant: Assistant;
  /**
   * How many times the person themselves opened the panel. Each new count
   * lands the keyboard in the intent box. Absent while the panel stands as the
   * editor opened it, which lands the keyboard nowhere.
   */
  opensByPerson?: number | undefined;
  /** How many of those opens were made by touch, which land the keyboard on the panel instead. */
  opensByTouch?: number | undefined;
  /** Called as the person leaves the intent box with Escape, in place of handing the keyboard to the rules. */
  onLeaveIntent?: (() => boolean) | undefined;
}

/**
 * The assistant's panel as this app mounts it, in the brain editor or in the
 * dashboard: the conversation about the brain of the `EditedBrainProvider` around
 * it. The view that stands it hands `workspaces` that brain.
 */
export function AssistantSidePanel({
  creatureName,
  workspaces,
  assistant,
  opensByPerson,
  opensByTouch,
  onLeaveIntent,
}: AssistantSidePanelProps) {
  const edited = useEditedBrain();
  const editorConfig = useOptionalBrainEditorConfig();
  const brainSurface = useMemo(() => brainSurfaceOf(editorConfig, edited?.brainDef.catalog()), [editorConfig, edited]);
  const brainPlaces = useMemo(() => brainPlacesOf(edited, workspaces), [edited, workspaces]);

  return (
    <AssistantPanel
      assistant={assistant}
      brainId={edited?.brainDef.id()}
      renderGuide={(markdown) => <DocMarkdown>{markdown}</DocMarkdown>}
      name={creatureName}
      onLeaveIntent={onLeaveIntent ?? edited?.takeKeyboard}
      opensByPerson={opensByPerson}
      opensByTouch={opensByTouch}
      brainSurface={brainSurface}
      brainPlaces={brainPlaces}
      libraryOffers={workspaces.libraryOffers}
      signOutHindrance="To sign out, close the brain editor first."
    />
  );
}
