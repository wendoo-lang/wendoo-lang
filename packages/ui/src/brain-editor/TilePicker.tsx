import { RuleSide } from "@wendoo/core/brain";
import { tileLabel } from "@wendoo/core/brain/tiles";
import type { Localizer } from "@wendoo/core/localization";
import { type LucideIcon, Search, Trash2, X } from "lucide-react";
import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { readableInk } from "../lib/color";
import { type ArmedTileTarget, markedTile } from "./ArmedTargetContext";
import { BarButton, kBarShadow } from "./BarButton";
import { useBrainEditorConfig, useLocalizer } from "./BrainEditorContext";
import { kPickerWellFill } from "./brain-desk";
import { type EditPointPosition, editPointPositionOf, kEditPointPositions } from "./edit-point";
import { deriveEditorMode, type EditorMode } from "./editor-mode";
import { decideHistoryShortcut, kEditorHistoryWhenEmptyAttribute } from "./history-shortcut";
import type { TileOfferingState } from "./hooks/useTileOffering";
import { usePageGrid } from "./PageGridContext";
import { kPageGridCellAttribute, pageGridCellKey, type RuleMoveDirection } from "./page-grid-model";
import { keyboardIsUnheld } from "./page-grid-selection";
import { pickerKeyEffect } from "./picker-keys";
import { kLowEditorVar, kPutAwayAttribute } from "./put-away";
import { kBrainRulesAttribute } from "./rules-region";
import { type DialPart, dialOptionId, dialParts, TileDial, type TileDialHandle } from "./TileDial";
import { dialLayout } from "./tile-dial-geometry";
import type { TileCandidate } from "./tile-offering-model";
import { sideColor } from "./tile-visual-utils";
import { triggerModeLabel } from "./trigger-mode";

/** Attribute marking the tile picker, valued empty. */
const kTilePickerAttribute = "data-tile-picker";

/** Attribute marking the search box, valued empty. */
const kSearchBoxAttribute = "data-picker-search-box";

/** The height of the bar above the dial, in CSS pixels. */
const kBarHeight = 52;

/** The rules area the dial is laid out for until the real one is measured, in CSS pixels. */
const kUnmeasuredArea = { width: 920, height: 760, isInLowEditor: false };

/** The size of the picker until it is measured. */
const kNoSize = { width: 0, height: 0, isInLowEditor: false };

/** Context tag the picker's own prose is looked up under. */
const kPickerPhraseContext = "tile-offering";

/** What a press in the picker may hand the keyboard to. Everything else the picker draws is chrome. */
const kKeyboardTargets = "button, input, [tabindex]";

/** True when the keyboard is in the tile picker. */
export function keyboardIsInTilePicker(): boolean {
  return document.activeElement?.closest(`[${kTilePickerAttribute}]`) != null;
}

/** DOM id of the dial of the picker `pickerId`. */
function dialIdOf(pickerId: string): string {
  return `${pickerId}-dial`;
}

/**
 * Give the keyboard to the picker `pickerId`: to its search box while a search
 * is open, and to its dial otherwise. Answers false, moving nothing, where no
 * such picker stands.
 */
export function focusTilePicker(pickerId: string): boolean {
  const picker = document.getElementById(pickerId);
  const target =
    picker?.querySelector<HTMLElement>(`[${kSearchBoxAttribute}]`) ?? document.getElementById(dialIdOf(pickerId));
  target?.focus({ preventScroll: true });
  return target !== null;
}

/** The word of the tile marked by `target`, or undefined on an empty side. */
function markedWord(target: ArmedTileTarget, localizer: Localizer): string | undefined {
  const marked = markedTile(target);
  const tileDef = marked && target.ruleDef.side(marked.side).tiles().at(marked.tileIndex);
  return tileDef && tileLabel(tileDef, localizer);
}

/**
 * How the armed position reads: what choosing a tile there does, named against
 * the tile it replaces or stands next to. A replace names the tile it takes the
 * place of, an insert the tile it goes before or, past the marked tile, that
 * tile, and an append past a side's last tile names that tile. An append to a
 * side holding no tiles has no tile to name itself against.
 */
