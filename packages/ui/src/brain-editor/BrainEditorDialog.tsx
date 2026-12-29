import { List } from "@wendoo/core";
import {
  AddPageCommand,
  AddRuleCommand,
  BrainCommandHistory,
  BrainDef,
  BrainEditOrigin,
  type BrainPageDef,
  brainJsonFromPlain,
  deserializePersistedBrainJson,
  encodePersistedBrainJson,
  RemovePageCommand,
  ReplaceBrainCommand,
  ReplaceLastPageCommand,
} from "@wendoo/core/brain/model";
import {
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Upload,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { downloadTextFile, pickFile } from "../lib/file-transfer";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Slider } from "../ui/slider";
import { ArmedTargetProvider, type ArmedTileTarget, useArmedTargetState } from "./ArmedTargetContext";
import { useBrainEditorConfig } from "./BrainEditorContext";
import { BrainEditorHeader, type BrainMenuAction, nameFieldHoldsKeyboard } from "./BrainEditorHeader";
import { BrainEditorSidePanel } from "./BrainEditorSidePanel";
import { BrainPageEditor } from "./BrainPageEditor";
import { BrainPrintDialog } from "./BrainPrintDialog";
import { LatchedBrainRulesRegion } from "./BrainRulesRegion";
import {
  copyBrainToClipboard,
  getBrainFromClipboard,
  hasBrainInClipboard,
  onBrainClipboardChanged,
} from "./brain-clipboard";
import { hasDiscardableEdits } from "./discard-guard";
import { type EditedBrainPlace, EditedBrainProvider } from "./EditedBrainContext";
import { addEditMarks, type EditMarks, watchEditMarks } from "./edit-marks";
import { createEditTelemetryBatcher } from "./edit-telemetry";
import { kDialogChromeLayer } from "./editor-layers";
import { deriveEditorMode, type EditorMode } from "./editor-mode";
import {
  editorContentStands,
  kEditorContentAttribute,
  returnFocusChain,
  returnFocusTarget,
  takeReturnFocus,
} from "./editor-return-focus";
import {
  type BrainEditorFooterControl,
  brainEditorChrome,
  detachedBrainSnapshot,
  replaceBrainContent,
  watchBrainEdits,
} from "./editor-session";
import { decideHistoryShortcut, keepsHistoryKeys } from "./history-shortcut";
import { useEditorShape } from "./hooks/useEditorShape";
import { useShownSidePanel } from "./hooks/useShownSidePanel";
import { MarkedRuleProvider, useMarkedRuleState } from "./MarkedRuleContext";
import { keyboardIsUnheld, takePageGridKeyboard } from "./page-grid-selection";
import { kPutAwayAttribute } from "./put-away";
import type { RuleReveal } from "./rule-reveal";
import { kBrainRulesAttribute } from "./rules-region";
import { keyboardIsInSidePanel, sidePanelLayoutClasses } from "./side-panel";
import { keyboardIsInTilePicker } from "./TilePicker";

// Top-edge brand accent. Uses each app's signature strip tokens when defined
// (microbit-sim's blue->green->teal), else falls back to the brand primary/ring
// so single-brand apps (apps/ecosim) still get a branded accent line.
const brandStripBackground =
  "linear-gradient(90deg, var(--strip-blue, var(--color-primary)) 0%, var(--strip-green, var(--color-ring)) 50%, var(--strip-teal, var(--color-primary)) 100%)";

/**
 * The editor as a dialog with a margin around it. It is centred in the viewport
 * width the documentation panel leaves free, read from --docs-panel-inset, and in
 * the height in sight, which --keyboard-inset and --viewport-pan are taken off. It
 * takes 90% of that height, and never less than 640 px while there is as much.
 */
const kRoomyDialogClasses =
  "left-[calc(50%-var(--docs-panel-inset,0%)*0.5)] top-[calc(50%-var(--keyboard-inset,0px)*0.5+var(--viewport-pan,0px)*0.5)] translate-x-[-50%] translate-y-[-50%] max-w-[min(75%,100%-var(--docs-panel-inset,0%)-2rem)] h-[min(100%-var(--keyboard-inset,0px)-var(--viewport-pan,0px),max((100%-var(--keyboard-inset,0px)-var(--viewport-pan,0px))*0.9,640px))] p-4 gap-3 border-2 border-border sm:rounded-2xl";

/** The editor filling all that is in sight and that the documentation panel leaves free. */
const kFillingDialogClasses =
  "left-0 top-(--viewport-pan,0px) translate-x-0 translate-y-0 h-[calc(100dvh-var(--keyboard-inset,0px)-var(--viewport-pan,0px))] max-w-[calc(100%-var(--docs-panel-inset,0%))] p-2 gap-2 border-2 border-border rounded-none sm:rounded-none";

