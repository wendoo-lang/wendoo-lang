import type { IBrainTileDef, RuleSide } from "@wendoo/core/brain";
import type { BrainRuleDef } from "@wendoo/core/brain/model";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import type { PlacedTile } from "./edit-point";
import type { EditorMode } from "./editor-mode";

/** How the armed target consumes the chosen tile: append to a side, insert before a tile, or replace a tile. */
export type ArmedTargetMode = "append" | "insert" | "replace";

/** The value and name a deferred literal creation opens its editor on. */
export interface LiteralCreationSeed {
  /** The value the editor's fields open seeded from. */
  readonly value: unknown;
  /** The word the name field opens holding. */
  readonly displayName: string;
}

/**
 * The current target for a tile choice: which rule and side the picker is
 * armed for, how the chosen tile is applied, and the selection callback the
 * arming component supplied.
 *
 * The target carries closures from the arming component, so it must be
 * disarmed on any event that can invalidate them: a page switch, a
 * page-editor remount, or a structural change touching the armed rule.
 */
export interface ArmedTileTarget {
  ruleDef: BrainRuleDef;
  side: RuleSide;
  mode: ArmedTargetMode;
  /** Index of the targeted tile for insert/replace; undefined for append. */
  tileIndex?: number;
  /**
   * Index of the marked tile: the placed tile the edit point stands on, which
   * Before, Replace and After are read against. Undefined on an empty side
   * alone, which holds no tile to mark.
   */
  anchorTileIndex?: number;
  /** True for the target a placement leaves armed, which the picker announces that placement at. */
  followsPlacement?: boolean;
  /**
   * Receives the chosen tile, and for a literal factory whose create dialog the
   * choice defers to, the seed that dialog opens on. The placement it comes to
   * arms the picker again, on the tile placed.
   */
  onTileSelected: (tileDef: IBrainTileDef, seed?: LiteralCreationSeed) => void;
}

/**
 * The three calls that change what is armed. Their identities are stable for as
 * long as the editor stands, so a component reading only these renders again
 * when its own props change and not when the armed target moves.
 */
export interface ArmedTargetActions {
  /** Arm the given target, replacing any previously armed one. */
  arm(target: ArmedTileTarget): void;
  /** Clear the armed target. */
  disarm(): void;
  /** Record the context the keyboard stands in while it is in the armed picker, and null once it has left. */
  reportMode(mode: EditorMode | null): void;
}

/** Arm/disarm surface shared through {@link ArmedTargetProvider}. */
export interface ArmedTargetController extends ArmedTargetActions {
  /** The currently armed target, or null when no picker target is armed. */
  target: ArmedTileTarget | null;
  /** The context the armed tile picker holds the keyboard in, or null while it does not hold it. */
  mode: EditorMode | null;
}

const noopActions: ArmedTargetActions = {
  arm: () => {},
  disarm: () => {},
  reportMode: () => {},
};

const noopController: ArmedTargetController = {
  target: null,
  mode: null,
  ...noopActions,
};

const ArmedTargetContext = createContext<ArmedTargetController>(noopController);
const ArmedTargetActionsContext = createContext<ArmedTargetActions>(noopActions);

/**
 * Publishes `value` to the editor's rules, as two readings: the whole
 * controller, which changes with every arming, and the arming actions on their
 * own, which do not. Read whichever a component actually needs.
 */
export function ArmedTargetProvider({
  value,
  children,
}: {
  value: ArmedTargetController;
  children?: ReactNode;
}): ReactNode {
  const { arm, disarm, reportMode } = value;
  const actions = useMemo(() => ({ arm, disarm, reportMode }), [arm, disarm, reportMode]);
  return (
    <ArmedTargetActionsContext.Provider value={actions}>
      <ArmedTargetContext.Provider value={value}>{children}</ArmedTargetContext.Provider>
    </ArmedTargetActionsContext.Provider>
  );
}

/**
 * Read the current {@link ArmedTargetController} from context. Every arming
 * renders the reader again; a reader that only arms and disarms should take
 * {@link useArmedTargetActions} instead.
 */
export function useArmedTargetController(): ArmedTargetController {
  return useContext(ArmedTargetContext);
}

/** Read the arming actions from context, which no arming changes. */
export function useArmedTargetActions(): ArmedTargetActions {
  return useContext(ArmedTargetActionsContext);
}

/** Build the armed-target state owned by the editor dialog and shared via {@link ArmedTargetProvider}. */
export function useArmedTargetState(): ArmedTargetController {
  const [target, setTarget] = useState<ArmedTileTarget | null>(null);
  const [mode, setMode] = useState<EditorMode | null>(null);
  const arm = useCallback((next: ArmedTileTarget) => setTarget(next), []);
  const disarm = useCallback(() => {
    setTarget(null);
    setMode(null);
  }, []);
  const reportMode = useCallback((next: EditorMode | null) => setMode(next), []);
  return useMemo(() => ({ target, mode, arm, disarm, reportMode }), [target, mode, arm, disarm, reportMode]);
}

/**
 * The armed target `ruleDef` is the subject of, or null while the arming stands
 * on another rule or on nothing at all.
 *
 * The target is returned as it was passed, so two reads taken across an arming
 * that moves between two other rules are the same value, and a rule the arming
 * never touches is handed the same null throughout.
 */
export function armedTargetForRule(target: ArmedTileTarget | null, ruleDef: BrainRuleDef): ArmedTileTarget | null {
  return target !== null && target.ruleDef === ruleDef ? target : null;
}

/** True when `target` arms the append picker for `ruleDef`. */
export function isAppendTargetForRule(target: ArmedTileTarget | null, ruleDef: BrainRuleDef): boolean {
  return target !== null && target.mode === "append" && target.ruleDef === ruleDef;
}

/**
 * The marked tile of `target`: the placed tile its edit point stands on, which
 * the picker's bar acts on. Undefined while nothing is armed, on an empty side,
 * and where the side no longer holds the tile.
 */
export function markedTile(target: ArmedTileTarget | null): PlacedTile | undefined {
  if (target === null || target.anchorTileIndex === undefined) return undefined;
  if (target.anchorTileIndex >= target.ruleDef.side(target.side).tiles().size()) return undefined;
  return { side: target.side, tileIndex: target.anchorTileIndex };
}

/**
 * True when `target` arms an edit point on the tile at `tileIndex` on `side` of
 * `ruleDef`. The tile addressed is the target's `anchorTileIndex` when it has
 * one, so an edit point matches the tile it was opened on through every
 * position of its pivot, and otherwise its `tileIndex`.
 */
export function isTileTargetForTile(
  target: ArmedTileTarget | null,
  ruleDef: BrainRuleDef,
  side: RuleSide,
  tileIndex: number
): boolean {
  if (target === null || target.ruleDef !== ruleDef || target.side !== side) return false;
  return (target.anchorTileIndex ?? target.tileIndex) === tileIndex;
}