function armedPositionName(target: ArmedTileTarget, localizer: Localizer): string {
  const tiles = target.ruleDef.side(target.side).tiles();
  const count = tiles.size();
  const marked = markedTile(target);
  const followsMarked = marked !== undefined && editPointPositionOf(target, marked.tileIndex) === "after";
  const tileIndex = target.mode === "append" ? undefined : target.tileIndex;
  if (!followsMarked && tileIndex !== undefined && tileIndex < count) {
    const word = tileLabel(tiles.get(tileIndex), localizer);
    const source = target.mode === "replace" ? "replacing {word}" : "inserting before {word}";
    return localizer.tr(source, { word }, kPickerPhraseContext);
  }
  if (count > 0) {
    const word = tileLabel(tiles.get(followsMarked ? marked.tileIndex : count - 1), localizer);
    return localizer.tr("inserting after {word}", { word }, kPickerPhraseContext);
  }
  return localizer.tr("inserting first", undefined, kPickerPhraseContext);
}

/** The word each position of the edit point shows. */
const positionWords: Record<EditPointPosition, string> = { before: "Before", replace: "Replace", after: "After" };

/** The accessible name of each position, before the word of the tile it is read against. */
const positionNames: Record<EditPointPosition, string> = {
  before: "Insert before {word}",
  replace: "Replace {word}",
  after: "Insert after {word}",
};

interface Size {
  readonly width: number;
  readonly height: number;
  /** Whether the editor around the element is low, as `ui.css` says. */
  readonly isInLowEditor: boolean;
}

/** The size of `element`, measured before the first paint and whenever it changes; `unmeasured` until then. */
function useSizeOf(element: HTMLElement | null | undefined, unmeasured: Size): Size {
  const [size, setSize] = useState(unmeasured);
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      const isInLowEditor = getComputedStyle(element).getPropertyValue(kLowEditorVar) !== "";
      setSize((current) =>
        current.width === width && current.height === height && current.isInLowEditor === isInLowEditor
          ? current
          : { width, height, isInLowEditor }
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return size;
}

/** The page-grid cells the armed `target` can be seen at, the closest first. */
function armedCellKeys(target: ArmedTileTarget): string[] {
  const { side, tileIndex } = target;
  const ruleId = target.ruleDef.ruleId();
  const tileKey = (index: number) => pageGridCellKey({ kind: "tile", ruleId, side, tileIndex: index });
  const marked = markedTile(target);
  return [
    tileIndex === undefined ? pageGridCellKey({ kind: "append", ruleId, side }) : tileKey(tileIndex),
    ...(marked === undefined ? [] : [tileKey(marked.tileIndex)]),
  ];
}

interface FlatButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: LucideIcon;
  /** The button's accessible name, which is its tooltip as well. */
  name: string;
}

