import { List } from "@wendoo/core";
import {
  AddPageCommand,
  BrainCommandHistory,
  BrainDef,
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
  History,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Upload,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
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
import { BrainEditorTopRow } from "./BrainEditorTopRow";
import { BrainPageEditor } from "./BrainPageEditor";
import { BrainPrintDialog } from "./BrainPrintDialog";
import { LatchedBrainRulesRegion } from "./BrainRulesRegion";
import {
  copyBrainToClipboard,
  getBrainFromClipboard,
  hasBrainInClipboard,
  onBrainClipboardChanged,
} from "./brain-clipboard";
import { BrainEditingState } from "./brain-editing-state";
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
import { type BrainEditorFooterControl, brainEditorChrome, replaceBrainContent, standsTopRow } from "./editor-session";
import { kZoomRange, zoomPercent } from "./editor-zoom";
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

/** What every host of {@link BrainEditorDialog} passes, whichever kind of session it stands. */
interface BrainEditorDialogCommonProps {
  /**
   * True while the editor stands open. Opening it stands a fresh working copy of
   * `srcBrainDef`, unless the host gives an editing state it keeps.
   */
  isOpen: boolean;
  /** Called with false when the editor closes itself: from its close control, on Escape, or once a discard is confirmed. */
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
  /**
   * What the host stands in a row above the header, such as tabs that choose the
   * brain to edit. The row spans the dialog, 48 px high, or 40 px where the header
   * is slim, on `--color-background`, above the header's `--color-card`. Content
   * takes its height with `h-full`. While the keyboard is in the row, showing
   * another editing state leaves it there. Null, undefined and a boolean stand no
   * row.
   */
  topRow?: ReactNode;
  /**
   * What the host calls the brain, where its own name is to be neither shown nor
   * renamed. A saved file, a print and the dialog's accessible name take this one.
   * The brain itself keeps its name.
   */
  givenBrainName?: string | undefined;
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
  /** Taken by a continuous session alone. */
  editingState?: undefined;
  /** A modal session keeps its footer, which holds OK and Cancel. */
  hideFooter?: false | undefined;
}

/**
 * Props for a continuous {@link BrainEditorDialog}: every edit reaches the host
 * as it is made, and closing hands nothing over and discards nothing. The host
 * takes the edits through `onChange`, or listens on an editing state it keeps.
 */
export type ContinuousBrainEditorDialogProps = BrainEditorDialogCommonProps & {
  /** True for a continuous session. */
  continuous: true;
  /**
   * The state to edit in, which the host made and keeps, in place of
   * `srcBrainDef`. It outlives the editor's closing: opening on it again shows
   * the same rules, page and scroll place, with the history as it was. Giving
   * another one while the editor stands open shows that one instead. With it the
   * editor's menu holds Undo All Changes.
   */
  editingState?: BrainEditingState | undefined;
  /**
   * True for an editor without a footer. The zoom then stands in the editor's
   * menu, and the close button at the end of the top row, or of the header where
   * the host gives no such row.
   */
  hideFooter?: boolean | undefined;
} & (
    | {
        /** Called after each edit, as in any session; a continuous session's edits reach the host through it. */
        onChange: (snapshot: () => BrainDef) => void;
      }
    | {
        editingState: BrainEditingState;
        /**
         * Called after each edit made while the state is shown. Listen with
         * {@link BrainEditingState.watchEdits} to hear of the others as well.
         */
        onChange?: ((snapshot: () => BrainDef) => void) | undefined;
      }
  );

/**
 * Brain editor with page navigation, toolbar (undo/redo, copy, paste, print,
 * docs toggle), and save/load. Edits are made on the working copy of a
 * {@link BrainEditingState}, which carries the source brain's id: the one the
 * host gives, or one the editor makes from `srcBrainDef` as it opens and drops
 * as it closes. Every edit, loading a whole brain included, is a step on that
 * state's undo history.
 *
 * A modal session ({@link BrainEditorDialogProps}) hands the edited brain to
 * `onSubmit` when the user confirms, and asks before a close discards edits. A
 * continuous session ({@link ContinuousBrainEditorDialogProps}) hands each edit
 * to the host as it is made and closes from a single control without asking.
 */
export function BrainEditorDialog(props: BrainEditorDialogProps | ContinuousBrainEditorDialogProps) {
  const { isOpen, onOpenChange, srcBrainDef, onChange, topRow, givenBrainName } = props;
  const onSubmit = props.continuous === true ? undefined : props.onSubmit;
  const keptState = props.continuous === true ? props.editingState : undefined;
  const chrome = brainEditorChrome(props);
  const [content, setContent] = useState<HTMLElement | null>(null);
  const shape = useEditorShape(content, {
    withoutBrainName: givenBrainName !== undefined,
    withCloseButton: chrome.closeButtonPlace === "header",
  });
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

  const tileCatalogsRef = useRef(tileCatalogs);
  tileCatalogsRef.current = tileCatalogs;
  /** An editing state for the present opening alone, on a working copy of `source`, or on an empty brain without one. */
  const makePassingState = (source: BrainDef | undefined) =>
    new BrainEditingState(source ?? BrainDef.emptyBrainDef(brainServices!), {
      tileCatalogs: () => tileCatalogsRef.current,
    });
  const [passingState, setPassingState] = useState(() =>
    keptState === undefined ? makePassingState(srcBrainDef) : undefined
  );
  // The state being edited. A kept one is shown only while the editor stands open.
  const state = keptState === undefined ? passingState : isOpen ? keptState : undefined;
  const stateRef = useRef(state);
  stateRef.current = state;
  const subscribeToState = useCallback((listener: () => void) => state?.subscribe(listener) ?? (() => {}), [state]);
  const readStateVersion = () => state?.version();
  useSyncExternalStore(subscribeToState, readStateVersion, readStateVersion);

  const brainDef = state?.brainDef;
  // The page whose rules the editor is showing. Another object stands for another
  // state, a move to another page, and a change to the page list.
  const shownPage = state?.shownPage();
  const currentPageDef = shownPage?.pageDef;
  const currentPageNumber = shownPage?.pageNumber ?? 0;
  const totalPageCount = shownPage?.pageCount ?? 0;
  // True while a menu is closing on a move to another page, whose own landing
  // takes the keyboard.
  const landsOnNewPageRef = useRef(false);

  // Command history for undo/redo; one that stays empty stands in while no brain does.
  const [idleHistory] = useState(() => new BrainCommandHistory());
  const commandHistory = state?.history ?? idleHistory;
  // An open batch takes no undo and no redo until it closes.
  const batchIsOpen = commandHistory.isBatchOpen();
  const canUndo = !batchIsOpen && commandHistory.canUndo();
  const canRedo = !batchIsOpen && commandHistory.canRedo();
  const undoDepth = commandHistory.undoDepth();
  // The rule the editor has been asked to bring into view, which the page
  // showing it scrolls to as it renders.
  const [revealRule, setRevealRule] = useState<RuleReveal | undefined>(undefined);
  // What the latest edits placed and removed, on whichever page they did.
  const [editMarks, setEditMarks] = useState<readonly EditMarks[] | undefined>(undefined);

  const reveal = useCallback(
    (place: EditedBrainPlace, isAskedByPerson = false) => {
      if (state === undefined || stateRef.current !== state || !state.showPageOfId(place.pageId)) return;
      if (isAskedByPerson) showRulesRef.current();
      if (place.ruleId !== undefined) setRevealRule({ ruleId: place.ruleId, tiles: place.tiles });
    },
    [state]
  );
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
  const [hasBrainClipboard, setHasBrainClipboard] = useState(hasBrainInClipboard);
  const [zoom, setZoom] = useState(1);
  const [isPrintDialogOpen, setIsPrintDialogOpen] = useState(false);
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

  // One object from the editor's opening to its close.
  const openingRef = useRef<object | undefined>(undefined);
  useEffect(() => {
    if (!isOpen) return;
    openingRef.current = {};
    return () => {
      openingRef.current = undefined;
    };
  }, [isOpen]);

  // Hands each edit the history records to the host's current onChange.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    if (state === undefined) return;
    const stopWatching = state.watchEdits((snapshot) => onChangeRef.current?.(snapshot));
    return () => {
      stopWatching();
      setRevealRule(undefined);
      setIsPrintDialogOpen(false);
    };
  }, [state]);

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

  // The host config legitimately rebuilds mid-edit -- docs sidebar toggles, tile
  // installs, asset revision bumps. The brain being edited stands through that,
  // and resolves its tiles against the catalogs of the day.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the catalogs are an intentional trigger signal
  useEffect(() => state?.refreshTileCatalogs(), [state, tileCatalogs]);

  // Stand the state the host keeps in the present opening.
  useEffect(() => {
    if (isOpen && openingRef.current !== undefined) keptState?.showIn(openingRef.current);
  }, [isOpen, keptState]);

  // Without one, stand a passing state on a fresh working copy when the source
  // brain changes or the dialog opens, and drop it when the dialog closes.
  const makePassingStateRef = useRef(makePassingState);
  makePassingStateRef.current = makePassingState;
  useEffect(() => {
    setIsConfirmingDiscard(false);
    if (isOpen && keptState === undefined) {
      if (srcBrainDef === undefined || openingRef.current === undefined) return;
      const passing = makePassingStateRef.current(srcBrainDef);
      passing.showIn(openingRef.current);
      setPassingState(passing);
      // Everything on the history from here on is the user's own work.
      setOpeningDepth(passing.history.undoDepth());
    } else {
      setPassingState(undefined);
      setOpeningDepth(0);
    }
  }, [isOpen, srcBrainDef, keptState]);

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

  const handleSubmit = useCallback(() => {
    onSubmit?.(state ? state.snapshot() : BrainDef.emptyBrainDef(brainServices!));
  }, [state, onSubmit, brainServices]);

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
      {state === undefined || shownPage === undefined || currentPageDef === undefined ? null : (
        <ArmedTargetProvider value={armedTargetController}>
          <MarkedRuleProvider value={markedRule}>
            <BrainPageEditor
              key={shownPage.key}
              pageDef={currentPageDef}
              commandHistory={commandHistory}
              zoom={zoom}
              revealRule={revealRule}
              editMarks={editMarks}
              openingScroll={state.scroll()}
              onScroll={(place) => state.noteScroll(currentPageDef, place)}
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

  const closeFromButton = () => onOpenChange(false);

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
        onClick={closeFromButton}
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
      state?.showPage(currentIndex + 2); // Move to the newly added page
    } else if (brainDef && totalPageCount === 0) {
      // If no pages exist, just append a new page
      const command = new AddPageCommand(brainDef, undefined);
      commandHistory.executeCommand(command);
      state?.showPage(1);
    }
  };

  const handleInsertPageBeforeCurrentClick = () => {
    landOnNewPage();
    if (brainDef && totalPageCount > 0) {
      const currentIndex = currentPageNumber - 1;
      const command = new AddPageCommand(brainDef, currentIndex);
      commandHistory.executeCommand(command);
      state?.showPage(currentIndex + 1); // Move to the newly added page
    } else if (brainDef && totalPageCount === 0) {
      // If no pages exist, just append a new page
      const command = new AddPageCommand(brainDef, undefined);
      commandHistory.executeCommand(command);
      state?.showPage(1);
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
    }
  };

  /**
   * Move to page `pageNumber` from a menu, which the menu's close then leaves
   * the keyboard alone for: the page opening takes it onto its own selection.
   */
  const goToPageFromMenu = (pageNumber: number) => {
    if (pageNumber === currentPageNumber) showRules();
    else landOnNewPage();
    state?.showPage(pageNumber);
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
  // there too, as it is where another state stands, keeping its steps.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page shown is an intentional trigger signal
  useEffect(() => {
    disarmTileTarget();
    letMarkedRuleGo();
  }, [shownPage, disarmTileTarget, letMarkedRuleGo]);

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
      downloadTextFile(JSON.stringify(json, null, 2), `${givenBrainName ?? brainDef.name()}.brain`);
    } catch (err) {
      console.error("Failed to save brain:", err);
    }
  }, [brainDef, givenBrainName, projectNamespace]);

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
      // standing once the file is read. One asked for in a state the host keeps
      // lands in no other.
      const standing = stateRef.current;
      if (standing === undefined || (keptState !== undefined && standing !== keptState)) return;
      replaceBrainContent(standing.history, standing.brainDef, loadedBrain, extraCatalogs);
    } catch (err) {
      console.error("Failed to load brain:", err);
    }
  }, [keptState, brainServices, tileCatalogs, projectNamespace]);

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
    ...(keptState === undefined
      ? []
      : [
          [
            {
              key: "undo-all-changes",
              label: "Undo All Changes",
              icon: <History />,
              isDisabled: state?.canUndoAllChanges() !== true,
              run: () => state?.undoAllChanges(),
            },
          ],
        ]),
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
          {standsTopRow(topRow) && (
            <BrainEditorTopRow
              window={shape.window}
              isSlim={isSlim}
              onClose={chrome.closeButtonPlace === "top-row" ? closeFromButton : undefined}
            >
              {topRow}
            </BrainEditorTopRow>
          )}
          <BrainEditorHeader
            key={brainDef?.id()}
            isSlim={isSlim}
            brainDef={brainDef}
            givenBrainName={givenBrainName}
            pageDef={currentPageDef}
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
            zoom={chrome.zoomPlace === "menu" ? { zoom, onZoomChange: setZoom } : undefined}
            onClose={chrome.closeButtonPlace === "header" ? closeFromButton : undefined}
            onStepToPage={(pageNumber) => state?.showPage(pageNumber)}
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
          {chrome.footerControls.length > 0 && (
            <DialogFooter
              {...{ [kPutAwayAttribute]: "picker" }}
              className={
                isSlim
                  ? "flex-row items-center justify-between gap-2 sm:justify-between"
                  : "pt-3 border-t border-border flex-row flex-wrap items-center gap-2 sm:justify-between"
              }
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs text-muted-foreground whitespace-nowrap">{zoomPercent(zoom)}%</span>
                <Slider
                  className={isSlim ? "h-10 w-24" : "w-32"}
                  min={kZoomRange.min}
                  max={kZoomRange.max}
                  step={0.1}
                  value={[zoom]}
                  onValueChange={([v]) => setZoom(v)}
                  aria-label="Zoom level"
                />
              </div>
              <div className="flex gap-2">{chrome.footerControls.map((control) => footerControls[control])}</div>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      {brainDef && (
        <BrainPrintDialog
          isOpen={isPrintDialogOpen}
          onOpenChange={setIsPrintDialogOpen}
          brainDef={brainDef}
          name={givenBrainName}
        />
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
