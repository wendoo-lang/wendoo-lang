import type { BrainRuleDef } from "@wendoo/core/brain/model";
import { createContext, useContext } from "react";

export interface RuleDragController {
  /**
   * Id of the rule currently being dragged, or null if no drag is active.
   * Consumers re-render when this changes and apply lifted styling to the
   * matching rule.
   */
  draggingRuleId: string | null;

  /**
   * Begin a drag interaction for the given rule starting from a pointer-down
   * event on its handle. The controller installs window-level listeners,
   * applies a movement threshold to differentiate click-from-drag, and
   * mutates the model directly during drag for fluid feedback. Only the
   * net move is recorded in the undo history on a successful drop.
   *
   * `onDragStart` is called as the pointer passes that threshold.
   *
   * Returns true if drag tracking was installed (pointer was eligible);
   * false when the controller declined to start (e.g. wrong pointer type).
   */
  beginDrag(rule: BrainRuleDef, event: React.PointerEvent<HTMLElement>, onDragStart?: () => void): boolean;

  /** Stops tracking the press under way, putting back a rule it has dragged. */
  abandonPress(): void;
}

const noopController: RuleDragController = {
  draggingRuleId: null,
  beginDrag: () => false,
  abandonPress: () => {},
};

const RuleDragContext = createContext<RuleDragController>(noopController);

/** Provider for a {@link RuleDragController}. Defaults to a no-op controller when omitted. */
export const RuleDragProvider = RuleDragContext.Provider;

/** Read the current {@link RuleDragController} from context. */
export function useRuleDragController(): RuleDragController {
  return useContext(RuleDragContext);
}
