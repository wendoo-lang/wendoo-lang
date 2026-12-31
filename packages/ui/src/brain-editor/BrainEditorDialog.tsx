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
  Upload,
} from "lucide-react";
import {
  type CSSProperties,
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
import { DialogSurface } from "../ui/dialog-surface";
import { Slider } from "../ui/slider";
import { ArmedTargetProvider, type ArmedTileTarget, useArmedTargetState } from "./ArmedTargetContext";
import { useBrainEditorConfig } from "./BrainEditorContext";
import {
  BrainEditorHeader,
  type BrainExport,
  type HeaderMenuActions,
  kEditorDescriptionId,
  kEditorTitleId,
  nameFieldHoldsKeyboard,
} from "./BrainEditorHeader";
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
import { type EditedBrain, type EditedBrainPlace, EditedBrainProvider } from "./EditedBrainContext";
import { addEditMarks, type EditMarks, watchEditMarks } from "./edit-marks";
import { createEditTelemetryBatcher } from "./edit-telemetry";
import { kSurfaceInsetVar, useAreaPlace } from "./editor-area";
import { decideEditorEscape } from "./editor-escape";
import { keyboardPlace, useKeyboardKept } from "./editor-keyboard";
import { kAreaLayer, kDialogChromeLayer } from "./editor-layers";
import { deriveEditorMode, type EditorMode } from "./editor-mode";
import {
  editorContentStands,
  kEditorAreaAttribute,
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
import { useTypingPlace } from "./hooks/useTypingPlace";
import { MarkedRuleProvider, useMarkedRuleState } from "./MarkedRuleContext";
import { kPanelUnderRulesHeight, type PanelUnderRules, PanelUnderRulesRegion } from "./PanelUnderRules";
import { keyboardIsUnheld, takePageGridKeyboard } from "./page-grid-selection";
import { kPutAwayAttribute } from "./put-away";
import type { RuleReveal } from "./rule-reveal";
import { kBrainRulesAttribute } from "./rules-region";
import { keyboardIsInSidePanel, kSidePanelRegionId, sidePanelLayoutClasses } from "./side-panel";
import {
  kOpeningPanelShare,
  kPanelHeight,
  kPanelShareVar,
  panelShareValue,
  type SplitStand,
  splitStand,
} from "./split";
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

/** The editor in an area of the page, which {@link useAreaPlace} gives its place. */
const kAreaClasses = `fixed ${kAreaLayer} outline-none`;

/** The zoom of the rules as a host keeps it, 1 being their own size. */
export interface KeptZoom {
  /** Between 0.5 and 3. */
  readonly value: number;
  /** Called with the zoom the person chose, for the host to give back as `value`. */
  readonly onChange: (zoom: number) => void;
}

/** The share of the height a side panel below the rules has, as a host keeps it. */
export interface KeptPanelShare {
  /** Between 0 and 1. The editor keeps a least height for the rules and for the panel, whatever it is. */
  readonly value: number;
  /** Called with the share the person chose, for the host to give back as `value`. */
  readonly onChange: (share: number) => void;
}

/** Something of the host's own that stands over an editor in an area of the page. */
export interface SurfaceOverEditor {
  /**
   * Whether it takes the page from the editor, which is then out of reach of the
   * pointer, Tab and a screen reader, with its tile picker closed and a marked rule
   * let go. Move the keyboard into the surface yourself.
   */
  readonly isModal: boolean;
  /**
   * The width it takes from the editor at the right edge of the window, as a CSS
   * length. The editor ends where it begins. Absent for one that covers the editor.
   */
  readonly rightInset?: string | undefined;
  /**
   * Called on Escape, once neither the tile picker, a marked rule nor the
   * documentation takes the key. Settle where the keyboard goes yourself.
   */
  readonly onClose: () => void;
}

/** The tile picker of an editor while it is open, for the editor's host. */
export interface OpenTilePicker {
  /** Closes it, as its own close button does. */
  close(): void;
}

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
   * brain to edit. The row spans the dialog, 48 px high, or 40 px in an
   * editor short of room, on `--color-background`, above the header's `--color-card`. Content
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
  /** What the host can export the brain as, beside the editor's own Save to File. The brain menu lists it last. */
  brainExports?: readonly BrainExport[] | undefined;
  /**
   * The element of the page the editor covers, in place of a dialog over the
   * window. The editor takes its shape from it, is not modal there, and leaves the
   * rest of the page in use. Make what it covers inert yourself. Giving or taking
   * the element away while the editor stands open turns it from one into the other,
   * with everything in it kept. Null and undefined are a dialog.
   */
  area?: HTMLElement | null | undefined;
  /**
   * True to let what `area` holds show through between the rules, and faintly
   * through them. A dialog keeps solid grounds.
   */
  isSeeThrough?: boolean | undefined;
  /** What the host stands over the editor in its `area`, while it does. A dialog has nothing over it. */
  surfaceOver?: SurfaceOverEditor | undefined;
  /**
   * The zoom, where the host keeps it: it is the one the editor opens at, and one
   * for every brain. Without it the editor keeps one of its own for as long as it is mounted.
   */
  zoom?: KeptZoom | undefined;
  /** The share of a side panel below the rules, where the host keeps it, as it may the `zoom`. */
  panelShare?: KeptPanelShare | undefined;
  /**
   * What the host stands under the rules, as wide as they are. Its bar is there for
   * as long as this is given. Open, it takes its height from the lower end of the rules,
   * which stay where they are. While the tile picker is open it is shut.
   */
  panelUnderRules?: PanelUnderRules | undefined;
  /**
   * Called with the brain being edited as the editor opens, with another object as
   * it shows another brain, and with undefined as it closes. Give it to an
   * `EditedBrainProvider` around a panel of the host's own outside the editor.
   */
  onEditedBrain?: ((editedBrain: EditedBrain | undefined) => void) | undefined;
  /**
   * Called as the tile picker opens, and with undefined as it closes, before either
   * is painted. A host short of room can give the editor's `area` more meanwhile.
   */
  onTilePicker?: ((picker: OpenTilePicker | undefined) => void) | undefined;
  /**
   * True for an editor that leaves the keyboard with what holds it in the page around
   * its `area` as it opens. Where nothing does, and in a dialog, the editor takes it.
   */
  leavesKeyboard?: boolean | undefined;
  /**
   * Asked as the editor has closed for the element that takes the keyboard. With
   * none, or nothing of the kind in the document, it goes to what held it as the
   * editor opened.
   */
  returnFocusTo?: (() => HTMLElement | null | undefined) | undefined;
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
  /** A modal session ends as it closes. */
  neverCloses?: false | undefined;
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
  /**
   * True for an editor that the person cannot close while it stands in its `area`.
   * No row of it then has a close button, and Escape is the page's once nothing in
   * the editor takes it. A dialog closes all the same.
   */
  neverCloses?: boolean | undefined;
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
 * Brain editor: the rules of a page, and a header with the pages, undo and redo,
 * and a menu to copy, paste, save, load and print the brain. Edits are made on the working copy of a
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
  const { isOpen, onOpenChange, srcBrainDef, onChange, topRow, givenBrainName, onEditedBrain, returnFocusTo } = props;
  const area = props.area ?? null;
  const isInArea = area !== null;
  const isSeeThrough = isInArea && props.isSeeThrough === true;
  const surfaceOver = isInArea ? props.surfaceOver : undefined;
  const isOutOfReach = surfaceOver?.isModal === true;
  const onSubmit = props.continuous === true ? undefined : props.onSubmit;
  const keptState = props.continuous === true ? props.editingState : undefined;
  const chrome = brainEditorChrome(props);
  const [content, setContent] = useState<HTMLElement | null>(null);
  const rightInset = surfaceOver?.rightInset;
  const shape = useEditorShape(area);
  /** Whether the rows around the rules are 40 px high with little around them, in an editor short of room. */
  const isTight = shape.window !== "roomy";
  useAreaPlace(content, area);
  const { docsIntegration, sidePanel, brainServices, tileCatalogs, projectNamespace, telemetry } =
    useBrainEditorConfig();
  const isDocsOpen = docsIntegration?.isOpen ?? false;
  const toggleDocs = docsIntegration?.toggle;
  const closeDocs = docsIntegration?.close;
  // An open documentation panel and the page around an area are both in use beside the editor.
  const isModal = !isInArea && !isDocsOpen;
  const hold = useMemo(() => ({ isModal, hasBackdrop: !isInArea, keepsTab: !isInArea }), [isModal, isInArea]);
  useKeyboardKept(isModal ? null : content);
  /** The side panel, unless the host stands it outside. */
  const panelInside = sidePanel?.outsideId === undefined ? sidePanel : undefined;
  const { isShown: isSidePanelShown, noteShown: noteSidePanelShown } = useShownSidePanel(
    isOpen,
    { isOpen: panelInside?.isOpen ?? false, isOpenByDefault: panelInside?.isOpenByDefault ?? false },
    panelInside && shape.sidePanelPlace
  );
  // The armed target of the tile picker and the marked rule, shared with the rule
  // and tile editors. One of them stands at a time: arming lets the marked rule
  // go here, and marking a rule disarms the picker in the page.
  const armedTarget = useArmedTargetState();
  const { arm: armTileTarget, disarm: disarmTileTarget } = armedTarget;

  // How a side panel below the rules shares their height.
  const isSidePanelBelow = isSidePanelShown && shape.sidePanelPlace === "below";
  const [ownPanelShare, setOwnPanelShare] = useState(kOpeningPanelShare);
  const panelShare = props.panelShare?.value ?? ownPanelShare;
  const setPanelShare = props.panelShare?.onChange ?? setOwnPanelShare;
  const [isPanelAlone, setIsPanelAlone] = useState(false);
  if (isPanelAlone && !(isOpen && isSidePanelBelow)) setIsPanelAlone(false);
  const [draggedStand, setDraggedStand] = useState<SplitStand>();
  const keyboardIsFor = useTypingPlace(content);
  const panelStand =
    draggedStand ?? splitStand({ keyboardIsFor, pickerIsOpen: armedTarget.target !== null, isPanelAlone });

  /** Shows or hides the side panel for the person. Below the rules it takes the place of an open tile picker. */
  const showSidePanel = (isShown: boolean, isByTouch: boolean) => {
    if (isShown && shape.sidePanelPlace === "below") disarmTileTarget();
    noteSidePanelShown(isShown);
    sidePanel?.setOpen(isShown, isByTouch);
  };
  // True while the side panel stands in the rules' place, or has it as well as its own below them.
  const rulesAreAway =
    isSidePanelShown && (shape.sidePanelPlace === "in-rules-place" || (isSidePanelBelow && panelStand === "panel"));
  /** Shows the rules, where the side panel has their place. */
  const showRules = () => {
    if (!rulesAreAway) return;
    if (isSidePanelBelow) setIsPanelAlone(false);
    else showSidePanel(false, false);
  };
  const isClosedFromTitleRef = useRef(false);
  /** Closes the side panel from its title row, and gives the keyboard to its button in the header. */
  const closeFromTitle = () => {
    isClosedFromTitleRef.current = true;
    showSidePanel(false, false);
  };
  useLayoutEffect(() => {
    if (isSidePanelShown || !isClosedFromTitleRef.current) return;
    isClosedFromTitleRef.current = false;
    content
      ?.querySelector<HTMLElement>(`button[aria-controls="${kSidePanelRegionId}"]`)
      ?.focus({ preventScroll: true });
  }, [isSidePanelShown, content]);
  // Told of the content: a title row alone does not show it.
  const isPanelContentShown = isOpen && isSidePanelShown && !(isSidePanelBelow && panelStand === "title");
  const onContentShown = panelInside?.onContentShown;
  useEffect(() => onContentShown?.(isPanelContentShown), [onContentShown, isPanelContentShown]);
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
  const markedRule = useMarkedRuleState(commandHistory);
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
  const [ownZoom, setOwnZoom] = useState(1);
  const zoom = props.zoom?.value ?? ownZoom;
  const setZoom = props.zoom?.onChange ?? setOwnZoom;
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
  useEffect(() => state?.resolveTiles(), [state, tileCatalogs]);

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

  // Told in a layout pass, so that a panel of the host's shows the same brain as the rules in the next paint.
  const toldBrain = isOpen ? editedBrain : undefined;
  const onEditedBrainRef = useRef(onEditedBrain);
  onEditedBrainRef.current = onEditedBrain;
  useLayoutEffect(() => onEditedBrainRef.current?.(toldBrain), [toldBrain]);
  useLayoutEffect(() => () => onEditedBrainRef.current?.(undefined), []);

  const { panelUnderRules, onTilePicker } = props;
  const pickerIsOpen = armedTarget.target !== null;
  const onTilePickerRef = useRef(onTilePicker);
  onTilePickerRef.current = onTilePicker;
  useLayoutEffect(() => {
    if (!pickerIsOpen) return;
    onTilePickerRef.current?.({ close: disarmTileTarget });
    return () => onTilePickerRef.current?.(undefined);
  }, [pickerIsOpen, disarmTileTarget]);
  const isPanelUnderRulesShut = panelUnderRules !== undefined && (pickerIsOpen || !panelUnderRules.isOpen);
  const rulesRegion = (
    <LatchedBrainRulesRegion
      shownPage={shownPage}
      isAway={rulesAreAway}
      isFlush={isInArea}
      isSeeThrough={isSeeThrough}
      underRules={
        panelUnderRules && (
          <PanelUnderRulesRegion panel={panelUnderRules} isGivingWay={pickerIsOpen} onClosePicker={disarmTileTarget} />
        )
      }
    >
      {state === undefined || shownPage === undefined || currentPageDef === undefined ? null : (
        <ArmedTargetProvider value={armedTargetController}>
          <MarkedRuleProvider value={markedRule}>
            <BrainPageEditor
              key={shownPage.key}
              pageDef={currentPageDef}
              commandHistory={commandHistory}
              zoom={zoom}
              onZoomChange={setZoom}
              revealRule={revealRule}
              editMarks={editMarks}
              openingScroll={state.scroll()}
              onScroll={(place) => state.noteScroll(currentPageDef, place)}
              shutPanelHeight={isPanelUnderRulesShut ? kPanelUnderRulesHeight : undefined}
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

  const footerButtonClasses = cn("rounded-lg", isTight && "pointer-coarse:min-h-10");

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
   * A menu of the header closing. A close that follows a move to another page leaves the
   * keyboard where that page's own landing puts it; every other close hands the
   * keyboard back to the control the menu was opened from, as Radix does.
   */
  const handleMenuCloseAutoFocus = (event: Event) => {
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

  // Rules that go out of sight or out of reach close the picker and let a marked
  // rule go, keeping its steps.
  const rulesAreOutOfUse = rulesAreAway || isOutOfReach;
  useEffect(() => {
    if (!rulesAreOutOfUse) return;
    disarmTileTarget();
    letMarkedRuleGo();
  }, [rulesAreOutOfUse, disarmTileTarget, letMarkedRuleGo]);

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

  // The keyboard comes to an editor that turns modal, and to one whose documentation
  // closes with it.
  const wasModalRef = useRef(isModal);
  useEffect(() => {
    const turnedModal = isModal && !wasModalRef.current;
    wasModalRef.current = isModal;
    if (!turnedModal || content === null) return;
    const place = keyboardPlace();
    if (place !== "editor" && place !== "popup" && !takePageGridKeyboard(document)) {
      content.focus({ preventScroll: true });
    }
  }, [isModal, content]);
  const docsWereOpenRef = useRef(isDocsOpen);
  useEffect(() => {
    const haveClosed = docsWereOpenRef.current && !isDocsOpen;
    docsWereOpenRef.current = isDocsOpen;
    if (haveClosed && content !== null && keyboardIsUnheld() && !takePageGridKeyboard(document)) {
      content.focus({ preventScroll: true });
    }
  }, [isDocsOpen, content]);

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

  // What the header's menus do beyond the header itself.
  const menuActions: HeaderMenuActions = {
    "add-page-before": {
      label: "Add Page Before",
      icon: (
        <>
          <ChevronLeft />
          <Plus />
        </>
      ),
      run: handleInsertPageBeforeCurrentClick,
    },
    "add-page-after": {
      label: "Add Page After",
      icon: (
        <>
          <Plus />
          <ChevronRight />
        </>
      ),
      run: handleInsertPageAfterCurrentClick,
    },
    "delete-page": { label: "Delete Page", icon: <Minus />, isDestructive: true, run: handleRemovePageClick },
    "undo-all-changes": keptState && {
      label: "Undo All Changes",
      icon: <History />,
      isDisabled: state?.canUndoAllChanges() !== true,
      run: () => state?.undoAllChanges(),
    },
    copy: { label: "Copy Brain", icon: <Copy />, isDisabled: !brainDef, run: handleCopyBrain },
    paste: {
      label: "Paste Brain",
      icon: <ClipboardPaste />,
      isDisabled: !brainDef || !hasBrainClipboard,
      run: handlePasteBrain,
    },
    "save-file": { label: "Save to File", icon: <Download />, isDisabled: !brainDef, run: handleSaveToFile },
    "load-file": { label: "Load from File", icon: <Upload />, run: handleLoadFromFile },
    print: { label: "Print", icon: <Printer />, isDisabled: !brainDef, run: () => setIsPrintDialogOpen(true) },
  };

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
      <Dialog open={isOpen} onOpenChange={onOpenChange} modal={isModal}>
        <DialogSurface
          {...{ [kEditorContentAttribute]: "", ...(isInArea && { [kEditorAreaAttribute]: "" }) }}
          ref={setContent}
          isOpen={isOpen}
          hold={hold}
          isBare={isInArea}
          inert={isOutOfReach}
          style={{ [kSurfaceInsetVar]: rightInset } as CSSProperties}
          aria-labelledby={kEditorTitleId}
          aria-describedby={kEditorDescriptionId}
          className={cn(
            // What `kPutAwayAttribute` puts away is decided by the editor's own height.
            "[container:brain-editor/size] flex flex-col overflow-hidden",
            !isSeeThrough && "bg-card",
            isInArea ? kAreaClasses : shape.window === "roomy" ? kRoomyDialogClasses : kFillingDialogClasses,
            !isInArea && shape.window === "low" && "gap-1 border-0 p-1"
          )}
          // The editor opens holding the keyboard itself; the page grid takes it
          // as soon as its selection has a cell to rest on.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (isInArea && props.leavesKeyboard === true && !keyboardIsUnheld()) return;
            if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
          }}
          // The keyboard goes to the element the host names, or back to whatever held
          // it when the editor opened, without moving the view; an opener that stopped
          // rendering gives way to the container it stood in, and then to the page's
          // main landmark. What holds it in the page around an area keeps it.
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (editorContentStands(document)) return;
            const opener = openerReturnFocusRef.current;
            openerReturnFocusRef.current = [];
            if (isInArea && !keyboardIsUnheld()) return;
            const returnTo = returnFocusTarget(
              [...returnFocusChain(returnFocusTo?.() ?? null, document), ...opener],
              document
            );
            if (returnTo !== null) takeReturnFocus(returnTo);
          }}
          onEscapeKeyDown={(e) => {
            const effect = decideEditorEscape({
              keyboard: keyboardPlace(),
              isInNameField: nameFieldHoldsKeyboard(),
              isInPicker: keyboardIsInTilePicker(),
              pickerIsOpen: armedTarget.target !== null,
              ruleIsMarked,
              docsAreOpen: isDocsOpen,
              isBesidePage: isInArea,
              isUnderSurface: surfaceOver !== undefined,
              canClose: chrome.canClose,
              closeAsks: holdsDiscardableEdits,
            });
            if (effect === "leave") return;
            e.preventDefault();
            if (effect === "close-picker") disarmTileTarget();
            else if (effect === "put-rule-back") {
              markedRule.steps.takeBack();
              letMarkedRuleGo();
            } else if (effect === "close-docs") closeDocs?.();
            else if (effect === "close-surface") surfaceOver?.onClose();
            else if (effect === "ask-to-discard") requestDiscardingClose();
            else if (effect === "close-editor") onOpenChange(false);
          }}
        >
          {!isInArea && (
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 top-0 ${kDialogChromeLayer} h-0.75`}
              style={{ background: brandStripBackground }}
            />
          )}
          {standsTopRow(topRow) && (
            <BrainEditorTopRow
              window={isInArea ? "area" : shape.window}
              isTight={isTight}
              onClose={chrome.closeButtonPlace === "top-row" ? closeFromButton : undefined}
            >
              {topRow}
            </BrainEditorTopRow>
          )}
          <BrainEditorHeader
            key={brainDef?.id()}
            isTight={isTight}
            isFlush={isInArea}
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
                isOpen: panelInside ? isSidePanelShown : sidePanel.isOpen,
                isInRulesPlace: rulesAreAway,
                toggle: (isByTouch) => {
                  if (panelInside === undefined) sidePanel.setOpen(!sidePanel.isOpen, isByTouch);
                  else if (rulesAreAway) showRules();
                  else showSidePanel(!isSidePanelShown, isByTouch);
                },
                regionId: sidePanel.outsideId,
                label: sidePanel.label,
                icon: sidePanel.icon,
                news: sidePanel.news,
                buttonRef: sidePanel.buttonRef,
              }
            }
            actions={menuActions}
            brainExports={props.brainExports}
            zoom={chrome.zoomPlace === "menu" ? { zoom, onZoomChange: setZoom } : undefined}
            onClose={chrome.closeButtonPlace === "header" ? closeFromButton : undefined}
            onStepToPage={(pageNumber) => {
              showRules();
              state?.showPage(pageNumber);
            }}
            onChoosePage={goToPageFromMenu}
            onMenuCloseAutoFocus={handleMenuCloseAutoFocus}
          />
          {/* The box stands without a side panel too, so that one that comes or goes leaves the rules as they are. */}
          <div
            className={sidePanelLayoutClasses(shape.sidePanelPlace, isInArea)}
            style={{ [kPanelShareVar]: panelShareValue(panelShare) } as CSSProperties}
          >
            {rulesRegion}
            {panelInside && (
              <EditedBrainProvider value={editedBrain}>
                <BrainEditorSidePanel
                  isOpen={isSidePanelShown}
                  place={shape.sidePanelPlace}
                  stand={panelStand}
                  isTypedInOnScreen={keyboardIsFor === "panel"}
                  title={{
                    label: panelInside.label ?? "Side panel",
                    icon: panelInside.icon,
                    newsMark: panelInside.news?.mark,
                    share: panelShare,
                    rulesAreAway,
                    isMovable: keyboardIsFor === undefined,
                    onPress: draggedStand === undefined && panelStand === "title" ? disarmTileTarget : undefined,
                    onDrag: setDraggedStand,
                    onMoved: (to) => {
                      setIsPanelAlone(to.stand === "panel");
                      if (to.stand === "split") setPanelShare(to.share);
                      else if (to.stand === "title") closeFromTitle();
                    },
                    onClose: closeFromTitle,
                  }}
                  content={panelInside.content}
                />
              </EditedBrainProvider>
            )}
            {/* The rules out of sight behind the panel keep the height they come back with, so that a place in them is shown where it will stand. */}
            {isSidePanelBelow && rulesAreAway && (
              <div aria-hidden="true" className="shrink-0" style={{ flexBasis: kPanelHeight }} />
            )}
          </div>
          {chrome.zoomPlace === "footer" && (
            <DialogFooter
              {...{ [kPutAwayAttribute]: "picker" }}
              className={cn(
                "flex-row items-center gap-2 sm:justify-between",
                isTight ? "justify-between" : "flex-wrap border-t border-border pt-3",
                isInArea && "border-t border-border bg-card px-3 py-1.5"
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs text-muted-foreground whitespace-nowrap">{zoomPercent(zoom)}%</span>
                <Slider
                  className={isTight ? "h-10 w-24" : "w-32"}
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
        </DialogSurface>
      </Dialog>
      {brainDef && (
        <BrainPrintDialog
          isOpen={isPrintDialogOpen}
          onOpenChange={setIsPrintDialogOpen}
          brainDef={brainDef}
          name={givenBrainName}
          onReturnKeyboard={() => {
            if (!takePageGridKeyboard(document)) content?.focus({ preventScroll: true });
          }}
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
