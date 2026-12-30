/** Names the brain `brainId` of the project `projectId`. A copy of a project holds brains with the same ids. */
export function brainKeyOf(projectId: string, brainId: string): string {
  return `${projectId}:${brainId}`;
}

/** Where the assistant's panel stands in the brain editor. Start from {@link initialPanelStanding}. */
export interface AssistantPanelStanding {
  /** Whether the current opening of the editor stands the panel open for a brain with no entry in `leftByBrain`. */
  readonly opensByDefault: boolean;
  /** How the person left the panel, open or closed, by the {@link brainKeyOf} each brain they opened or closed it for. */
  readonly leftByBrain: Readonly<Record<string, boolean>>;
  /** Whether the panel stands open while the editor holds no brain. */
  readonly isOpenForNoBrain: boolean;
  /** How many times the person opened the panel for the brain the editor holds; absent while they have not. */
  readonly opensByPerson: number | undefined;
  /** How many of those opens were made by touch. */
  readonly opensByTouch: number;
}

/** The standing before the editor is first opened. */
export const initialPanelStanding: AssistantPanelStanding = {
  opensByDefault: false,
  leftByBrain: {},
  isOpenForNoBrain: false,
  opensByPerson: undefined,
  opensByTouch: 0,
};

/** Whether the panel stands open for the brain `brainKey` names, or for none when it is absent. */
export function isPanelOpen(standing: AssistantPanelStanding, brainKey: string | undefined): boolean {
  if (brainKey === undefined) return standing.isOpenForNoBrain;
  return standing.leftByBrain[brainKey] ?? standing.opensByDefault;
}

/** The standing as the editor opens, given whether a provider is in use at that moment. */
export function panelAtEditorOpening(
  standing: AssistantPanelStanding,
  isProviderInUse: boolean
): AssistantPanelStanding {
  return { ...standing, opensByDefault: isProviderInUse, opensByPerson: undefined, opensByTouch: 0 };
}

/** Whether the panel stands open for the brain `brainKey` names without the person having opened it. */
export function isPanelOpenByDefault(standing: AssistantPanelStanding, brainKey: string | undefined): boolean {
  return brainKey !== undefined && standing.leftByBrain[brainKey] === undefined && standing.opensByDefault;
}

/**
 * The standing once the person has opened or closed the panel for the brain
 * `brainKey` names, or for none when it is absent, by touch where `isByTouch`
 * says so. Opening one that is open by default counts as an open.
 */
export function panelSetByPerson(
  standing: AssistantPanelStanding,
  brainKey: string | undefined,
  isOpen: boolean,
  isByTouch = false
): AssistantPanelStanding {
  const opensByPerson = isOpen ? (standing.opensByPerson ?? 0) + 1 : standing.opensByPerson;
  const opensByTouch = standing.opensByTouch + (isOpen && isByTouch ? 1 : 0);
  const counted = { ...standing, opensByPerson, opensByTouch };
  if (brainKey === undefined) return { ...counted, isOpenForNoBrain: isOpen };
  return { ...counted, leftByBrain: { ...standing.leftByBrain, [brainKey]: isOpen } };
}

/** The standing once the editor holds another brain, or none. */
export function panelAtBrainChange(standing: AssistantPanelStanding): AssistantPanelStanding {
  return standing.opensByPerson === undefined ? standing : { ...standing, opensByPerson: undefined, opensByTouch: 0 };
}

/**
 * The standing as the open editor turns from the brain `from` names to the one
 * `to` names, which leaves the panel open or closed as it is: the one turned to
 * takes over how the person left it for the other.
 */
export function panelAtBrainTurn(standing: AssistantPanelStanding, from: string, to: string): AssistantPanelStanding {
  const { [to]: _, ...others } = standing.leftByBrain;
  const left = standing.leftByBrain[from];
  return { ...standing, leftByBrain: left === undefined ? others : { ...others, [to]: left } };
}
