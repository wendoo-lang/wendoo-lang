import { List, type ReadonlyList, task, type thread } from "@wendoo/core";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { availableTriggerModes } from "@wendoo/core/brain/language-service";
import type { BrainCommandHistory, BrainPageDef, BrainRuleDef, RulePlacement } from "@wendoo/core/brain/model";
import {
  AddRuleCommand,
  BrainChangeKind,
  BrainEditOrigin,
  DeleteRuleCommand,
  InsertRuleCommand,
  PasteRulesCommand,
  SetRuleTriggerCommand,
} from "@wendoo/core/brain/model";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { scrollCellIntoScroller } from "../scroll-into-scroller";
import { useArmedTargetActions } from "./ArmedTargetContext";
import { useBrainEditorConfig, useLocalizer } from "./BrainEditorContext";
import { keyboardIsInTopRow } from "./BrainEditorTopRow";
import { BrainRuleEditor, kAddButtonClasses } from "./BrainRuleEditor";
import type { ScrollPlace } from "./brain-editing-state";
import { endEditMark, showEditMarks } from "./edit-mark-display";
import { type EditMarks, editMarkHolds } from "./edit-marks";
import { keyboardPlace } from "./editor-keyboard";
import { kOfferingLayer, kRuleContentLayer } from "./editor-layers";
import { endRoomHeight, rulesLayerStyle } from "./editor-zoom";
import { type FlattenedRule, flattenRules } from "./flatten-rules";
import { kHistoryStepAttribute } from "./history-shortcut";
import { useKeyboardUse } from "./hooks/useKeyboardUse";
import { usePinchZoom } from "./hooks/usePinchZoom";
import { useRuleDrag } from "./hooks/useRuleDrag";
import { useMarkedRule } from "./MarkedRuleContext";
import { currentMoveDirections, ruleInPlaceOf, ruleMoveCommand } from "./marked-rule-steps";
import { PageGridProvider } from "./PageGridContext";
import {
  decideMarkedRuleKey,
  decidePageGridOperation,
  decidePageKey,
  kAppendRuleCell,
  kPageGridCellAttribute,
  type MarkedRuleKeyEffect,
  type PageGridCell,
  type PageGridCursor,
  pageGridCellKey,
  pageGridCellPosition,
  pageGridRows,
  type RuleCellDescriptor,
  type RuleMoveDirection,
  type RuleOperation,
  resolvePageGridCursor,
} from "./page-grid-model";
import { keyboardIsUnheld, ruleSelectionCell } from "./page-grid-selection";
import { kRuleBarHeight, RuleBar } from "./RuleBar";
import { RuleDragProvider } from "./RuleDragContext";
import { RuleMenu } from "./RuleMenu";
import { RuleSelectionProvider } from "./RuleSelectionContext";
import { copyRuleToClipboard, deserializeAllRulesFromClipboard, hasRuleInClipboard } from "./rule-clipboard";
import { kEditorPopupAttribute, kRuleBarAttribute, kRulesEndAttribute, ruleCard } from "./rule-elements";
import { endRuleGlides, glideRules, type RuleStands, ruleStands, slideDialAway } from "./rule-glide";
import { type RuleReveal, showReveal } from "./rule-reveal";
import { type RevisionRuleNode, ruleRevisions } from "./rule-revision";
import { keyboardIsInSidePanel } from "./side-panel";
import { nextTriggerMode, triggerModeAnnouncement, triggerSwitchState } from "./trigger-mode";

