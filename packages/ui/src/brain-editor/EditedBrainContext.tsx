import type { RuleSide } from "@wendoo/core/brain";
import type { BrainCommandHistory, BrainDef } from "@wendoo/core/brain/model";
import { createContext, type ReactNode, useContext } from "react";

/** Tiles standing next to one another on one side of a rule, or the gap that removed ones left. */
export interface TileRun {
  readonly side: RuleSide;
  /** Index of the first of them among that side's tiles; for a gap, of the tile that follows it. */
  readonly tileIndex: number;
  /** How many there are; zero names a gap. */
  readonly count: number;
}

/** A place in the edited brain: a page, the rule of it to show when there is one, and the tiles of that rule. */
export interface EditedBrainPlace {
  readonly pageId: string;
  /** Durable id of the rule to bring into view; absent to show the page alone. */
  readonly ruleId?: string;
  /** The tiles of that rule to bring into view across; absent to show the rule from its start. */
  readonly tiles?: TileRun;
}

/**
 * The brain a standing editor is editing: the working copy its rules are drawn
 * from, the history its edits run through, and the way to bring a rule of it
 * into view.
 *
 * The working copy carries the source brain's id, so `brainDef.id()` names the
 * brain being edited. Both objects are the editor's own: a command run through
 * `history` changes what the editor shows, and the editor's undo takes it back.
 * They are replaced when the editor opens on another brain and are gone once it
 * closes.
 */
export interface EditedBrain {
  readonly brainDef: BrainDef;
  readonly history: BrainCommandHistory;
  /**
   * Show `place`: move to its page when the editor is showing another one, and
   * bring its rule into view when it names one, and across to the tiles it
   * names. Moves neither the selection nor the keyboard, and does nothing for a
   * page the edited brain does not hold. Pass true for `isAskedByPerson` where
   * the person asked to see the place: a side region standing in the rules' place
   * then gives way to them, and the keyboard goes with it.
   */
  readonly reveal: (place: EditedBrainPlace, isAskedByPerson?: boolean) => void;
  /**
   * Give the keyboard to the cell the edited page's selection rests on, which
   * the arrow keys then move. Answers whether that cell took it; an editor
   * showing no page to navigate takes none and leaves the keyboard where it
   * was, for the caller to land itself.
   */
  readonly takeKeyboard: () => boolean;
}

const EditedBrainContext = createContext<EditedBrain | undefined>(undefined);

/** Stands `value` as the brain being edited over the tree it wraps. */
export function EditedBrainProvider({ value, children }: { value: EditedBrain | undefined; children?: ReactNode }) {
  return <EditedBrainContext.Provider value={value}>{children}</EditedBrainContext.Provider>;
}

/**
 * The brain the standing editor is editing, or `undefined` where no editor
 * stands one -- outside an editor entirely, and while the editor holds no
 * working copy.
 */
export function useEditedBrain(): EditedBrain | undefined {
  return useContext(EditedBrainContext);
}
