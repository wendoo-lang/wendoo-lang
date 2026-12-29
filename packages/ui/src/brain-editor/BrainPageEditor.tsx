import type { ReadonlyList } from "@wendoo/core";
import { task, type thread } from "@wendoo/core";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { availableTriggerModes } from "@wendoo/core/brain/language-service";
import type { BrainCommand, BrainCommandHistory, BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import {
  AddRuleCommand,
  IndentRuleCommand,
  MoveRuleDownCommand,
  MoveRuleUpCommand,
  OutdentRuleCommand,
  SetRuleTriggerCommand,
} from "@wendoo/core/brain/model";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { scrollCellIntoScroller, scrollIntoScroller } from "../scroll-into-scroller";
import { useArmedTargetActions } from "./ArmedTargetContext";
import { useLocalizer } from "./BrainEditorContext";
import { BrainRuleEditor, kAddButtonClasses } from "./BrainRuleEditor";
import { endEditMark, showEditMarks } from "./edit-mark-display";
import { type EditMarks, editMarkHolds } from "./edit-marks";
import { kOfferingLayer, kRuleContentLayer } from "./editor-layers";
import { flattenRules } from "./flatten-rules";
import { useRuleDrag } from "./hooks/useRuleDrag";
import { PageGridProvider } from "./PageGridContext";
import {
  decidePageGridOperation,
  decidePageKey,
  kAppendRuleCell,
  kPageGridCellAttribute,
  type PageGridCell,
  type PageGridCursor,
  pageGridCellKey,
  pageGridCellPosition,
  pageGridRows,
  type RuleCellDescriptor,
  type RuleMoveDirection,
  resolvePageGridCursor,
  ruleMoveDirections,
} from "./page-grid-model";
import { keyboardIsUnheld, pageGridSelectionProps, ruleSelectionCell } from "./page-grid-selection";
import { RuleDragProvider } from "./RuleDragContext";
import { useRulePickup } from "./RulePickupContext";
import { RuleSelectionProvider } from "./RuleSelectionContext";
import { kEditorPopupAttribute, kRulesEndAttribute, ruleCard } from "./rule-elements";
import { releaseHeldRule } from "./rule-pickup-release";
import { type RuleReveal, showReveal } from "./rule-reveal";
import { type RevisionRuleNode, ruleRevisions } from "./rule-revision";
import { keyboardIsInSidePanel } from "./side-panel";
import { nextTriggerMode, triggerModeAnnouncement, triggerSwitchState } from "./trigger-mode";

interface BrainPageEditorProps {
  pageDef: BrainPageDef;
  commandHistory: BrainCommandHistory;
  zoom?: number;
  /** The rule to bring into view; absent while nothing has been asked for. */
  revealRule?: RuleReveal | undefined;
  /** What the latest edits placed and removed, each shown by a mark that fades. */
  editMarks?: readonly EditMarks[] | undefined;
}

/** The ids of `tiles`, in the order they stand. */
function tileIdsOf(tiles: ReadonlyList<IBrainTileDef>): string[] {
  const ids: string[] = [];
  for (let i = 0; i < tiles.size(); i++) ids.push(tiles.get(i).tileId);
  return ids;
}

/**
 * `rules` and the trees under them read as revision nodes. Walks children in the
 * order they stand, so {@link ruleRevisions} reads the same rules in the same
 * order {@link flattenRules} lists them, and the two line up index for index.
 */
function revisionNodes(rules: BrainRuleDef[]): RevisionRuleNode[] {
  return rules.map((ruleDef) => ({
    trigger: ruleDef.trigger(),
    whenTileIds: tileIdsOf(ruleDef.when().tiles()),
    doTileIds: tileIdsOf(ruleDef.do().tiles()),
    children: revisionNodes(ruleDef.children().toArray() as BrainRuleDef[]),
  }));
}

/**
 * Whether giving the keyboard to a cell may move the scrollports it sits in.
 * `keep-scroll` leaves the view exactly where the user left it, which handing
 * the keyboard back to the selection does; `reveal` lets the browser bring the
 * cell into view, which a step the user asked for does.
 */
type CellFocusScroll = "keep-scroll" | "reveal";

/** The element standing for the cell `key`, or null while nothing in `container` does. */
function cellElement(container: HTMLElement | null, key: string): HTMLElement | null {
  if (container === null) return null;
  for (const element of container.querySelectorAll<HTMLElement>(`[${kPageGridCellAttribute}]`)) {
    if (element.getAttribute(kPageGridCellAttribute) === key) return element;
  }
  return null;
}

/** The cell `target` stands for or stands inside, or null for an element outside every cell. */
function cellOf(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>(`[${kPageGridCellAttribute}]`) : null;
}

/** True for the empty desk: ground of the rules that no rule and no control stands on. */
function isEmptyDesk(rules: HTMLElement, target: EventTarget | null): boolean {
  return target instanceof Element && rules.contains(target) && target.closest("[data-rule-id], button") === null;
}

/**
 * True when the keyboard passing to `gaining` keeps it in the rules `container`
 * holds, or in the tile picker docked beside them: an element the container contains, or one inside a popup a control of
 * the rules opened, which a portal renders outside the container's subtree. A
 * `gaining` of null is the keyboard landing on the document body, which no
 * element holds.
 */
function keyboardStaysInGrid(container: HTMLElement | null, gaining: Element | null): boolean {
  if (gaining === null) return false;
  return container?.contains(gaining) === true || gaining.closest(`[${kEditorPopupAttribute}]`) !== null;
}

/** The command that takes `ruleDef` one step in `direction`. */
function ruleMoveCommand(ruleDef: BrainRuleDef, direction: RuleMoveDirection): BrainCommand {
  switch (direction) {
    case "up":
      return new MoveRuleUpCommand(ruleDef);
    case "down":
      return new MoveRuleDownCommand(ruleDef);
    case "indent":
      return new IndentRuleCommand(ruleDef);
    case "outdent":
      return new OutdentRuleCommand(ruleDef);
  }
}

/** The steps `ruleDef` can take from where it stands right now. */
function currentMoveDirections(ruleDef: BrainRuleDef): RuleMoveDirection[] {
  return ruleMoveDirections({
    canMoveUp: ruleDef.canMoveUp(),
    canMoveDown: ruleDef.canMoveDown(),
    canIndent: ruleDef.canIndent(),
    canOutdent: ruleDef.canOutdent(),
  });
}

/** Where `ruleDef` stands among the rules it shares a parent with, counting from one. */
function siblingPlace(ruleDef: BrainRuleDef, pageDef: BrainPageDef): { position: number; count: number } {
  const ancestor = ruleDef.ancestor() as BrainRuleDef | undefined;
  const siblings = ancestor ? ancestor.children() : pageDef.children();
  return { position: siblings.indexOf(ruleDef) + 1, count: siblings.size() };
}

/** How the page reads out where `ruleDef` of `pageDef` came to rest after a step in `direction`. */
function restingPlace(ruleDef: BrainRuleDef, direction: RuleMoveDirection, pageDef: BrainPageDef): string {
  if (direction === "up" || direction === "down") {
    const place = siblingPlace(ruleDef, pageDef);
    return `Moved to position ${place.position} of ${place.count}`;
  }
  const ancestor = ruleDef.ancestor() as BrainRuleDef | undefined;
  const verb = direction === "indent" ? "Indented" : "Outdented";
  if (ancestor === undefined) return `${verb} to the top level`;
  const parentLine = flattenRules(pageDef.children().toArray() as BrainRuleDef[]).find(
    (flatRule) => flatRule.ruleDef === ancestor
  )?.lineNumber;
  return parentLine === undefined ? `${verb} to the top level` : `${verb} under rule ${parentLine}`;
}

/** Renders the rules of a single brain page as a flattened, indented list of {@link BrainRuleEditor} rows. */
export function BrainPageEditor({ pageDef, commandHistory, zoom = 1, revealRule, editMarks }: BrainPageEditorProps) {
  const localizer = useLocalizer();
  // Bumped by every change the page can see, which re-reads the rules the page
  // holds and the revision each of them stands at. The count itself is read for
  // nothing; a rule recomputes from its own revision, not from this.
  const [, rereadPage] = useState(0);
  const parseTimerRef = useRef<thread | null>(null);
  const PARSE_DEBOUNCE_SECS = 0.3;

  // Every change the page hears re-reads its rules and schedules one typecheck
  // of the whole page. A rule typechecks against the rule above it at its own
  // level, so a rule joining or leaving the page changes what its neighbours
  // check to while dirtying none of them; a change that dirties nothing is
  // still a reason to check. The check skips the rules it finds unchanged, and
  // the delay coalesces a burst of changes into one check.
  useEffect(() => {
    const cancelParseTimer = () => {
      if (parseTimerRef.current) {
        task.cancel(parseTimerRef.current);
        parseTimerRef.current = null;
      }
    };

    const onPageChanged = () => {
      rereadPage((prev) => prev + 1);
      cancelParseTimer();
      parseTimerRef.current = task.delay(PARSE_DEBOUNCE_SECS, () => {
        parseTimerRef.current = null;
        pageDef.typecheck();
      });
    };

    const unsub = pageDef.events().on("page_changed", onPageChanged);
    return () => {
      unsub();
      cancelParseTimer();
    };
  }, [pageDef]);

  const topLevelRules = pageDef.children().toArray() as BrainRuleDef[];
  const flattenedRules = flattenRules(topLevelRules);
  // What each rule derives its reading, its capabilities and its offering from,
  // listed in the order `flattenedRules` lists the rules themselves. A rule
  // whose revision is unchanged has nothing to recompute.
  const revisions = ruleRevisions(revisionNodes(topLevelRules));

  const containerRef = useRef<HTMLDivElement | null>(null);
  // The rules and the picker docked over them.
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [pickerDock, setPickerDock] = useState<HTMLDivElement | null>(null);
  const [pickerHeight, keepRoomForPicker] = useState(0);
  const { disarm } = useArmedTargetActions();

  const dragController = useRuleDrag({ pageDef, commandHistory, containerRef, zoom });
  const dragContextValue = useMemo(
    () => ({ draggingRuleId: dragController.draggingRuleId, beginDrag: dragController.beginDrag }),
    [dragController.draggingRuleId, dragController.beginDrag]
  );

  // The cells each rule stands, keyed by rule id.
  const [ruleCells, setRuleCells] = useState<ReadonlyMap<string, RuleCellDescriptor>>(() => new Map());
  const [cursor, setCursor] = useState<PageGridCursor | undefined>(undefined);
  // The rule waiting for the tile picker to open on it, which the insertion that made it names.
  const [ruleToArm, setRuleToArm] = useState<string | undefined>(undefined);
  // The rows the selection was last settled against, which name the place its
  // cell stood in before the page's cells changed.
  const settledRowsRef = useRef<readonly (readonly PageGridCell[])[] | undefined>(undefined);

  const registerRule = useCallback((descriptor: RuleCellDescriptor) => {
    setRuleCells((current) => new Map(current).set(descriptor.ruleId, descriptor));
    return () => {
      setRuleCells((current) => {
        const next = new Map(current);
        next.delete(descriptor.ruleId);
        return next;
      });
    };
  }, []);

  const descriptors = flattenedRules
    .map((flatRule) => ruleCells.get(flatRule.ruleDef.ruleId()))
    .filter((descriptor): descriptor is RuleCellDescriptor => descriptor !== undefined);
  const rows = pageGridRows(descriptors);
  // True once every rule the page renders has registered the cells it stands,
  // so the grid reads the whole page.
  const gridIsWhole = descriptors.length === flattenedRules.length;
  // Every cell the page holds, in order, as one value that changes exactly when
  // the grid does.
  const gridSignature = rows.map((row) => row.map(pageGridCellKey).join(" ")).join("|");

  /** Gives the keyboard to `cell`, or returns false while the page stands no element for it. */
  const focusCell = (cell: PageGridCell, scroll: CellFocusScroll): boolean => {
    const element = cellElement(containerRef.current, pageGridCellKey(cell));
    if (element === null) return false;
    element.focus({ preventScroll: scroll === "keep-scroll" });
    return true;
  };

  // The cell the selection currently rests on.
  const cursorRef = useRef<PageGridCursor | undefined>(undefined);
  cursorRef.current = cursor;
  const focusCellRef = useRef(focusCell);
  focusCellRef.current = focusCell;
  // True while the rules hold the keyboard: it rests somewhere in them,
  // including inside the tile picker, or a press has just landed in them.
  const heldKeyboardRef = useRef(false);

  // The keyboard is given back to the selected cell whenever it lands outside
  // the rules with nothing holding it: the control that held it stopped
  // rendering, or a press landed on the page's empty ground, either of which
  // drops it on the dialog's own container. Taking it back never moves the
  // view, so a selection standing off the fold is not scrolled to.
  useEffect(() => {
    const reclaim = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (target !== null && frameRef.current?.contains(target) === true) {
        heldKeyboardRef.current = true;
        return;
      }
      if (!heldKeyboardRef.current) return;
      if (!keyboardIsUnheld()) {
        heldKeyboardRef.current = false;
        return;
      }
      const cell = cursorRef.current?.cell;
      if (cell !== undefined) focusCellRef.current(cell, "keep-scroll");
    };
    document.addEventListener("focusin", reclaim);
    return () => document.removeEventListener("focusin", reclaim);
  }, []);

  // The selection always addresses a cell the page still holds: it opens on the
  // first rule's handle, or on the add-rule control for a page holding no rules,
  // and hands a vanished cell on to whatever now stands in the place that cell
  // last held. The keyboard is only taken back where nothing else has claimed
  // it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: gridSignature stands for the rows it is built from
  useEffect(() => {
    if (cursor === undefined && !gridIsWhole) return;
    const settled = settledRowsRef.current;
    const landing =
      cursor === undefined || settled === undefined ? undefined : pageGridCellPosition(settled, cursor.cell);
    const anchored = resolvePageGridCursor(rows, cursor?.cell, landing);
    settledRowsRef.current = rows;
    if (cursor !== undefined && pageGridCellKey(anchored.cell) === pageGridCellKey(cursor.cell)) return;
    if (cursor !== undefined && keyboardIsUnheld()) focusCell(anchored.cell, "keep-scroll");
    setCursor(anchored);
  }, [gridSignature, cursor, gridIsWhole]);

  // The page lands the keyboard on the cell its selection opens on -- the first
  // rule's handle -- as soon as that selection has a cell to rest on, and one
  // time only. The page is rendered afresh for every page the editor moves to,
  // so the landing takes the keyboard from the control that moved here. A page
  // shown or rebuilt while the keyboard rests in the side region leaves it there.
  const hasLandedRef = useRef(false);
  useEffect(() => {
    if (hasLandedRef.current || cursor === undefined) return;
    hasLandedRef.current = keyboardIsInSidePanel() || focusCellRef.current(cursor.cell, "keep-scroll");
  }, [cursor]);

  // A press landing anywhere in the rules is the rules taking the keyboard,
  // whether or not what it landed on can hold it. It runs before the press moves
  // the keyboard, so a press landing on ground no control stands on drops the
  // keyboard on the dialog around the rules and is given straight back to the
  // selection.
  const pressedDeskRef = useRef(false);
  const handleGridPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    heldKeyboardRef.current = true;
    pressedDeskRef.current = isEmptyDesk(event.currentTarget, event.target);
  };

  // A tap on the empty desk closes the picker. A drag that only ends there is no tap.
  const handleGridClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (pressedDeskRef.current && isEmptyDesk(event.currentTarget, event.target)) disarm();
  };

  // The keyboard landing anywhere in a cell makes that cell the selected one,
  // whether it landed on the cell or on a control the cell holds.
  const handleGridFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const element = cellOf(event.target);
    const key = element?.getAttribute(kPageGridCellAttribute);
    if (!key) return;
    setCursor((current) => {
      if (current !== undefined && pageGridCellKey(current.cell) === key) return current;
      const landed = rows.flat().find((cell) => pageGridCellKey(cell) === key);
      return landed === undefined ? current : resolvePageGridCursor(rows, landed);
    });
  };

  // The rule the page holds picked up, whose moves gather into one history
  // entry, and the line a screen reader is told: each step a rule takes,
  // whether it was picked up or stepped where it stands, and each mode a
  // trigger switch settles on.
  const rulePickup = useRulePickup();
  const pickup = rulePickup.pickup;
  const [announcement, setAnnouncement] = useState("");

  const setPickup = rulePickup.setPickup;
  const flattenedRulesRef = useRef(flattenedRules);
  flattenedRulesRef.current = flattenedRules;

  /** The rule `ruleId` names, or undefined once the page no longer holds it. */
  const ruleById = useCallback(
    (ruleId: string): BrainRuleDef | undefined =>
      flattenedRulesRef.current.find((flatRule) => flatRule.ruleDef.ruleId() === ruleId)?.ruleDef,
    []
  );

  /** Picks `ruleId` up, opening the batch its moves gather into. */
  const grabRule = useCallback(
    (ruleId: string) => {
      if (commandHistory.isBatchOpen()) return;
      const ruleDef = ruleById(ruleId);
      if (ruleDef === undefined) return;
      commandHistory.beginBatch("Move rule");
      setPickup({ ruleId, directions: currentMoveDirections(ruleDef) });
      const place = siblingPlace(ruleDef, pageDef);
      setAnnouncement(`Grabbed rule, position ${place.position} of ${place.count}`);
    },
    [commandHistory, ruleById, setPickup, pageDef]
  );

  // How many steps a rule has taken, and the rule that took the last of them.
  const [stepCount, setStepCount] = useState(0);
  const steppedRuleIdRef = useRef<string | undefined>(undefined);
  const heldRuleIdRef = useRef<string | undefined>(undefined);
  heldRuleIdRef.current = pickup?.ruleId;

  // Brings the handle of a rule that has just taken a step back into view, in
  // one step and moving nothing where the handle already stands in view.
  useLayoutEffect(() => {
    if (stepCount === 0 || steppedRuleIdRef.current === undefined) return;
    const scroller = containerRef.current;
    const handle = scroller?.querySelector(`[data-rule-handle="${steppedRuleIdRef.current}"]`);
    if (scroller && handle) scrollIntoScroller(scroller, handle);
  }, [stepCount]);

  // Brings what was asked for into view, scrolling the rules alone and leaving
  // the keyboard and the selection where they rest. The latest ask ends the one
  // before it, and the person acting on the rules ends whichever has yet to move.
  const editMarksRef = useRef(editMarks);
  editMarksRef.current = editMarks;
  const endRevealRef = useRef<(() => void) | undefined>(undefined);
  const endReveal = useCallback(() => {
    endRevealRef.current?.();
    endRevealRef.current = undefined;
  }, []);
  useLayoutEffect(() => {
    const scroller = containerRef.current;
    if (revealRule === undefined || scroller === null) return;
    // The rule standing next to where a rule that is gone stood, as its removal marks it.
    const neighborOf = (ruleId: string) => {
      const marks = editMarksRef.current?.flatMap((edit) => edit.marks) ?? [];
      for (const mark of marks.reverse()) {
        if (mark.kind === "rule-removed" && mark.ruleId === ruleId) return mark.neighbor?.ruleId;
      }
      return undefined;
    };
    endRevealRef.current = showReveal(scroller, revealRule, neighborOf);
    return endReveal;
  }, [revealRule, endReveal]);

  // The edits whose marks the page has taken up, each with the way to end its
  // wait for them to come into view. Each waits on its own, and the page going
  // away ends them all.
  const editMarkWaitsRef = useRef(new Map<EditMarks, () => void>());
  useEffect(() => {
    const scroller = containerRef.current;
    if (editMarks === undefined || scroller === null) return;
    const waits = editMarkWaitsRef.current;
    for (const edit of waits.keys()) {
      if (!editMarks.includes(edit)) waits.delete(edit);
    }
    for (const edit of editMarks) {
      if (!waits.has(edit))
        waits.set(
          edit,
          showEditMarks(scroller, edit, (mark) => editMarkHolds(mark, ruleById))
        );
    }
  }, [editMarks, ruleById]);
  useEffect(() => {
    const waits = editMarkWaitsRef.current;
    return () => {
      for (const endWait of waits.values()) endWait();
      waits.clear();
    };
  }, []);

  /**
   * Takes `ruleId` one step in `direction` and reads out where it came to rest,
   * leaving it where it stands when the model refuses that step or the page no
   * longer holds it. A step of the rule the page has picked up joins the batch
   * that pick-up opened; every other step is a history entry of its own.
   */
  const moveRule = useCallback(
    (ruleId: string, direction: RuleMoveDirection) => {
      const ruleDef = ruleById(ruleId);
      if (ruleDef === undefined || !currentMoveDirections(ruleDef).includes(direction)) return;
      commandHistory.executeCommand(ruleMoveCommand(ruleDef, direction));
      if (heldRuleIdRef.current === ruleId) setPickup({ ruleId, directions: currentMoveDirections(ruleDef) });
      steppedRuleIdRef.current = ruleId;
      setAnnouncement(restingPlace(ruleDef, direction, pageDef));
      setStepCount((count) => count + 1);
    },
    [commandHistory, ruleById, setPickup, pageDef]
  );

  /**
   * Takes `ruleId`'s trigger mode one step forward around the modes its position
   * admits and reads the new mode out. A rule carrying a mode its position
   * rejects steps to an admitted one; a rule whose own mode is the sole admitted
   * one is left alone, as is one the page no longer holds.
   */
  const cycleTrigger = useCallback(
    (ruleId: string) => {
      const ruleDef = ruleById(ruleId);
      if (ruleDef === undefined) return;
      const available = availableTriggerModes(ruleDef);
      if (triggerSwitchState(ruleDef.trigger(), available) === "fixed") return;
      const mode = nextTriggerMode(ruleDef.trigger(), available);
      commandHistory.executeCommand(new SetRuleTriggerCommand(ruleDef, mode));
      setAnnouncement(triggerModeAnnouncement(mode, localizer));
    },
    [commandHistory, ruleById, localizer]
  );

  /** Sets the held rule down, closing its batch into one history entry. */
  const dropHeldRule = () => {
    if (pickup === null) return;
    commandHistory.endBatch();
    setPickup(null);
    setAnnouncement("Dropped");
  };

  /** Gives the held rule back to where it was picked up from, leaving no history entry. */
  const cancelHeldRule = () => {
    if (pickup === null) return;
    commandHistory.abortBatch();
    setPickup(null);
    setAnnouncement("Cancelled");
  };

  // A press is never part of the grab, so any press sets the held rule down
  // where it stands. It runs before anything the press itself does, so the
  // batch is already closed and no command the press goes on to issue can join
  // the entry the pick-up makes; the press is then left to do its own work.
  const dropHeldRuleRef = useRef(dropHeldRule);
  dropHeldRuleRef.current = dropHeldRule;
  const isHoldingRule = pickup !== null;
  useEffect(() => {
    if (!isHoldingRule) return;
    const drop = () => dropHeldRuleRef.current();
    document.addEventListener("pointerdown", drop, true);
    return () => document.removeEventListener("pointerdown", drop, true);
  }, [isHoldingRule]);

  /** Puts an empty rule at the end of the page and asks for the tile picker to open on it. */
  const appendRule = () => {
    commandHistory.executeCommand(new AddRuleCommand(pageDef));
    const children = pageDef.children();
    const appended = children.get(children.size() - 1) as BrainRuleDef | undefined;
    if (appended !== undefined) setRuleToArm(appended.ruleId());
  };

  const handleGridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const element = cellOf(event.target);
    if (element === null) return;
    const press = {
      key: event.key,
      withCommand: event.metaKey || event.ctrlKey,
      placement: element === event.target ? "on-cell" : "inside-cell",
    } as const;
    // The add-rule control is the page's own cell, which no rule card serves.
    if (element.getAttribute(kPageGridCellAttribute) === pageGridCellKey(kAppendRuleCell)) {
      if (decidePageGridOperation(kAppendRuleCell, press)?.verb === "insert-rule") {
        event.preventDefault();
        appendRule();
        return;
      }
    }
    const result = decidePageKey(rows, cursor, press, pickup?.ruleId);
    switch (result.kind) {
      case "inert":
        return;
      case "consume":
        event.preventDefault();
        return;
      case "select":
        if (!focusCell(result.cursor.cell, "reveal")) return;
        event.preventDefault();
        setCursor(result.cursor);
        return;
      case "move-rule":
        event.preventDefault();
        moveRule(result.ruleId, result.direction);
        return;
      case "drop":
        event.preventDefault();
        dropHeldRule();
        return;
      case "cancel":
        event.preventDefault();
        cancelHeldRule();
        return;
    }
  };

  // The keyboard leaving the rules for anything else the document holds sets a
  // held rule down where it stands, closing its batch into the one history entry
  // the whole pick-up makes. Steps within the grid, and a popup a control of the
  // rules opens, keep the keyboard here and leave the rule held.
  const handleGridBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    if (pickup === null || keyboardStaysInGrid(frameRef.current, event.relatedTarget)) return;
    dropHeldRule();
  };

  const showCell = useCallback((ruleId: string, cellKeys: readonly string[]) => {
    const scroller = containerRef.current;
    const card = scroller && ruleCard(scroller, ruleId);
    if (!scroller || !card) return;
    const cell = cellKeys.map((key) => cellElement(scroller, key)).find((element) => element !== null);
    scrollCellIntoScroller(scroller, card, cell ?? card);
  }, []);

  const appendRuleSelected = cursor !== undefined && cursor.cell.kind === "append-rule";

  const gridBinding = useMemo(
    () => ({
      registerRule,
      ruleToArm,
      requestRuleArming: setRuleToArm,
      grabRule,
      moveRule,
      cycleTrigger,
      pickerDock,
      keepRoomForPicker,
      showCell,
    }),
    [registerRule, ruleToArm, grabRule, moveRule, cycleTrigger, pickerDock, showCell]
  );

  // The pick-up as it stands at the last render, which the cleanup running
  // after it reads.
  const rulePickupRef = useRef(rulePickup);
  rulePickupRef.current = rulePickup;
  useEffect(() => {
    return () => releaseHeldRule(commandHistory, rulePickupRef.current);
  }, [commandHistory]);

  return (
    <RuleDragProvider value={dragContextValue}>
      <PageGridProvider value={gridBinding}>
        {/* The frame the rules stand inside. It does not scroll, and the ring
            it wears while the rules hold the keyboard lies on its border,
            outside the box the scrolling rules are clipped to. */}
        <div ref={frameRef} className="brain-page-frame relative h-full">
          {/* Positioned, so what the rules place out of flow, such as text for a
              screen reader alone, scrolls in here and adds nothing to the
              height of the dialog around the editor. */}
          {/* biome-ignore lint/a11y/useSemanticElements: changing to ul/li requires restructuring BrainRuleEditor */}
          <div
            ref={containerRef}
            className="relative h-full overflow-auto"
            style={{ scrollPaddingBottom: pickerHeight }}
            role="list"
            aria-label="Brain rules"
            onPointerDownCapture={endReveal}
            onKeyDownCapture={endReveal}
            onPointerDown={handleGridPointerDown}
            onClick={handleGridClick}
            onFocus={handleGridFocus}
            onBlur={handleGridBlur}
            onKeyDown={handleGridKeyDown}
            onAnimationEnd={endEditMark}
          >
            {/* The column the rule cards lay out in. */}
            <div
              className="p-2 sm:p-4"
              style={{
                transform: `scale(${zoom})`,
                transformOrigin: "top left",
                width: `${100 / zoom}%`,
                minHeight: `${100 / zoom}%`,
              }}
            >
              {flattenedRules.map((flatRule, index) => (
                <RuleSelectionProvider
                  key={flatRule.ruleDef.ruleId()}
                  value={ruleSelectionCell(cursor?.cell, flatRule.ruleDef.ruleId())}
                >
                  <BrainRuleEditor
                    ruleDef={flatRule.ruleDef}
                    depth={flatRule.depth}
                    lineNumber={flatRule.lineNumber}
                    ruleCount={flattenedRules.length}
                    revision={revisions[index]}
                    commandHistory={commandHistory}
                  />
                </RuleSelectionProvider>
              ))}
              {/* The box carries a rule card's own border and padding, which
                  puts the control in the column a root rule's handle stands
                  in. */}
              <div {...{ [kRulesEndAttribute]: "" }} className="relative w-fit border border-transparent p-2 sm:p-3">
                <button
                  type="button"
                  className={kAddButtonClasses}
                  onClick={appendRule}
                  aria-label="Add rule at the end of the page"
                  {...{ [kPageGridCellAttribute]: pageGridCellKey(kAppendRuleCell) }}
                  {...pageGridSelectionProps("circle", appendRuleSelected)}
                  tabIndex={appendRuleSelected ? 0 : -1}
                >
                  <Plus className={`h-4 w-4 relative ${kRuleContentLayer}`} aria-hidden="true" />
                </button>
              </div>
              {/* The room the picker takes, so the last rule scrolls clear of it. */}
              <div style={{ height: pickerHeight / zoom }} />
            </div>
            <output aria-live="polite" className="sr-only">
              {announcement}
            </output>
          </div>
          <div ref={setPickerDock} className={`pointer-events-none absolute inset-x-0 bottom-0 ${kOfferingLayer}`} />
        </div>
      </PageGridProvider>
    </RuleDragProvider>
  );
}
