import { BrainCommandHistory } from "@wendoo/core/brain/model";
import { createContext, useContext, useMemo, useState } from "react";
import { MarkedRuleSteps } from "./marked-rule-steps";

/** The rule the rule bar acts on, which is the one the arrow keys move. */
export interface MarkedRuleController {
  /** Id of the marked rule, or undefined while none is marked. */
  readonly ruleId: string | undefined;
  /** The steps the marked rule has taken. */
  readonly steps: MarkedRuleSteps;
  /** Marks the rule `ruleId`, in place of whichever was marked. Its steps start anew. */
  mark(ruleId: string): void;
  /** Lets the marked rule go where it stands, keeping its steps. */
  letGo(): void;
}

const noopController: MarkedRuleController = {
  ruleId: undefined,
  steps: new MarkedRuleSteps(new BrainCommandHistory()),
  mark: () => {},
  letGo: () => {},
};

const MarkedRuleContext = createContext<MarkedRuleController>(noopController);

/** Provider for a {@link MarkedRuleController}. Defaults to a no-op controller when omitted. */
export const MarkedRuleProvider = MarkedRuleContext.Provider;

/** Read the current {@link MarkedRuleController} from context. */
export function useMarkedRule(): MarkedRuleController {
  return useContext(MarkedRuleContext);
}

/**
 * Build the marked-rule state of an editor recording on `commandHistory`, shared
 * via {@link MarkedRuleProvider}. `mark` and `letGo` are stable for as long as the
 * history is.
 */
export function useMarkedRuleState(commandHistory: BrainCommandHistory): MarkedRuleController {
  const [ruleId, setRuleId] = useState<string | undefined>(undefined);
  const actions = useMemo(() => {
    const steps = new MarkedRuleSteps(commandHistory);
    const change = (next: string | undefined) => {
      steps.close();
      setRuleId(next);
    };
    return { steps, mark: (next: string) => change(next), letGo: () => change(undefined) };
  }, [commandHistory]);
  return useMemo(() => ({ ruleId, ...actions }), [ruleId, actions]);
}