interface BrainPageEditorProps {
  pageDef: BrainPageDef;
  commandHistory: BrainCommandHistory;
  zoom?: number;
  /** Told the zoom a pinch over the rules came to, which is to be given back as `zoom`. */
  onZoomChange?: ((zoom: number) => void) | undefined;
  /** The rule to bring into view; absent while nothing has been asked for. */
  revealRule?: RuleReveal | undefined;
  /** What the latest edits placed and removed, each shown by a mark that fades. */
  editMarks?: readonly EditMarks[] | undefined;
  /** How far the rules are scrolled as the page is first rendered; from their start when absent. */
  openingScroll?: ScrollPlace | undefined;
  /** Told how far the rules are scrolled, each time they are. */
  onScroll?: ((place: ScrollPlace) => void) | undefined;
  /**
   * How high a shut panel under the rules is when it is open, as a CSS length;
   * absent without one and while it is open. As much room is kept below the last
   * rule, so that the rules scroll equally far either way and stand still as the
   * panel opens and shuts.
   */
  shutPanelHeight?: string | undefined;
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
 * What a tap leaves the marked rule marked on: the rule bar and the menus, the
 * history's own buttons, and every rule's number, whose tap marks its own rule.
 */
const kKeepsRuleMarked = `[${kRuleBarAttribute}], [${kEditorPopupAttribute}], [${kHistoryStepAttribute}], [data-rule-handle]`;

/** What each clipboard operation on a rule reports having done. */
const kRuleReports = { copy: "Rule copied", cut: "Rule cut", paste: "Rule pasted" } as const;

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

/** How the page reads out `ruleDef` of `pageDef` as it is marked, or as undo and redo leave it. */
function markedPlace(ruleDef: BrainRuleDef, pageDef: BrainPageDef): string {
  const rules = flattenRules(pageDef.children().toArray() as BrainRuleDef[]);
  const lineNumber = rules.find((flatRule) => flatRule.ruleDef === ruleDef)?.lineNumber;
  const place = siblingPlace(ruleDef, pageDef);
  return `Rule ${lineNumber} marked, position ${place.position} of ${place.count}`;
}

/**
 * Renders the rules of a single brain page as a flattened, indented list of
 * {@link BrainRuleEditor} rows, with the rule bar over them while a rule is marked.
 */
export function BrainPageEditor({
  pageDef,
  commandHistory,
  zoom = 1,
  onZoomChange,
  revealRule,
  editMarks,
  openingScroll,
  onScroll,
  shutPanelHeight,
}: BrainPageEditorProps) {
  const localizer = useLocalizer();
  const { tileCatalogs, brainServices } = useBrainEditorConfig();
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
  const openingScrollRef = useRef(openingScroll);
  /** The zoom the place scrolled to was last told at. */
  const zoomRef = useRef(zoom);
  useLayoutEffect(() => {
    const { current: place } = openingScrollRef;
    const { current: atZoom } = zoomRef;
    if (place !== undefined)
      containerRef.current?.scrollTo({ left: place.left * atZoom, top: place.top * atZoom, behavior: "instant" });
  }, []);
  const noteScroll = () => {
    const scroller = containerRef.current;
    const { current: shownZoom } = shownZoomRef;
    if (scroller !== null) onScroll?.({ left: scroller.scrollLeft / shownZoom, top: scroller.scrollTop / shownZoom });
  };
  // The same distance on the screen is another of the rules at another zoom.
  const noteScrollRef = useRef(noteScroll);
  noteScrollRef.current = noteScroll;
  useEffect(() => {
    if (zoomRef.current === zoom) return;
    zoomRef.current = zoom;
    noteScrollRef.current();
  }, [zoom]);
  // The rules, and the picker or the rule bar docked over them.
  const frameRef = useRef<HTMLDivElement | null>(null);
  useKeyboardUse(frameRef);
  const [pickerDock, setPickerDock] = useState<HTMLDivElement | null>(null);
  const [pickerHeight, keepRoomForPicker] = useState(0);
  const { disarm } = useArmedTargetActions();

  const markedRule = useMarkedRule();
  const { ruleId: markedRuleId, steps: markedSteps, letGo: letMarkedRuleGo } = markedRule;
  const markedIndex = flattenedRules.findIndex((flatRule) => flatRule.ruleDef.ruleId() === markedRuleId);
  const marked = markedIndex === -1 ? undefined : flattenedRules[markedIndex];
  // A batch that stands open is a tool's, part way through an edit.
  const isBusy = commandHistory.isBatchOpen();
  const markedDirections = marked === undefined || isBusy ? [] : currentMoveDirections(marked.ruleDef);
  const isUnmarked = (flatRule: FlattenedRule) => flatRule.depth <= (marked?.depth ?? 0);
  const afterNested = flattenedRules.findIndex((flatRule, index) => index > markedIndex && isUnmarked(flatRule));
  const nestedEnd = afterNested === -1 ? flattenedRules.length : afterNested;

  // A drag closes the open steps of the marked rule, and one of any other rule
  // lets the marked rule go.
  const handleDragStart = (ruleDef: BrainRuleDef) => {
    if (ruleDef.ruleId() === markedRuleId) markedSteps.close();
    else letMarkedRuleGo();
  };
  const { draggingRuleId, beginDrag, abandonPress } = useRuleDrag({
    pageDef,
    commandHistory,
    containerRef,
    zoom,
    onDragStart: handleDragStart,
  });
  const dragContextValue = useMemo(
    () => ({ draggingRuleId, beginDrag, abandonPress }),
    [draggingRuleId, beginDrag, abandonPress]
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

  // The selection always addresses a cell the page still holds, read once every
  // rule has registered its cells. It opens on the marked rule's number, or else
  // on the first rule's, or on the add-rule control for a page holding no rules,
  // and hands a vanished cell on to whatever now stands in the place that cell
  // last held. The keyboard is only taken back where nothing else has claimed
  // it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: gridSignature stands for the rows it is built from
  useEffect(() => {
    if (!gridIsWhole) return;
    const settled = settledRowsRef.current;
    const landing =
      cursor === undefined || settled === undefined ? undefined : pageGridCellPosition(settled, cursor.cell);
    const opening: PageGridCell | undefined = marked && { kind: "handle", ruleId: marked.ruleDef.ruleId() };
    const anchored = resolvePageGridCursor(rows, cursor?.cell ?? opening, landing);
    settledRowsRef.current = rows;
    if (cursor !== undefined && pageGridCellKey(anchored.cell) === pageGridCellKey(cursor.cell)) return;
    if (cursor !== undefined && keyboardIsUnheld()) focusCell(anchored.cell, "keep-scroll");
    setCursor(anchored);
  }, [gridSignature, cursor, gridIsWhole]);

  // The page lands the keyboard on the cell its selection opens on -- the first
  // rule's handle -- as soon as that selection has a cell to rest on, and one
  // time only. The page is rendered afresh for every page the editor moves to,
  // so the landing takes the keyboard from the control that moved here. A page
  // shown or rebuilt while the keyboard rests in the side region, in the row above
  // the header, or in the page around the editor leaves it there.
  const hasLandedRef = useRef(false);
  useEffect(() => {
    if (hasLandedRef.current || cursor === undefined) return;
    hasLandedRef.current =
      keyboardIsInSidePanel() ||
      keyboardIsInTopRow() ||
      keyboardPlace() === "outside" ||
      focusCellRef.current(cursor.cell, "keep-scroll");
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

  // The line a screen reader is told: a rule marked or let go, each step a rule
  // takes, and each mode a trigger switch settles on.
  const [announcement, setAnnouncement] = useState("");

  const flattenedRulesRef = useRef(flattenedRules);
  flattenedRulesRef.current = flattenedRules;

  /** The rule `ruleId` names, or undefined once the page no longer holds it. */
  const ruleById = useCallback(
    (ruleId: string): BrainRuleDef | undefined =>
      flattenedRulesRef.current.find((flatRule) => flatRule.ruleDef.ruleId() === ruleId)?.ruleDef,
    []
  );

  /** Scrolls the card of `ruleId` into view, and the first cell of `cellKeys` it stands. */
  const showCell = useCallback((ruleId: string, cellKeys: readonly string[]) => {
    const scroller = containerRef.current;
    const card = scroller && ruleCard(scroller, ruleId);
    if (!scroller || !card) return;
    const cell = cellKeys.map((key) => cellElement(scroller, key)).find((element) => element !== null);
    scrollCellIntoScroller(scroller, card, cell ?? card);
  }, []);

  // The rule to show on the next render, and whether its number takes the keyboard.
  const ruleToShowRef = useRef<{ ruleId: string; takesKeyboard: boolean } | undefined>(undefined);
  // Where the rules stood before an edit the next render shows, which they glide from.
  const standsBeforeRef = useRef<RuleStands | undefined>(undefined);
  useLayoutEffect(() => {
    const scroller = containerRef.current;
    if (scroller === null) return;
    const before = standsBeforeRef.current;
    standsBeforeRef.current = undefined;
    const shown = ruleToShowRef.current;
    ruleToShowRef.current = undefined;
    if (shown !== undefined) {
      endRuleGlides(scroller);
      const number = pageGridCellKey({ kind: "handle", ruleId: shown.ruleId });
      if (shown.takesKeyboard) cellElement(scroller, number)?.focus({ preventScroll: true });
      showCell(shown.ruleId, [number]);
    }
    if (before !== undefined) glideRules(scroller, before);
  });

  // While a rule is marked, every change of the history is rendered at once, so
  // that the bar follows a tool's edits as well, and what the person changed
  // glides to its place. The rule is shown again after an undo or a redo.
  useEffect(() => {
    if (markedRuleId === undefined) return;
    return commandHistory.onChange((origin, kind) => {
      rereadPage((prev) => prev + 1);
      if (origin !== BrainEditOrigin.Person) return;
      if (containerRef.current) standsBeforeRef.current ??= ruleStands(containerRef.current);
      if (kind !== BrainChangeKind.Undo && kind !== BrainChangeKind.Redo) return;
      const rules = flattenRules(pageDef.children().toArray() as BrainRuleDef[]);
      const ruleDef = rules.find((flatRule) => flatRule.ruleDef.ruleId() === markedRuleId)?.ruleDef;
      if (ruleDef === undefined) return;
      ruleToShowRef.current = { ruleId: markedRuleId, takesKeyboard: false };
      setAnnouncement(markedPlace(ruleDef, pageDef));
    });
  }, [markedRuleId, commandHistory, pageDef]);

  // The rule's menu opened from a number, at the point of the frame it was asked for.
  const [numberMenu, setNumberMenu] = useState({ x: 0, y: 0, isOpen: false });

  // A marked rule that left the page is let go. Its menu closes with it, and the
  // keyboard, where the bar held it as it closed, goes to the selection's cell.
  const markedIsGone = markedRuleId !== undefined && marked === undefined;
  useEffect(() => {
    if (markedIsGone) letMarkedRuleGo();
  }, [markedIsGone, letMarkedRuleGo]);
  useEffect(() => {
    if (markedRuleId !== undefined) return;
    setNumberMenu((current) => ({ ...current, isOpen: false }));
    const cell = cursorRef.current?.cell;
    if (heldKeyboardRef.current && cell !== undefined && keyboardIsUnheld()) {
      focusCellRef.current(cell, "keep-scroll");
    }
  }, [markedRuleId]);

  // How far the rule bar drops as it takes the place of the open picker's.
  const [barDrop, setBarDrop] = useState(0);
  /** Marks `ruleDef`, puts the keyboard on its number and shows it. */
  const markRule = (ruleDef: BrainRuleDef) => {
    const ruleId = ruleDef.ruleId();
    if (pickerDock !== null) slideDialAway(pickerDock);
    setBarDrop(pickerHeight - kRuleBarHeight);
    disarm();
    markedRule.mark(ruleId);
    ruleToShowRef.current = { ruleId, takesKeyboard: true };
    setCursor({ cell: { kind: "handle", ruleId }, desiredColumn: 0 });
    setAnnouncement(markedPlace(ruleDef, pageDef));
  };

  const letGo = () => {
    letMarkedRuleGo();
    setAnnouncement("Rule let go");
  };

  /** Takes the steps still open back, and lets the marked rule go. */
  const putBack = () => {
    markedSteps.takeBack();
    letMarkedRuleGo();
    setAnnouncement("Rule put back");
  };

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
   * Takes `ruleId` one step in `direction`, shows it and reads out where it came
   * to rest, leaving it where it stands when the model refuses that step or the
   * page no longer holds it. The steps of the marked rule gather into one history
   * entry; every other step is an entry of its own.
   */
  const moveRule = (ruleId: string, direction: RuleMoveDirection) => {
    const ruleDef = ruleById(ruleId);
    if (ruleDef === undefined) return;
    if (ruleId === markedRuleId) {
      if (!markedSteps.take(ruleDef, direction)) return;
    } else {
      if (!currentMoveDirections(ruleDef).includes(direction)) return;
      commandHistory.executeCommand(ruleMoveCommand(ruleDef, direction));
    }
    ruleToShowRef.current = { ruleId, takesKeyboard: false };
    setAnnouncement(restingPlace(ruleDef, direction, pageDef));
    rereadPage((prev) => prev + 1);
  };

  /** Takes the rule numbered `lineNumber` out, and where it was marked marks the rule in its place. */
  const deleteRule = ({ ruleDef, lineNumber }: FlattenedRule) => {
    const wasMarked = ruleDef.ruleId() === markedRuleId;
    commandHistory.executeCommand(new DeleteRuleCommand(ruleDef));
    if (!wasMarked) return;
    const next = ruleInPlaceOf(pageDef, lineNumber);
    if (next === undefined) letGo();
    else markRule(next);
  };

  /** Puts the clipboard's rules beside `ruleDef`, and marks the first of them where `ruleDef` was marked. */
  const pasteRules = (ruleDef: BrainRuleDef, placement: RulePlacement) => {
    if (!hasRuleInClipboard()) return;
    let pasted: BrainRuleDef[] = [];
    commandHistory.executeCommand(
      new PasteRulesCommand(ruleDef, placement, (destBrain) => {
        pasted = deserializeAllRulesFromClipboard(destBrain, tileCatalogs, brainServices);
        return List.from(pasted);
      })
    );
    if (pasted.length === 0) return;
    if (ruleDef.ruleId() === markedRuleId) markRule(pasted[0]);
    toast.success(kRuleReports.paste);
  };

  /** Puts an empty rule beside `ruleDef` and asks for the tile picker to open on it. */
  const insertRule = (ruleDef: BrainRuleDef, placement: RulePlacement) => {
    const command = new InsertRuleCommand(ruleDef, placement);
    commandHistory.executeCommand(command);
    letMarkedRuleGo();
    const inserted = command.insertedRule();
    if (inserted !== undefined) setRuleToArm(inserted.ruleId());
  };

  /** Carries out `operation` on the rule `ruleId`. While a tool is part way through an edit only a copy runs. */
  const operateRule = (ruleId: string, operation: RuleOperation) => {
    const flatRule = flattenedRulesRef.current.find((candidate) => candidate.ruleDef.ruleId() === ruleId);
    if (flatRule === undefined) return;
    if (operation !== "copy" && commandHistory.isBatchOpen()) return;
    switch (operation) {
      case "copy":
        copyRuleToClipboard(flatRule.ruleDef);
        toast.success(kRuleReports.copy);
        return;
      case "cut":
        copyRuleToClipboard(flatRule.ruleDef);
        deleteRule(flatRule);
        toast.success(kRuleReports.cut);
        return;
      case "delete":
        deleteRule(flatRule);
        return;
      case "paste-above":
        pasteRules(flatRule.ruleDef, "before");
        return;
      case "paste-below":
        pasteRules(flatRule.ruleDef, "after");
        return;
      case "insert-above":
        insertRule(flatRule.ruleDef, "before");
        return;
      case "insert-below":
        insertRule(flatRule.ruleDef, "after");
        return;
    }
  };

  /** Carries out what a key asks of the marked rule. */
  const runMarkedRuleEffect = (effect: MarkedRuleKeyEffect) => {
    if (markedRuleId === undefined) return;
    switch (effect.kind) {
      case "step":
        moveRule(markedRuleId, effect.direction);
        return;
      case "operate":
        operateRule(markedRuleId, effect.operation);
        return;
      case "let-go":
        letGo();
        return;
      case "put-back":
        putBack();
        return;
      case "none":
        return;
    }
  };

  // What the rule cards ask of the page, read at its last render.
  const pageActions = {
    moveRule,
    operateRule,
    markRule: (ruleId: string | undefined) => {
      const ruleDef = ruleId === undefined ? undefined : ruleById(ruleId);
      if (ruleDef === undefined) letGo();
      else markRule(ruleDef);
    },
    openRuleMenu: (ruleId: string, point: { readonly x: number; readonly y: number }) => {
      const ruleDef = ruleById(ruleId);
      if (ruleDef === undefined) return;
      // A long press reports itself a second time where the browser has a menu for it.
      if (ruleId === markedRuleId && numberMenu.isOpen) return;
      if (ruleId !== markedRuleId) markRule(ruleDef);
      const frame = frameRef.current?.getBoundingClientRect();
      setNumberMenu({ x: point.x - (frame?.left ?? 0), y: point.y - (frame?.top ?? 0), isOpen: true });
    },
  };
  const pageActionsRef = useRef(pageActions);
  pageActionsRef.current = pageActions;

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

  // A tap anywhere but on what is the marked rule's own lets the rule go where it
  // stands. A press that scrolls the rules is no tap. Escape puts the rule back
  // wherever in the editor the keyboard is; the rule's number and the bar read
  // the key for themselves.
  const putBackRef = useRef(putBack);
  putBackRef.current = putBack;
  const letGoRef = useRef(letGo);
  letGoRef.current = letGo;
  const ruleIsMarked = marked !== undefined;
  useEffect(() => {
    if (!ruleIsMarked) return;
    const handleClick = (event: MouseEvent) => {
      // A control pressed from the keyboard reports a click of no presses.
      if (event.detail === 0 || !(event.target instanceof Element)) return;
      if (event.target.closest(kKeepsRuleMarked) === null) letGoRef.current();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !(event.target instanceof Element)) return;
      if (event.target.closest(`[${kEditorPopupAttribute}]`) !== null) return;
      const place = keyboardPlace();
      if (place === "editor" || place === "nothing") putBackRef.current();
    };
    document.addEventListener("click", handleClick, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("click", handleClick, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [ruleIsMarked]);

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
    const withCommand = event.metaKey || event.ctrlKey;
    if (
      markedRuleId !== undefined &&
      event.target === cellElement(event.currentTarget, pageGridCellKey({ kind: "handle", ruleId: markedRuleId }))
    ) {
      const effect = decideMarkedRuleKey({ key: event.key, withCommand, isRepeat: event.repeat }, "number");
      if (effect === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      runMarkedRuleEffect(effect);
      return;
    }
    const press = {
      key: event.key,
      withCommand,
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
    const result = decidePageKey(rows, cursor, press);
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
    }
  };

  const appendRuleSelected = cursor !== undefined && cursor.cell.kind === "append-rule";

  const gridBinding = useMemo(
    () => ({
      registerRule,
      ruleToArm,
      requestRuleArming: setRuleToArm,
      markRule: (ruleId: string | undefined) => pageActionsRef.current.markRule(ruleId),
      openRuleMenu: (ruleId: string, point: { readonly x: number; readonly y: number }) =>
        pageActionsRef.current.openRuleMenu(ruleId, point),
      operateRule: (ruleId: string, operation: RuleOperation) => pageActionsRef.current.operateRule(ruleId, operation),
      moveRule: (ruleId: string, direction: RuleMoveDirection) => pageActionsRef.current.moveRule(ruleId, direction),
      cycleTrigger,
      pickerDock,
      keepRoomForPicker,
      showCell,
    }),
    [registerRule, ruleToArm, cycleTrigger, pickerDock, showCell]
  );

  // The room kept at the bottom of the rules for what is docked there.
  const dockHeight = marked === undefined ? pickerHeight : kRuleBarHeight;

  const roomHeight = (atZoom: number) => endRoomHeight(dockHeight, shutPanelHeight, atZoom);

  const layerRef = useRef<HTMLDivElement | null>(null);
  const dockRoomRef = useRef<HTMLDivElement | null>(null);
  const shownZoomRef = usePinchZoom({
    scrollerRef: containerRef,
    layerRef,
    roomRef: dockRoomRef,
    roomHeight,
    zoom,
    onZoomChange,
    onPinchStart: endReveal,
  });

  return (
    <RuleDragProvider value={dragContextValue}>
      <PageGridProvider value={gridBinding}>
        {/* The frame the rules stand inside, which does not scroll. */}
        <div ref={frameRef} className="brain-page-frame relative h-full min-h-0">
          {/* Positioned, so what the rules place out of flow, such as text for a
              screen reader alone, scrolls in here and adds nothing to the
              height of the dialog around the editor. */}
          {/* biome-ignore lint/a11y/useSemanticElements: changing to ul/li requires restructuring BrainRuleEditor */}
          <div
            ref={containerRef}
            className="relative h-full touch-pan-x touch-pan-y overflow-auto"
            style={{ scrollPaddingBottom: dockHeight }}
            role="list"
            aria-label="Brain rules"
            onScroll={noteScroll}
            onPointerDownCapture={endReveal}
            onKeyDownCapture={endReveal}
            onPointerDown={handleGridPointerDown}
            onClick={handleGridClick}
            onFocus={handleGridFocus}
            onKeyDown={handleGridKeyDown}
            onAnimationEnd={endEditMark}
          >
            {/* The column the rule cards lay out in, as wide as the widest and at least as large as the
                area. Out of flow, it is scrolled by the size it is seen at and not by the one it is laid out at. */}
            <div
              ref={layerRef}
              className="absolute top-0 left-0 w-max origin-top-left p-2 sm:p-4"
              style={rulesLayerStyle(zoom)}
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
                    mark={
                      marked === undefined || index < markedIndex || index >= nestedEnd
                        ? undefined
                        : flatRule === marked
                          ? "marked"
                          : "moves-along"
                    }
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
                  tabIndex={appendRuleSelected ? 0 : -1}
                >
                  <Plus className={`h-4 w-4 relative ${kRuleContentLayer}`} aria-hidden="true" />
                </button>
              </div>
              {/* The room the picker or the rule bar takes, so the last rule scrolls clear of it. */}
              <div ref={dockRoomRef} style={{ height: roomHeight(zoom) }} />
            </div>
            <output aria-live="polite" className="sr-only">
              {announcement}
            </output>
          </div>
          <div ref={setPickerDock} className={`pointer-events-none absolute inset-x-0 bottom-0 ${kOfferingLayer}`}>
            {marked && (
              <RuleBar
                lineNumber={marked.lineNumber}
                directions={markedDirections}
                isBusy={isBusy}
                dropHeight={barDrop}
                onStep={(direction) => moveRule(marked.ruleDef.ruleId(), direction)}
                onOperate={(operation) => operateRule(marked.ruleDef.ruleId(), operation)}
                onClose={letGo}
                onKeyEffect={runMarkedRuleEffect}
              />
            )}
          </div>
          {/* The same menu, opened from a rule's number. Keyed by where, so that it stands anew at each place. */}
          {marked && (
            <RuleMenu
              key={`${numberMenu.x} ${numberMenu.y}`}
              open={numberMenu.isOpen}
              onOpenChange={(isOpen) => setNumberMenu((current) => ({ ...current, isOpen }))}
              isBusy={isBusy}
              onOperate={(operation) => operateRule(marked.ruleDef.ruleId(), operation)}
              onCloseFocus={() => {
                if (keyboardIsUnheld() && cursorRef.current)
                  focusCellRef.current(cursorRef.current.cell, "keep-scroll");
              }}
            >
              <span aria-hidden="true" className="absolute" style={{ left: numberMenu.x, top: numberMenu.y }} />
            </RuleMenu>
          )}
        </div>
      </PageGridProvider>
    </RuleDragProvider>
  );
}