/** An icon button in the row below the dial. */
function FlatButton({ icon: Icon, name, ...props }: FlatButtonProps) {
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      {...props}
      className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-brain-ink/80 -outline-offset-2 hover:text-brain-ink"
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

interface SideSwitchProps {
  target: ArmedTileTarget;
  onSideEnd?: (side: RuleSide) => void;
}

/**
 * The switch between the two sides of the armed rule: one pill of two buttons,
 * each reporting its side through `onSideEnd`. The armed side's is filled.
 */
function SideSwitch({ target, onSideEnd }: SideSwitchProps) {
  const config = useBrainEditorConfig();
  const localizer = useLocalizer();
  const words = [
    { side: RuleSide.When, word: triggerModeLabel(target.ruleDef.trigger(), localizer) },
    { side: RuleSide.Do, word: localizer.tr("Do", undefined, kPickerPhraseContext) },
  ];
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would add form semantics
    <div
      role="group"
      aria-label={localizer.tr("Side of the rule", undefined, kPickerPhraseContext)}
      className="relative mr-1.5 flex"
    >
      <span
        className="absolute inset-x-0 inset-y-1 rounded-full border-2 border-brain-accent/40"
        style={{ background: kPickerWellFill }}
        aria-hidden="true"
      />
      {words.map(({ side, word }) => {
        const isArmed = side === target.side;
        const fill = sideColor(config, side);
        return (
          <button
            key={side}
            type="button"
            aria-pressed={isArmed}
            aria-label={localizer.tr("Go to the end of {word}", { word }, kPickerPhraseContext)}
            data-picker-side={side}
            onClick={() => onSideEnd?.(side)}
            // The button is a finger high and the pill drawn in it lower.
            className="group relative flex h-11 min-w-11 cursor-pointer items-center rounded-full p-0.5 -outline-offset-2"
          >
            <span
              style={{ "--side-fill": fill, "--side-ink": readableInk(fill) } as CSSProperties}
              className={`flex h-8 flex-1 items-center justify-center rounded-full px-2.5 text-xs font-semibold tracking-wide whitespace-nowrap uppercase ${
                isArmed
                  ? "bg-(--side-fill) text-(--side-ink) forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:forced-color-adjust-none"
                  : "text-brain-ink/80 group-hover:bg-brain-ink/10 group-hover:text-brain-ink"
              }`}
            >
              {word}
            </span>
          </button>
        );
      })}
    </div>
  );
}

interface TilePickerProps {
  /** DOM id of the picker, for the controls that open it to name. */
  id: string;
  /** What the armed position offers, from `useTileOffering`. */
  state: TileOfferingState;
  target: ArmedTileTarget;
  onClose: () => void;
  /** Arm `position` of the marked tile. */
  onPositionChange?: (position: EditPointPosition) => void;
  /** Arm the end of `side` of the armed rule. */
  onSideEnd?: (side: RuleSide) => void;
  /** Take the marked tile out of the rule. */
  onDelete?: () => void;
  /** Take the armed rule one step in `direction`. */
  onMoveRule?: (direction: RuleMoveDirection) => void;
  /** Told the context the keyboard stands in while it is in the picker, and null as it leaves. */
  reportMode?: (mode: EditorMode | null) => void;
  /** The control for the marked tile's menu. */
  tileMenu?: ReactNode;
  /** Key of the page-grid cell the keyboard goes to once the picker closes. */
  exitCellKey?: string;
}

/**
 * The tile picker for the armed `target`, docked at the bottom of the rules: the
 * bar that acts on the marked tile, and below it the dial of the tiles that fit,
 * with the search in place of the group names. Render it only while a position
 * is armed. Its behavior is described in `docs/devs/dial-picker.md`.
 */