/** True when no page of `brainDef` holds a rule. */
function brainHoldsNoRule(brainDef: BrainDef): boolean {
  const pages = brainDef.pages();
  for (let index = 0; index < pages.size(); index++) {
    if (pages.get(index).children().size() > 0) return false;
  }
  return true;
}

/** What every host of {@link BrainEditorDialog} passes, whichever kind of session it stands. */
interface BrainEditorDialogCommonProps {
  /** True while the editor stands open. Opening it stands a fresh working copy of `srcBrainDef`. */
  isOpen: boolean;
  /** Called with false when the editor closes itself: from its footer, on Escape, or once a discard is confirmed. */
  onOpenChange: (open: boolean) => void;
  /** The brain to edit. The editor edits a working copy carrying its id, never this brain itself. */
  srcBrainDef?: BrainDef;
  /**
   * Called after each edit the person or a tool call makes -- each command,
   * undo and redo, with a batch counting once as it closes -- and never for the
   * editor's own changes as it opens and closes. `snapshot` returns a detached
   * copy of the working copy as it stands when called, its unused tiles purged.
   */
  onChange?: (snapshot: () => BrainDef) => void;
}

/**
 * Props for a modal {@link BrainEditorDialog}: edits reach the host when the
 * user confirms them, and closing any other way discards them.
 */
export interface BrainEditorDialogProps extends BrainEditorDialogCommonProps {
  /** Absent or false for a modal session. */
  continuous?: false;
  /** Called with a detached copy of the edited brain, its unused tiles purged, when the user confirms. */
  onSubmit: (newBrainDef: BrainDef) => void;
}

/**
 * Props for a continuous {@link BrainEditorDialog}: every edit reaches the host
 * through `onChange` as it is made, and closing hands nothing over and
 * discards nothing.
 */
export interface ContinuousBrainEditorDialogProps extends BrainEditorDialogCommonProps {
  /** True for a continuous session. */
  continuous: true;
  /** Called after each edit, as in any session; a continuous session's edits reach the host through it. */
  onChange: (snapshot: () => BrainDef) => void;
}

/**
 * Brain editor with page navigation, toolbar (undo/redo, copy, paste, print,
 * docs toggle), and save/load. Edits are made on a working copy of
 * `srcBrainDef`, which carries the source brain's id, and every edit, loading a
 * whole brain included, is a step on the editor's undo history.
 *
 * A modal session ({@link BrainEditorDialogProps}) hands the edited brain to
 * `onSubmit` when the user confirms, and asks before a close discards edits. A
 * continuous session ({@link ContinuousBrainEditorDialogProps}) hands each edit
 * to `onChange` as it is made and closes from a single control without asking.
 */
