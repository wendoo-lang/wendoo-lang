import { findRule } from "@wendoo/assistant-bridge";
import type { BrainDef } from "@wendoo/core/brain/model";
import type { EditedBrain, EditedBrainPlace } from "@wendoo/ui/brain-editor/EditedBrainContext";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useReducer } from "react";
import type { EditedBrainWorkspaces } from "../app/edited-brain-workspaces";

/** Where one rule of the document stands. */
export interface RulePlace {
  /** Durable id of the page the rule stands on. */
  readonly pageId: string;
  /** The number the editor shows for the rule on that page. */
  readonly line: number;
}

/**
 * What the host tells the panel about where the things the assistant names stand,
 * so the panel can read a rule by its number and show one the person taps. Build
 * one with {@link brainPlacesOf}.
 */
export interface BrainPlaces {
  /**
   * Where `ruleId` stands in the document as it is right now; `undefined` for a
   * rule the document no longer holds, and for one standing on no page.
   */
  readonly locateRule: (ruleId: string) => RulePlace | undefined;
  /** Whether the document holds the page `pageId` as it is right now. */
  readonly hasPage: (pageId: string) => boolean;
  /** Show `place` in the editor, recording the person's reaching for it as their own. */
  readonly reveal: (place: EditedBrainPlace) => void;
  /** Call `listener` after every change to the document, undos included. Returns the unsubscribe function. */
  readonly onChange: (listener: () => void) => () => void;
}

/** Where `ruleId` stands in `brainDef`, or `undefined` for a rule it holds on no page. */
function rulePlaceIn(brainDef: BrainDef, ruleId: string): RulePlace | undefined {
  const located = findRule(brainDef, ruleId);
  const pageId = located?.rule.page()?.pageId();
  return located && pageId !== undefined ? { pageId, line: located.line } : undefined;
}

/** Whether a page of `brainDef` is `pageId`. */
function holdsPage(brainDef: BrainDef, pageId: string): boolean {
  const pages = brainDef.pages();
  for (let at = 0; at < pages.size(); at++) {
    if (pages.get(at)?.pageId() === pageId) return true;
  }
  return false;
}

/**
 * The places the brain `edited` stands holds, read from its working copy each
 * time they are asked for, so a document edited since still answers correctly.
 * Answers `undefined` where no editor stands a working copy, which leaves every
 * rule unplaced and nothing to show.
 */
export function brainPlacesOf(
  edited: EditedBrain | undefined,
  workspaces: EditedBrainWorkspaces
): BrainPlaces | undefined {
  if (edited === undefined) return undefined;
  const { brainDef, history, reveal } = edited;
  return {
    locateRule: (ruleId: string): RulePlace | undefined => rulePlaceIn(brainDef, ruleId),
    hasPage: (pageId: string): boolean => holdsPage(brainDef, pageId),
    reveal: (place: EditedBrainPlace): void => {
      workspaces.notePersonInteraction(brainDef.id());
      reveal(place, true);
    },
    onChange: (listener: () => void): (() => void) => history.onChange(() => listener()),
  };
}

/**
 * `places` as a new object after every change to the document, so what was drawn
 * from it is drawn again.
 */
export function useCurrentPlaces(places: BrainPlaces | undefined): BrainPlaces | undefined {
  const [changes, noteChange] = useReducer((count: number) => count + 1, 0);
  useEffect(() => places?.onChange(noteChange), [places]);
  return useMemo(() => {
    void changes;
    return places && { ...places };
  }, [places, changes]);
}

const BrainPlacesContext = createContext<BrainPlaces | undefined>(undefined);

/** Stands `value` as where the transcript reads the document's places from, over the tree it wraps. */
export function BrainPlacesProvider({ value, children }: { value: BrainPlaces | undefined; children?: ReactNode }) {
  return <BrainPlacesContext.Provider value={value}>{children}</BrainPlacesContext.Provider>;
}

/**
 * Where the document's places stand, against the brain the host stands. Answers
 * `undefined` where the host stands none, which places no rule and shows
 * nothing.
 */
export function useBrainPlaces(): BrainPlaces | undefined {
  return useContext(BrainPlacesContext);
}