export function TilePicker({
  id,
  state,
  target,
  onClose,
  onPositionChange,
  onSideEnd,
  onDelete,
  onMoveRule,
  reportMode,
  tileMenu,
  exitCellKey,
}: TilePickerProps) {
  const localizer = useLocalizer();
  const tr = (source: string, word?: string) =>
    localizer.tr(source, word === undefined ? undefined : { word }, kPickerPhraseContext);
  const dialRef = useRef<TileDialHandle>(null);
  const dialId = dialIdOf(id);
  const { bestNext, sections, search, matches, setSearch, commit } = state;
  const searchIsOpen = search !== undefined;

  const pageGrid = usePageGrid();
  const dock = pageGrid?.pickerDock ?? null;
  const { width, height, isInLowEditor } = useSizeOf(dock?.parentElement, kUnmeasuredArea);
  const layout = useMemo(() => dialLayout(width, height, isInLowEditor), [width, height, isInLowEditor]);

  const fullParts = useMemo(() => dialParts(bestNext, sections, layout), [bestNext, sections, layout]);
  const parts = useMemo<readonly DialPart[]>(
    () => (matches === undefined ? fullParts : matches.length === 0 ? [] : [{ key: "matches", entries: matches }]),
    [fullParts, matches]
  );
  const entries = useMemo(() => parts.flatMap((part) => part.entries), [parts]);

  // The keyboard ring stands on the first tile of new parts, and is undefined
  // once a turn by hand has dropped it.
  const [ring, setRing] = useState<{ parts: readonly DialPart[]; index: number | undefined }>();
  const ringed = ring?.parts === parts ? ring.index : entries.length > 0 ? 0 : undefined;
  const dropRing = useCallback(() => setRing({ parts, index: undefined }), [parts]);

  /** Open, narrow or close the search, from a key or a press, leaving the keyboard where it then belongs. */
  const changeSearch = (text: string | undefined) => {
    // Rendered at once, so that the box is there for the key that opened it to type in.
    flushSync(() => {
      setSearch(text);
      setRing(undefined);
    });
    focusTilePicker(id);
  };

  // Arming takes the keyboard from the rules, once a menu handing it back to its
  // trigger has done so, and from nothing outside them: a step along the history
  // from the toolbar arms a position too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: target is an intentional trigger signal
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const holder = document.activeElement;
      if (keyboardIsUnheld() || holder?.closest(`[${kBrainRulesAttribute}]`)) focusTilePicker(id);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, id]);

  // The rules keep room for the picker, and show the armed position above it. Its
  // bar is put away while it searches in a short space, so its height is measured.
  const keepRoom = pageGrid?.keepRoomForPicker;
  const showCell = pageGrid?.showCell;
  const [section, setSection] = useState<HTMLElement | null>(null);
  const { height: pickerHeight } = useSizeOf(section, kNoSize);
  useLayoutEffect(() => {
    keepRoom?.(pickerHeight);
    return () => keepRoom?.(0);
  }, [keepRoom, pickerHeight]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: pickerHeight and the area's height are intentional trigger signals
  useEffect(() => {
    const frame = requestAnimationFrame(() => showCell?.(target.ruleDef.ruleId(), armedCellKeys(target)));
    return () => cancelAnimationFrame(frame);
  }, [target, pickerHeight, height, showCell]);

  // The keyboard comes back as the picker closes, unless something else holds
  // it: to the cell the selection rests on, else to what held it before, else to
  // the rule's handle, which every rule stands.
  const exitCellKeyRef = useRef(exitCellKey);
  exitCellKeyRef.current = exitCellKey;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the armed rule is read once, as the picker opens
  useEffect(() => {
    const holder = document.activeElement as HTMLElement | null;
    const ruleId = target.ruleDef.ruleId();
    return () => {
      if (!keyboardIsUnheld()) return;
      const find = (selector: string) => document.querySelector<HTMLElement>(selector);
      const returnTo =
        find(`[${kPageGridCellAttribute}="${exitCellKeyRef.current}"]`) ??
        (holder?.isConnected ? holder : find(`[data-rule-handle="${ruleId}"]`));
      returnTo?.focus({ preventScroll: true });
    };
  }, []);

  const mode = deriveEditorMode({ arming: { boxIsShown: searchIsOpen } });
  const holdsKeyboard = useRef(false);
  useEffect(() => {
    if (holdsKeyboard.current) reportMode?.(mode);
  }, [mode, reportMode]);
  const handleFocus = () => {
    holdsKeyboard.current = true;
    reportMode?.(mode);
  };
  const handleBlur = (event: FocusEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    holdsKeyboard.current = false;
    reportMode?.(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const pressed = event.target as Element;
    // A menu or a dialog a control of the picker opened serves its own keys.
    if (!event.currentTarget.contains(pressed)) return;
    const press = {
      key: event.key,
      withCommand: (event.metaKey || event.ctrlKey) && !event.getModifierState("AltGraph"),
    };
    // Undo and redo are the editor's, or the text's in the search box, and are left to rise.
    if (decideHistoryShortcut({ ...press, withShift: event.shiftKey }) !== undefined) return;
    // Tab is the browser's, and at either end of the editor its focus trap's.
    if (event.key === "Tab") return;
    event.stopPropagation();
    // Every key belongs to the text being composed until that is done.
    if (event.nativeEvent.isComposing) return;
    const effect = pickerKeyEffect(
      {
        ...press,
        on: pressed.hasAttribute(kSearchBoxAttribute) ? "search" : pressed.id === dialId ? "dial" : "button",
        withShiftOrAlt: event.shiftKey || event.altKey,
        isRepeat: event.repeat,
      },
      {
        searchIsOpen,
        ringed,
        firstWholeTile: dialRef.current?.firstWholeTile(),
        tileCount: entries.length,
        partStarts: parts.map((_, part) =>
          parts.slice(0, part).reduce((sum, before) => sum + before.entries.length, 0)
        ),
        tileIsMarked: word !== undefined,
      }
    );
    if (effect === undefined) return;
    if (effect.kind !== "open-search") event.preventDefault();
    switch (effect.kind) {
      case "ring":
        if (effect.part !== undefined) dialRef.current?.turnToPart(effect.part);
        setRing({ parts, index: effect.index });
        focusTilePicker(id);
        break;
      case "place":
        commit(entries[effect.index].candidate);
        break;
      case "other-side":
        onSideEnd?.(target.side === RuleSide.When ? RuleSide.Do : RuleSide.When);
        break;
      case "open-search":
        changeSearch(search ?? "");
        break;
      case "close-search":
        changeSearch(undefined);
        break;
      case "delete-tile":
        onDelete?.();
        break;
      case "move-rule":
        onMoveRule?.(effect.direction);
        break;
      case "close":
        onClose();
        break;
      case "none":
        break;
    }
  };

  /** A press on the picker's chrome acts without taking the keyboard from whatever holds it. */
  const handleMouseDown = (event: MouseEvent<HTMLElement>) => {
    const control = (event.target as Element).closest(kKeyboardTargets);
    if (control === null || !event.currentTarget.contains(control)) event.preventDefault();
  };

  const word = markedWord(target, localizer);
  const marked = markedTile(target);
  const position = marked && editPointPositionOf(target, marked.tileIndex);
  const markedDef = marked && target.ruleDef.side(marked.side).tiles().at(marked.tileIndex);
  const positionName = armedPositionName(target, localizer);
  // Whether the text searched for names none of the tiles that fit.
  const isUnknown = matches?.length === 0 && state.positionOffersTile;
  const emptyLine = isUnknown ? tr("No tile fits here by that name.") : tr("No tile fits at this position.");
  const searchName = tr("Search tiles");

  // What a screen reader is told: the tile just placed or else the position,
  // with how many tiles it offers, and while a search narrows them how many match.
  const [searchedAt, setSearchedAt] = useState<ArmedTileTarget>();
  if (searchIsOpen && searchedAt !== target) setSearchedAt(target);
  const offeredCount = matches?.length ?? sections.reduce((total, section) => total + section.entries.length, 0);
  const offered = offeredCount === 0 ? emptyLine : `${offeredCount} ${offeredCount === 1 ? "tile" : "tiles"}`;
  const lead = target.followsPlacement && searchedAt !== target ? tr("{word} placed", word ?? "") : positionName;
  const report = searchIsOpen ? offered : `${lead}. ${offered}`;
  // A line equal to the one before it is told again for a new position.
  const [status, setStatus] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: target is an intentional trigger signal
  useEffect(() => setStatus((told) => (told === report ? `${report}\u00A0` : report)), [report, target]);

  const searchBox = searchIsOpen && (
    <div className="mx-auto flex h-full max-w-120 items-center gap-1 px-2">
      <input
        {...{ [kSearchBoxAttribute]: "", [kEditorHistoryWhenEmptyAttribute]: "" }}
        type="text"
        role="combobox"
        aria-label={searchName}
        aria-expanded={entries.length > 0}
        aria-controls={dialId}
        aria-activedescendant={ringed === undefined ? undefined : dialOptionId(dialId, ringed)}
        aria-autocomplete="list"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        placeholder={searchName}
        aria-invalid={isUnknown}
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setRing(undefined);
        }}
        className={`h-9.5 min-w-0 flex-1 rounded-full border-2 bg-brain-recess/40 px-4 text-base outline-none placeholder:text-brain-ink/55 ${
          isUnknown
            ? "border-brain-amber/50 text-brain-amber-ink focus:border-brain-amber"
            : "border-brain-accent/60 text-brain-ink focus:border-brain-accent"
        }`}
      />
      <FlatButton name={tr("Close search")} icon={X} onClick={() => changeSearch(undefined)} />
    </div>
  );

  const picker = (
    <section
      ref={setSection}
      id={id}
      {...{ [kTilePickerAttribute]: "" }}
      aria-label={tr("Tile picker")}
      className="brain-dock-fade pointer-events-none relative"
      onKeyDown={handleKeyDown}
      onMouseDown={handleMouseDown}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      <div
        data-picker-bar=""
        {...{ [kPutAwayAttribute]: "search" }}
        // Above the shadow the dial casts.
        className="relative z-1 flex items-center justify-center gap-1.5 px-2 sm:gap-2.5 @max-[24rem]/brain-editor:gap-1.5"
        style={{ height: kBarHeight }}
      >
        <span className="sr-only">{positionName}</span>
        <BarButton
          icon={Trash2}
          name={word === undefined ? tr("Delete") : tr("Delete {word}", word)}
          tone="destructive"
          data-picker-delete=""
          disabled={word === undefined}
          onClick={onDelete}
        />
        <div
          data-edit-point-pivot={position ?? ""}
          className="pointer-events-auto flex items-stretch overflow-hidden rounded-full border-2 border-brain-accent/40"
          style={{ background: kPickerWellFill, boxShadow: kBarShadow }}
        >
          {kEditPointPositions.map((offeredPosition) => (
            <button
              key={offeredPosition}
              type="button"
              aria-pressed={offeredPosition === position}
              aria-label={
                word === undefined ? tr(positionWords[offeredPosition]) : tr(positionNames[offeredPosition], word)
              }
              data-edit-point-position={offeredPosition}
              disabled={word === undefined}
              onClick={() => onPositionChange?.(offeredPosition)}
              className={`inline-flex min-h-10 min-w-11 cursor-pointer items-center justify-center rounded-full px-2.5 text-xs font-medium transition-colors -outline-offset-2 disabled:cursor-default disabled:opacity-40 sm:px-4 sm:text-sm @max-[24rem]/brain-editor:px-2.5 @max-[24rem]/brain-editor:text-xs ${
                offeredPosition === position
                  ? "bg-brain-accent text-brain-on-accent"
                  : "text-brain-ink/80 enabled:hover:bg-brain-ink/10 enabled:hover:text-brain-ink"
              }`}
            >
              {tr(positionWords[offeredPosition])}
            </button>
          ))}
        </div>
        {tileMenu}
        <BarButton icon={X} name={tr("Close the tile picker")} data-picker-close="" onClick={onClose} />
      </div>
      <TileDial
        ref={dialRef}
        id={dialId}
        layout={layout}
        parts={parts}
        side={target.side}
        markedTileId={position === "replace" ? markedDef?.tileId : undefined}
        ringedIndex={ringed}
        emptyLine={
          <p data-picker-empty="" className={isUnknown ? "text-brain-amber-ink" : undefined}>
            {emptyLine}
          </p>
        }
        beforeNames={
          <FlatButton name={searchName} icon={Search} data-picker-search="" onClick={() => changeSearch("")} />
        }
        afterNames={<SideSwitch target={target} onSideEnd={onSideEnd} />}
        inPlaceOfNames={searchBox || undefined}
        onChoose={commit}
        onTurnedByHand={dropRing}
      />
      <output aria-live="polite" className="sr-only">
        {status}
      </output>
    </section>
  );
  return dock === null ? picker : createPortal(picker, dock);
}