export function BrainEditorDialog(props: BrainEditorDialogProps | ContinuousBrainEditorDialogProps) {
  const { isOpen, onOpenChange, srcBrainDef, onChange } = props;
  const onSubmit = props.continuous === true ? undefined : props.onSubmit;
  const chrome = brainEditorChrome(props);
  const [content, setContent] = useState<HTMLElement | null>(null);
  const shape = useEditorShape(content);
  const { isSlim } = shape;
  const { getDefaultBrain, docsIntegration, sidePanel, brainServices, tileCatalogs, projectNamespace, telemetry } =
    useBrainEditorConfig();
  const isDocsOpen = docsIntegration?.isOpen ?? false;
  const toggleDocs = docsIntegration?.toggle;
  const closeDocs = docsIntegration?.close;
  const { isShown: isSidePanelShown, noteShown: noteSidePanelShown } = useShownSidePanel(
    isOpen,
    { isOpen: sidePanel?.isOpen ?? false, isOpenByDefault: sidePanel?.isOpenByDefault ?? false },
    shape.sidePanelPlace
  );
  /** Shows or hides the side panel for the person. */
  const showSidePanel = (isShown: boolean, isByTouch: boolean) => {
    noteSidePanelShown(isShown);
    sidePanel?.setOpen(isShown, isByTouch);
  };
  // True while the side panel stands in the rules' place.
  const rulesAreAway = isSidePanelShown && shape.sidePanelPlace === "in-rules-place";
  /** Shows the rules, where the side panel stands in their place. */
  const showRules = () => {
    if (rulesAreAway) showSidePanel(false, false);
  };
  const showRulesRef = useRef(showRules);
  showRulesRef.current = showRules;

  const createEditableBrain = useCallback(
    (sourceBrainDef?: BrainDef): BrainDef => {
      const extraCatalogs = tileCatalogs ? List.from(tileCatalogs) : undefined;
      const nextBrainDef = sourceBrainDef
        ? sourceBrainDef.workingCopy(extraCatalogs)
        : BrainDef.emptyBrainDef(brainServices!);
      if (nextBrainDef.pages().size() === 0) {
        nextBrainDef.appendNewPage();
      }
      return nextBrainDef;
    },
    [brainServices, tileCatalogs]
  );

  const [brainDef, setBrainDef] = useState<BrainDef | undefined>(() => createEditableBrain(srcBrainDef));
  const [currentPageNumber, setCurrentPageNumber] = useState(brainDef ? 1 : 0);
  const [totalPageCount, setTotalPageCount] = useState(brainDef?.pages()?.size() ?? 0);
  const [pageChangeCounter, setPageChangeCounter] = useState(0);
  // True while a menu is closing on a move to another page, whose own landing
  // takes the keyboard.
  const landsOnNewPageRef = useRef(false);
  const currentPageDef = brainDef ? brainDef.pages().get(currentPageNumber - 1) : undefined;

  // The identity of the page whose rules the editor is showing. A fresh working
  // copy, a move to another page, and a change to the page list each stand a
  // new one.
  const shownPage = useMemo(
    () => (currentPageDef === undefined ? undefined : { pageDef: currentPageDef, pageChangeCounter }),
    [currentPageDef, pageChangeCounter]
  );

  // Command history for undo/redo
  const [commandHistory] = useState(() => new BrainCommandHistory());
  // The rule the editor has been asked to bring into view, which the page
  // showing it scrolls to as it renders.
  const [revealRule, setRevealRule] = useState<RuleReveal | undefined>(undefined);
  // What the latest edits placed and removed, on whichever page they did.
  const [editMarks, setEditMarks] = useState<readonly EditMarks[] | undefined>(undefined);
  const brainDefRef = useRef(brainDef);
  brainDefRef.current = brainDef;

  const reveal = useCallback((place: EditedBrainPlace, isAskedByPerson = false) => {
    const pages = brainDefRef.current?.pages();
    if (pages === undefined) return;
    for (let index = 0; index < pages.size(); index++) {
      if ((pages.get(index) as BrainPageDef).pageId() !== place.pageId) continue;
      if (isAskedByPerson) showRulesRef.current();
      setCurrentPageNumber(index + 1);
      if (place.ruleId !== undefined) setRevealRule({ ruleId: place.ruleId, tiles: place.tiles });
      return;
    }
  }, []);
  // The armed target of the tile picker and the marked rule, shared with the rule
  // and tile editors. One of them stands at a time: arming lets the marked rule
  // go here, and marking a rule disarms the picker in the page.
  const armedTarget = useArmedTargetState();
  const markedRule = useMarkedRuleState(commandHistory);
  const { arm: armTileTarget, disarm: disarmTileTarget } = armedTarget;
  const { letGo: letMarkedRuleGo } = markedRule;
  const arm = useCallback(
    (target: ArmedTileTarget) => {
      letMarkedRuleGo();
      armTileTarget(target);
    },
    [letMarkedRuleGo, armTileTarget]
  );
  const armedTargetController = useMemo(() => ({ ...armedTarget, arm }), [armedTarget, arm]);

  // The context the editor's keyboard stands in: the tile picker's own while it
  // holds the keyboard, as it reports, and the page's otherwise. A closed editor
  // stands no context at all.
  const reportModeRef = useRef(docsIntegration?.reportMode);
  reportModeRef.current = docsIntegration?.reportMode;
  const ruleIsMarked = markedRule.ruleId !== undefined;
  const editorMode: EditorMode = armedTarget.mode ?? deriveEditorMode({ ruleIsMarked });
  useEffect(() => reportModeRef.current?.(isOpen ? editorMode : undefined), [isOpen, editorMode]);
  useEffect(() => () => reportModeRef.current?.(undefined), []);
  const [canUndo, setCanUndo] = useState(false);
  const [hasBrainClipboard, setHasBrainClipboard] = useState(hasBrainInClipboard);
  const [canRedo, setCanRedo] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [isPrintDialogOpen, setIsPrintDialogOpen] = useState(false);
  const [undoDepth, setUndoDepth] = useState(0);
  const [openingDepth, setOpeningDepth] = useState(0);
  const [isConfirmingDiscard, setIsConfirmingDiscard] = useState(false);
  // The element holding the keyboard when the discard confirmation opened.
  const discardReturnFocusRef = useRef<HTMLElement | null>(null);
  const keepEditingRef = useRef<HTMLButtonElement | null>(null);
  // The element holding the keyboard when the editor opened and the containers
  // it stood in, which take it back as the editor closes. Read in a layout
  // pass, which runs before the dialog's own focus move.
  const openerReturnFocusRef = useRef<readonly HTMLElement[]>([]);
  useLayoutEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement;
    openerReturnFocusRef.current = returnFocusChain(opener instanceof HTMLElement ? opener : null, document);
  }, [isOpen]);

  // Update undo/redo state when history changes
  useEffect(() => {
    const updateUndoRedoState = () => {
      setCanUndo(commandHistory.canUndo());
      setCanRedo(commandHistory.canRedo());
      setUndoDepth(commandHistory.undoDepth());
    };

    const stopListening = commandHistory.onChange(updateUndoRedoState);
    updateUndoRedoState();
    return stopListening;
  }, [commandHistory]);

  // Hands each edit the history records to the host's current onChange.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(
    () =>
      watchBrainEdits(
        commandHistory,
        () => brainDefRef.current,
        (snapshot) => onChangeRef.current?.(snapshot)
      ),
    [commandHistory]
  );

  useEffect(() => {
    if (brainDef === undefined) return;
    const stopWatching = watchEditMarks(commandHistory, brainDef, (marks) => {
      const edit: EditMarks = { marks, landedAt: performance.now() };
      setEditMarks((current) => addEditMarks(current ?? [], edit));
    });
    return () => {
      stopWatching();
      setEditMarks(undefined);
    };
  }, [brainDef, commandHistory]);

  // Counts the edits made while the editor stands open into `brain.edits`
  // events; closing reports the burst still counting.
  useEffect(() => {
    if (!isOpen || telemetry === undefined) return;
    return createEditTelemetryBatcher(commandHistory, telemetry);
  }, [isOpen, telemetry, commandHistory]);

  // Read through a ref so the working copy resets only when the dialog opens
  // or the source brain changes. The host config (and with it this callback's
  // identity) legitimately rebuilds mid-edit -- docs sidebar toggles, tile
  // installs, asset revision bumps -- and an open draft must survive those.
  const createEditableBrainRef = useRef(createEditableBrain);
  useEffect(() => {
    createEditableBrainRef.current = createEditableBrain;
  }, [createEditableBrain]);

  // Clone brainDef when the source brain changes or the dialog opens
  useEffect(() => {
    if (isOpen && srcBrainDef) {
      const newBrainDef = createEditableBrainRef.current(srcBrainDef);
      setBrainDef(newBrainDef);
      setCurrentPageNumber(1);
      setTotalPageCount(newBrainDef.pages().size());
      // Standing the working copy up is the editor's own change, not the
      // person's: it clears the history and, for a brain holding no rule at
      // all, gives it one to start from through the history so it can be taken
      // straight back.
      commandHistory.runAs(BrainEditOrigin.Editor, () => {
        commandHistory.clear();
        if (brainHoldsNoRule(newBrainDef)) {
          commandHistory.executeCommand(new AddRuleCommand(newBrainDef.pages().get(0) as BrainPageDef));
        }
      });
      // Everything on the history from here on is the user's own work.
      setOpeningDepth(commandHistory.undoDepth());
      setIsConfirmingDiscard(false);
      setRevealRule(undefined);
    } else if (!isOpen) {
      // Clear working copy when dialog closes
      setBrainDef(undefined);
      commandHistory.runAs(BrainEditOrigin.Editor, () => commandHistory.clear());
      setOpeningDepth(0);
      setIsConfirmingDiscard(false);
      setRevealRule(undefined);
    }
  }, [isOpen, srcBrainDef, commandHistory]);

  useEffect(() => {
    return onBrainClipboardChanged(() => setHasBrainClipboard(hasBrainInClipboard()));
  }, []);

  const handleCopyBrain = useCallback(() => {
    if (brainDef) {
      copyBrainToClipboard(brainDef);
      toast.success("Brain copied");
    }
  }, [brainDef]);

  const handlePasteBrain = useCallback(() => {
    if (!brainDef) return;
    const json = getBrainFromClipboard();
    if (!json) return;
    const extraCatalogs = tileCatalogs ? List.from(tileCatalogs) : undefined;
    const command = new ReplaceBrainCommand(brainDef, json, extraCatalogs);
    commandHistory.executeCommand(command);
    toast.success("Brain pasted");
  }, [brainDef, commandHistory, tileCatalogs]);

  useEffect(() => {
    if (brainDef) {
      const onBrainChanged = ({
        what,
        pageWhat,
        ruleWhat,
      }: {
        what: string;
        pageWhat?: unknown;
        ruleWhat?: unknown;
      }) => {
        if (what === "page_added") {
          setTotalPageCount(brainDef.pages().size());
          setPageChangeCounter((c) => c + 1);
          if (currentPageNumber === 0) {
            setCurrentPageNumber(1);
          }
        } else if (what === "page_removed") {
          setTotalPageCount(brainDef.pages().size());
          setPageChangeCounter((c) => c + 1);
          setCurrentPageNumber((prev) => Math.min(prev, brainDef.pages().size()));
        } else if (what === "brain_replaced") {
          setTotalPageCount(brainDef.pages().size());
          setPageChangeCounter((c) => c + 1);
          setCurrentPageNumber(1);
        }
      };

      const unsub = brainDef.events().on("brain_changed", onBrainChanged);
      return () => {
        unsub();
      };
    }
  }, [brainDef, currentPageNumber]);

  const handleSubmit = useCallback(() => {
    onSubmit?.(brainDef ? detachedBrainSnapshot(brainDef) : createEditableBrain());
  }, [brainDef, onSubmit, createEditableBrain]);

  const holdsDiscardableEdits = chrome.closeConfirmsDiscard && hasDiscardableEdits({ undoDepth, openingDepth });

  const takeKeyboard = useCallback(() => takePageGridKeyboard(document), []);

  // What the side region's tenant edits: the working copy standing right now,
  // the history the editor's own undo runs through, the way into the rule an
  // edit landed on, and the way to hand the keyboard back to the page.
  const editedBrain = useMemo(
    () => (brainDef === undefined ? undefined : { brainDef, history: commandHistory, reveal, takeKeyboard }),
    [brainDef, commandHistory, reveal, takeKeyboard]
  );

  const rulesRegion = (
    <LatchedBrainRulesRegion shownPage={shownPage} isAway={rulesAreAway}>
      {currentPageDef === undefined ? null : (
        <ArmedTargetProvider value={armedTargetController}>
          <MarkedRuleProvider value={markedRule}>
            <BrainPageEditor
              key={`${currentPageNumber}-${pageChangeCounter}`}
              pageDef={currentPageDef as BrainPageDef}
              commandHistory={commandHistory}
              zoom={zoom}
              revealRule={revealRule}
              editMarks={editMarks}
            />
          </MarkedRuleProvider>
        </ArmedTargetProvider>
      )}
    </LatchedBrainRulesRegion>
  );

  /**
   * Close the editor, first asking the user to confirm when a modal session
   * holds work the close would lose. A continuous session closes without
   * asking.
   */
  const requestDiscardingClose = useCallback(() => {
    if (!holdsDiscardableEdits) {
      onOpenChange(false);
      return;
    }
    discardReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setIsConfirmingDiscard(true);
  }, [holdsDiscardableEdits, onOpenChange]);

  const footerButtonClasses = cn("rounded-lg", isSlim && "pointer-coarse:min-h-10");

  // Every control the footer can stand; the session's chrome picks which stand, and in what order.
  const footerControls: Record<BrainEditorFooterControl, ReactNode> = {
    cancel: (
      <Button
        key="cancel"
        variant="cancel"
        className={footerButtonClasses}
        onClick={requestDiscardingClose}
        title="Discard Changes"
      >
        Cancel
      </Button>
    ),
    submit: (
      <Button
        key="submit"
        title="Save Changes"
        aria-label="Save changes"
        className={footerButtonClasses}
        onClick={handleSubmit}
        disabled={!brainDef}
      >
        OK
      </Button>
    ),
    close: (
      <Button
        key="close"
        title="Close"
        aria-label="Close the brain editor"
        className={footerButtonClasses}
        onClick={() => onOpenChange(false)}
      >
        Close
      </Button>
    ),
  };

  const handleConfirmDiscard = useCallback(() => {
    discardReturnFocusRef.current = null;
    setIsConfirmingDiscard(false);
    onOpenChange(false);
  }, [onOpenChange]);

  /** Ready the editor for another page a menu moves to: its rules in sight, and the keyboard left to its landing. */
  const landOnNewPage = () => {
    landsOnNewPageRef.current = true;
    showRules();
  };

  const handleInsertPageAfterCurrentClick = () => {
    landOnNewPage();
    if (brainDef && totalPageCount > 0) {
      const currentIndex = currentPageNumber - 1;
      const command = new AddPageCommand(brainDef, currentIndex + 1);
      commandHistory.executeCommand(command);
      setCurrentPageNumber(currentIndex + 2); // Move to the newly added page
    } else if (brainDef && totalPageCount === 0) {
      // If no pages exist, just append a new page
      const command = new AddPageCommand(brainDef, undefined);
      commandHistory.executeCommand(command);
      setCurrentPageNumber(1);
    }
  };

  const handleInsertPageBeforeCurrentClick = () => {
    landOnNewPage();
    if (brainDef && totalPageCount > 0) {
      const currentIndex = currentPageNumber - 1;
      const command = new AddPageCommand(brainDef, currentIndex);
      commandHistory.executeCommand(command);
      setCurrentPageNumber(currentIndex + 1); // Move to the newly added page
    } else if (brainDef && totalPageCount === 0) {
      // If no pages exist, just append a new page
      const command = new AddPageCommand(brainDef, undefined);
      commandHistory.executeCommand(command);
      setCurrentPageNumber(1);
    }
  };

  const handleRemovePageClick = () => {
    landOnNewPage();
    if (brainDef && totalPageCount > 0) {
      const pageIndexToRemove = currentPageNumber - 1;

      // Special case: if this is the last remaining page, use ReplaceLastPageCommand
      if (totalPageCount === 1) {
        const command = new ReplaceLastPageCommand(brainDef, pageIndexToRemove);
        commandHistory.executeCommand(command);
      } else {
        const command = new RemovePageCommand(brainDef, pageIndexToRemove);
        commandHistory.executeCommand(command);
      }

      // Immediately update state to reflect the change
      const newPageCount = brainDef.pages().size();
      setTotalPageCount(newPageCount);
      setPageChangeCounter((c) => c + 1);
      setCurrentPageNumber((prev) => Math.min(prev, newPageCount));
    }
  };

  /**
   * Move to page `pageNumber` from a menu, which the menu's close then leaves
   * the keyboard alone for: the page opening takes it onto its own selection.
   */
  const goToPageFromMenu = (pageNumber: number) => {
    if (pageNumber === currentPageNumber) showRules();
    else landOnNewPage();
    setCurrentPageNumber(pageNumber);
  };

  /**
   * A page menu closing. A close that follows a move to another page leaves the
   * keyboard where that page's own landing puts it; every other close hands the
   * keyboard back to the control the menu was opened from, as Radix does.
   */
  const handlePageMenuCloseAutoFocus = (event: Event) => {
    if (!landsOnNewPageRef.current) return;
    landsOnNewPageRef.current = false;
    event.preventDefault();
  };

  const handleUndo = useCallback(() => commandHistory.undo(), [commandHistory]);
  const handleRedo = useCallback(() => commandHistory.redo(), [commandHistory]);

  // The armed target carries closures from the arming components, which are
  // remounted on a page switch or page-editor key bump. Disarm at those
  // boundaries so a stale target never survives them. A marked rule is let go
  // there too, as it is where another working copy stands, keeping its steps.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the brain, currentPageNumber and pageChangeCounter are intentional trigger signals
  useEffect(() => {
    disarmTileTarget();
    letMarkedRuleGo();
  }, [brainDef, currentPageNumber, pageChangeCounter, disarmTileTarget, letMarkedRuleGo]);

  // Rules that go out of sight close the picker and let a marked rule go, keeping
  // its steps.
  useEffect(() => {
    if (!rulesAreAway) return;
    disarmTileTarget();
    letMarkedRuleGo();
  }, [rulesAreAway, disarmTileTarget, letMarkedRuleGo]);

  // The keyboard never stays on what has gone out of sight. As the rules come back
  // it goes to the cell their selection rests on, unless something in sight holds it.
  const rulesWereAwayRef = useRef(rulesAreAway);
  useLayoutEffect(() => {
    if (rulesWereAwayRef.current === rulesAreAway) return;
    rulesWereAwayRef.current = rulesAreAway;
    const isLost = rulesAreAway
      ? document.activeElement?.closest(`[${kBrainRulesAttribute}]`) != null
      : keyboardIsUnheld() || (keyboardIsInSidePanel() && !isSidePanelShown);
    if (isLost && !takePageGridKeyboard(document)) content?.focus({ preventScroll: true });
  }, [rulesAreAway, isSidePanelShown, content]);

  // A structural change that deletes the armed rule invalidates the target's
  // closures; disarm when the armed rule leaves the document.
  useEffect(() => {
    const target = armedTarget.target;
    if (!target) return;
    return target.ruleDef.events().on("rule_deleted", () => {
      disarmTileTarget();
    });
  }, [armedTarget.target, disarmTileTarget]);

  const handleSaveToFile = useCallback(() => {
    if (!brainDef) return;

    try {
      // Serialize the brain to its persisted JSON form
      const json =
        projectNamespace !== undefined ? encodePersistedBrainJson(brainDef, projectNamespace) : brainDef.toJson();
      downloadTextFile(JSON.stringify(json, null, 2), `${brainDef.name()}.brain`);
    } catch (err) {
      console.error("Failed to save brain:", err);
    }
  }, [brainDef, projectNamespace]);

  const handleLoadFromFile = useCallback(async () => {
    const file = await pickFile(".brain");
    if (!file) return;

    try {
      const text = await file.text();

      const extraCatalogs = tileCatalogs ? List.from(tileCatalogs) : undefined;
      const plain = JSON.parse(text) as unknown;
      const loadedBrain: BrainDef =
        projectNamespace !== undefined
          ? deserializePersistedBrainJson(plain, projectNamespace, brainServices!, extraCatalogs)
          : BrainDef.fromJson(brainJsonFromPlain(plain), brainServices!, extraCatalogs);

      if (loadedBrain.pages().size() === 0) {
        loadedBrain.appendNewPage();
      }

      loadedBrain.compile();

      // Read after the picker's wait, so a load lands on the working copy
      // standing once the file is read.
      const workingBrainDef = brainDefRef.current;
      if (!workingBrainDef) return;
      replaceBrainContent(commandHistory, workingBrainDef, loadedBrain, extraCatalogs);
    } catch (err) {
      console.error("Failed to load brain:", err);
    }
  }, [commandHistory, brainServices, tileCatalogs, projectNamespace]);

  const handleLoadDefault = useCallback(() => {
    if (!brainDef) return;
    const defaultBrain = getDefaultBrain?.();
    if (!defaultBrain) return;

    const extraCatalogs = tileCatalogs ? List.from(tileCatalogs) : undefined;
    const cloned = defaultBrain.clone(extraCatalogs);
    if (cloned.pages().size() === 0) {
      cloned.appendNewPage();
    }
    cloned.compile();

    replaceBrainContent(commandHistory, brainDef, cloned, extraCatalogs);
  }, [brainDef, getDefaultBrain, commandHistory, tileCatalogs]);

  // What the editor's menu holds, in the groups it stands in.
  const brainActions: readonly (readonly BrainMenuAction[])[] = [
    [
      {
        key: "load-default",
        label: "Load Default Brain",
        icon: <RotateCcw />,
        isDisabled: !getDefaultBrain,
        run: handleLoadDefault,
      },
      { key: "load-file", label: "Load Brain from File", icon: <Upload />, run: handleLoadFromFile },
      {
        key: "save-file",
        label: "Save Brain to File",
        icon: <Download />,
        isDisabled: !brainDef,
        run: handleSaveToFile,
      },
      {
        key: "print",
        label: "Print Brain",
        icon: <Printer />,
        isDisabled: !brainDef,
        run: () => setIsPrintDialogOpen(true),
      },
    ],
    [
      { key: "copy", label: "Copy Brain", icon: <Copy />, isDisabled: !brainDef, run: handleCopyBrain },
      {
        key: "paste",
        label: "Paste Brain",
        icon: <ClipboardPaste />,
        isDisabled: !brainDef || !hasBrainClipboard,
        run: handlePasteBrain,
      },
    ],
    [
      {
        key: "add-page-before",
        label: "Add Page Before",
        icon: (
          <>
            <ChevronLeft />
            <Plus />
          </>
        ),
        run: handleInsertPageBeforeCurrentClick,
      },
      {
        key: "add-page-after",
        label: "Add Page After",
        icon: (
          <>
            <Plus />
            <ChevronRight />
          </>
        ),
        run: handleInsertPageAfterCurrentClick,
      },
    ],
    [{ key: "delete-page", label: "Delete Page", icon: <Minus />, isDestructive: true, run: handleRemovePageClick }],
  ];

  // The history chord, wherever in the editor it is pressed but in a text field
  // that keeps it. A press whose default a surface below has already prevented
  // takes no step.
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const step = decideHistoryShortcut({
        key: e.key,
        withCommand: e.metaKey || e.ctrlKey,
        withShift: e.shiftKey,
      });
      if (step === undefined || keepsHistoryKeys(e.target)) return;
      e.preventDefault();
      if (step === "undo") handleUndo();
      else handleRedo();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, handleUndo, handleRedo]);

  // Close the docs sidebar when the brain editor leaves the screen, whether the
  // host renders the dialog closed or unmounts it outright.
  useEffect(() => {
    if (!isOpen) return;
    return () => closeDocs?.();
  }, [isOpen, closeDocs]);

  return (
    <>
      {/* When the docs sidebar is open the dialog switches to non-modal so
          focus can reach the sidebar. Radix skips its overlay in non-modal
          mode, so we render a standalone backdrop to keep the dimming. */}
      {isOpen && isDocsOpen && <div className={`fixed inset-0 ${kDialogChromeLayer} bg-black/80`} aria-hidden="true" />}
      <Dialog open={isOpen} onOpenChange={onOpenChange} modal={!isDocsOpen}>
        <DialogContent
          {...{ [kEditorContentAttribute]: "" }}
          ref={setContent}
          className={cn(
            // What `kPutAwayAttribute` puts away is decided by the editor's own height.
            "[container:brain-editor/size] flex flex-col bg-card overflow-hidden",
            shape.window === "roomy" ? kRoomyDialogClasses : kFillingDialogClasses,
            shape.window === "low" && "gap-1 border-0 p-1"
          )}
          onInteractOutside={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          onFocusOutside={(e) => e.preventDefault()}
          // The dialog opens holding the keyboard itself; the page grid takes it
          // as soon as its selection has a cell to rest on.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
          }}
          // The keyboard goes back to whatever held it when the editor opened,
          // without moving the view; an opener that stopped rendering gives way
          // to the container it stood in, and then to the page's main landmark.
          // A content still standing means this pass belongs to the swap the
          // documentation panel triggers, whose replacement content already
          // holds the keyboard, not to the editor closing.
          onCloseAutoFocus={(e) => {
            if (editorContentStands(document)) {
              e.preventDefault();
              return;
            }
            const returnTo = returnFocusTarget(openerReturnFocusRef.current, document);
            openerReturnFocusRef.current = [];
            if (returnTo === null) return;
            e.preventDefault();
            takeReturnFocus(returnTo);
          }}
          // Escape belongs to the tile picker while the keyboard is in it, and
          // closes an open picker from anywhere else in the editor. While a rule
          // is marked it belongs to that rule, and the page puts the rule back.
          // An open documentation panel takes it next and closes, leaving the
          // editor open. Once nothing else claims it, it closes the editor,
          // through the discard confirmation when a modal session holds user
          // work.
          onEscapeKeyDown={(e) => {
            // In a name being edited it takes the edit back, and closes nothing.
            if (nameFieldHoldsKeyboard()) {
              e.preventDefault();
              return;
            }
            const isInDocs = isDocsOpen && !document.activeElement?.closest(`[${kEditorContentAttribute}]`);
            if ((ruleIsMarked || armedTarget.target) && !isInDocs) {
              e.preventDefault();
              if (armedTarget.target && !keyboardIsInTilePicker()) disarmTileTarget();
              return;
            }
            if (isDocsOpen) {
              e.preventDefault();
              closeDocs?.();
              return;
            }
            if (holdsDiscardableEdits) {
              e.preventDefault();
              requestDiscardingClose();
            }
          }}
          hideClose
        >
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 top-0 ${kDialogChromeLayer} h-0.75`}
            style={{ background: brandStripBackground }}
          />
          <BrainEditorHeader
            isSlim={isSlim}
            brainDef={brainDef}
            pageDef={currentPageDef as BrainPageDef | undefined}
            pageNumber={currentPageNumber}
            pageCount={totalPageCount}
            commandHistory={commandHistory}
            canUndo={canUndo}
            canRedo={canRedo}
            docs={toggleDocs && { isOpen: isDocsOpen, toggle: toggleDocs }}
            sidePanel={
              sidePanel && {
                isOpen: isSidePanelShown,
                isInRulesPlace: shape.sidePanelPlace === "in-rules-place",
                toggle: (isByTouch) => showSidePanel(!isSidePanelShown, isByTouch),
                label: sidePanel.label,
                icon: sidePanel.icon,
              }
            }
            actions={brainActions}
            onStepToPage={setCurrentPageNumber}
            onChoosePage={goToPageFromMenu}
            onPageMenuCloseAutoFocus={handlePageMenuCloseAutoFocus}
          />
          {sidePanel ? (
            <div className={sidePanelLayoutClasses(shape.sidePanelPlace)}>
              {rulesRegion}
              <EditedBrainProvider value={editedBrain}>
                <BrainEditorSidePanel
                  isOpen={isSidePanelShown}
                  place={shape.sidePanelPlace}
                  content={sidePanel.content}
                />
              </EditedBrainProvider>
            </div>
          ) : (
            rulesRegion
          )}
          <DialogFooter
            {...{ [kPutAwayAttribute]: "picker" }}
            className={
              isSlim
                ? "flex-row items-center justify-between gap-2 sm:justify-between"
                : "pt-3 border-t border-border flex-row flex-wrap items-center gap-2 sm:justify-between"
            }
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs text-muted-foreground whitespace-nowrap">{Math.round(zoom * 100)}%</span>
              <Slider
                className={isSlim ? "h-10 w-24" : "w-32"}
                min={0.5}
                max={3}
                step={0.1}
                value={[zoom]}
                onValueChange={([v]) => setZoom(v)}
                aria-label="Zoom level"
              />
            </div>
            <div className="flex gap-2">{chrome.footerControls.map((control) => footerControls[control])}</div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {brainDef && (
        <BrainPrintDialog isOpen={isPrintDialogOpen} onOpenChange={setIsPrintDialogOpen} brainDef={brainDef} />
      )}
      <Dialog
        open={isConfirmingDiscard}
        onOpenChange={(open) => {
          if (!open) setIsConfirmingDiscard(false);
        }}
      >
        <DialogContent
          className="max-w-sm rounded-2xl"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            keepEditingRef.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            const returnTo = discardReturnFocusRef.current;
            discardReturnFocusRef.current = null;
            if (!returnTo || !returnTo.isConnected) return;
            e.preventDefault();
            returnTo.focus();
          }}
          hideClose
        >
          <DialogHeader>
            <DialogTitle>Discard your changes?</DialogTitle>
            <DialogDescription>
              This brain has changes that have not been saved. Closing the editor now loses them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="destructive" className="rounded-lg" onClick={handleConfirmDiscard}>
              Discard changes
            </Button>
            <Button ref={keepEditingRef} className="rounded-lg" onClick={() => setIsConfirmingDiscard(false)}>
              Keep editing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
