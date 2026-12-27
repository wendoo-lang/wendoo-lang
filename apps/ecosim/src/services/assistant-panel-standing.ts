/** Where the assistant's panel stands in the brain editor. Start from {@link initialPanelStanding}. */
export interface AssistantPanelStanding {
  /** Whether the current opening of the editor stands the panel open for a brain with no entry in `leftByBrain`. */
  readonly opensByDefault: boolean;
  /** How the person left the panel, open or closed, by the id of each brain they opened or closed it for. */
  readonly leftByBrain: Readonly<Record<string, boolean>>;
  /** Whether the panel stands open while the editor holds no brain. */
  readonly isOpenForNoBrain: boolean;
  /** How many times the person opened the panel for the brain the editor holds; absent while they have not. */
  readonly opensByPerson: number | undefined;
}

/** The standing before the editor is first opened. */
export const initialPanelStanding: AssistantPanelStanding = {
  opensByDefault: false,
  leftByBrain: {},
  isOpenForNoBrain: false,
  opensByPerson: undefined,
};

/** Whether the panel stands open for the brain `brainId`, or for none when it is absent. */
export function isPanelOpen(standing: AssistantPanelStanding, brainId: string | undefined): boolean {
  if (brainId === undefined) return standing.isOpenForNoBrain;
  return standing.leftByBrain[brainId] ?? standing.opensByDefault;
}

/** The standing as the editor opens, given whether a provider is in use at that moment. */
export function panelAtEditorOpening(
  standing: AssistantPanelStanding,
  isProviderInUse: boolean
): AssistantPanelStanding {
  return { ...standing, opensByDefault: isProviderInUse, opensByPerson: undefined };
}

/** The standing once the person has opened or closed the panel for the brain `brainId`, or for none when it is absent. */
export function panelToggledByPerson(
  standing: AssistantPanelStanding,
  brainId: string | undefined
): AssistantPanelStanding {
  const isOpen = !isPanelOpen(standing, brainId);
  const opensByPerson = isOpen ? (standing.opensByPerson ?? 0) + 1 : standing.opensByPerson;
  if (brainId === undefined) return { ...standing, isOpenForNoBrain: isOpen, opensByPerson };
  return { ...standing, leftByBrain: { ...standing.leftByBrain, [brainId]: isOpen }, opensByPerson };
}

/** The standing once the editor holds another brain, or none. */
export function panelAtBrainChange(standing: AssistantPanelStanding): AssistantPanelStanding {
  return standing.opensByPerson === undefined ? standing : { ...standing, opensByPerson: undefined };
}
