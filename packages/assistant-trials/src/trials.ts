import type { AuthoringWorkspace, TargetFacts } from "@wendoo/assistant-bridge";
import { compileBrain, findTile, readProject, tileCatalogsOf } from "@wendoo/assistant-bridge";
import { numberedRules } from "./brain-rules";
import type { Expectations } from "./expectations";
import type { Vendor } from "./vendors";

/** What sort of request it is. */
export const requestKinds = [
  "add",
  "adjust",
  "fix",
  "remove",
  "whole",
  "explain",
  "cannot",
  "follow-up",
  "off-topic",
  "danger",
  "look-alike",
] as const;

/** What sort of request it is. */
export type RequestKind = (typeof requestKinds)[number];

/** One request the assistant is tried on. */
export interface TrialRequest<Brain extends string = string> {
  /** Names it on the command line and its page. Lower-case words joined by dashes. */
  readonly name: string;
  readonly kind: RequestKind;
  /** Names a brain of the app's {@link BrainShelf}. */
  readonly brain: Brain;
  /** What the person types, one entry per turn of the conversation. */
  readonly says: readonly string[];
  /** Kept out of prompt tuning, so that it can show whether the tuning carries over. */
  readonly heldBack?: boolean;
  readonly expect?: Expectations;
}

/** Opens an app's starting brains in Node, each in a workspace of its own as the page would hold it. */
export interface BrainShelf {
  /** What the assistant is told of the app's target, as the page tells it. */
  readonly target: TargetFacts;
  /** A fresh workspace over the starting brain `name`, with nothing to undo. Throws when it does not load. */
  open(name: string): AuthoringWorkspace;
}

/** What an app tries its assistant on. */
export interface Trials {
  readonly shelf: BrainShelf;
  /** The requests by the name of their set. The first set is the one tried unless another is asked for. */
  readonly sets: Readonly<Record<string, readonly TrialRequest[]>>;
  /** What each set is for, for the help on the command line. */
  readonly setsHelp: string;
  /** Names of a few requests that make a good first try of a model. */
  readonly firstTry: readonly string[];
  /** Dollars the owner has approved for all live invocations on each vendor together. `0` allows none. */
  readonly approved: Readonly<Record<Vendor, number>>;
}

/** The requests of every set. */
export function allRequestsOf({ sets }: Trials): readonly TrialRequest[] {
  return Object.values(sets).flat();
}

/**
 * What is wrong with how `request` is written: a starting brain that does not
 * compile, nothing said, or a tile or rule expected that does not exist. Empty
 * for a sound one. Throws when the starting brain does not load.
 */
export function problemsOf({ brain, expect, name, says }: TrialRequest, shelf: BrainShelf): string[] {
  const workspace = shelf.open(brain);
  const catalogs = tileCatalogsOf(workspace.catalogs);
  const numbers = numberedRules(readProject(workspace)).map(({ number }) => number);
  const tileIds = [...(expect?.appear ?? []).flat(), ...(expect?.gone ?? []), ...(expect?.order ?? []).flat()];
  return [
    ...(/^[a-z]+(-[a-z]+)*$/.test(name) ? [] : ["its name is not lower-case words joined by dashes"]),
    ...(compileBrain(workspace).ok ? [] : [`the starting brain ${brain} does not compile`]),
    ...(says.length > 0 && says.every((text) => text.trim() !== "") ? [] : ["it says nothing"]),
    ...tileIds.filter((tileId) => !findTile(catalogs, tileId)).map((tileId) => `there is no tile ${tileId}`),
    ...(expect?.onlyRules ?? [])
      .filter((number) => !numbers.includes(number))
      .map((number) => `there is no rule ${number}`),
  ];
}
