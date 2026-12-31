import type { IBrainPageDef } from "@wendoo/core/brain";
import {
  type BrainCommandHistory,
  type BrainDef,
  type BrainPageDef,
  RenameBrainCommand,
  RenamePageCommand,
} from "@wendoo/core/brain/model";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  MoreVertical,
  PanelLeft,
  Pencil,
  Redo,
  Rows3,
  Save,
  Undo,
} from "lucide-react";
import {
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { staticAssetUrl } from "../asset-url";
import { cn } from "../lib/utils";
import { scrollIntoScroller } from "../scroll-into-scroller";
import { Button } from "../ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { EditorCloseButton, kTightTargetClasses } from "./BrainEditorTopRow";
import { type BrainMenuEntry, brainMenuGroups, kPageMenuGroups, type PageMenuEntry } from "./editor-menus";
import { kHistoryStepAttribute } from "./history-shortcut";
import { keyboardIsUnheld } from "./page-grid-selection";
import { kPutAwayAttribute } from "./put-away";
import { kEditorPopupAttribute } from "./rule-elements";
import { kSidePanelRegionId, sidePanelToggleLabel } from "./side-panel";
import { ZoomMenuRow, type ZoomMenuRowProps } from "./ZoomMenuRow";

/** Id of the editor's accessible name. */
export const kEditorTitleId = "brain-editor-title";

/** Id of the editor's accessible description. */
export const kEditorDescriptionId = "brain-editor-description";

/** Attribute marking the field a name is edited in, valued empty. */
const kNameFieldAttribute = "data-name-field";

/** True while the keyboard is in the name of the brain or of a page, being edited. */
export function nameFieldHoldsKeyboard(): boolean {
  return document.activeElement?.hasAttribute(kNameFieldAttribute) ?? false;
}

/** What an entry of the header's menus shows and does. */
export interface HeaderMenuAction {
  readonly label: string;
  /** The glyph, or the two glyphs, before the label. */
  readonly icon: ReactNode;
  readonly isDisabled?: boolean;
  readonly isDestructive?: boolean;
  run(): void;
}

/** A file of the app's own that the brain can be exported as: an entry of the brain menu. */
export interface BrainExport {
  /** The entry's words, which name the kind of file. */
  readonly label: string;
  run(): void;
}

/** The entries of the two menus that the header carries out itself. */
type OwnEntry = "zoom" | "rename-brain" | "docs" | "exports" | "rename-page";

/** What the other entries of the two menus do. Undo All Changes is left out of the menu where it is undefined. */
export type HeaderMenuActions = Readonly<
  Record<Exclude<PageMenuEntry | BrainMenuEntry, OwnEntry | "undo-all-changes">, HeaderMenuAction> & {
    "undo-all-changes"?: HeaderMenuAction | undefined;
  }
>;

/** What the header shows of the documentation panel, and how it opens and closes it. */
export interface HeaderDocs {
  readonly isOpen: boolean;
  toggle(): void;
}

/** What the header shows of the side panel. */
export interface HeaderSidePanel {
  readonly isOpen: boolean;
  /** Whether it stands in the rules' place while it is open, which makes its button the way back to them. */
  readonly isInRulesPlace: boolean;
  /** The host's own name and glyph for it. */
  readonly label?: string | undefined;
  readonly icon?: ReactNode;
  /** Id of the element that holds it, where that is not the editor's own region. */
  readonly regionId?: string | undefined;
  /** What the button tells of besides: a mark in its corner, and words at the end of its name. */
  readonly news?: { readonly mark: ReactNode; readonly words: string } | undefined;
  /** Called with the button as it comes, and with null as it goes. */
  readonly buttonRef?: ((button: HTMLButtonElement | null) => void) | undefined;
  /** Opens or closes it. `isByTouch` is true for a press made with a finger or a pen. */
  toggle(isByTouch: boolean): void;
}

export interface BrainEditorHeaderProps {
  /** Whether the row is tight: 40 px high with little around it, in an editor short of room. */
  isTight: boolean;
  /** Whether the header reaches the edges of the editor, which gives it no padding there, on a ground of its own. */
  isFlush?: boolean;
  /** The brain being edited, or undefined while none stands. */
  brainDef: BrainDef | undefined;
  /**
   * What the host calls the brain. Given, it names the dialog to a screen reader,
   * and the brain's own name is neither shown nor renamed.
   */
  givenBrainName?: string | undefined;
  /** The page shown, or undefined in a brain without pages. */
  pageDef: BrainPageDef | undefined;
  /** The number of the page shown, counting from one. */
  pageNumber: number;
  pageCount: number;
  /** The history a rename is made on, and which Undo and Redo step along. */
  commandHistory: BrainCommandHistory;
  canUndo: boolean;
  canRedo: boolean;
  /** The documentation panel, where the host has one. */
  docs?: HeaderDocs | undefined;
  /** The side panel, where the host has one. */
  sidePanel?: HeaderSidePanel | undefined;
  actions: HeaderMenuActions;
  /** What the host can export the brain as, in the order the brain menu lists it. */
  brainExports?: readonly BrainExport[] | undefined;
  /** The zoom, where it stands in the brain menu. */
  zoom?: ZoomMenuRowProps | undefined;
  /** Closes the editor, where the close button stands at the end of the header. */
  onClose?: (() => void) | undefined;
  /** Shows the page before or after the one shown, by an arrow. */
  onStepToPage: (pageNumber: number) => void;
  /** Shows a page chosen in the list of pages, as the list closes. */
  onChoosePage: (pageNumber: number) => void;
  /** Settles where the keyboard goes as a menu closes. */
  onMenuCloseAutoFocus: (event: Event) => void;
}

/** A name of the editor that can be edited. */
type NameKind = "page" | "brain";

/** A button of the row: its glyph alone, 40 px on a side, and no wider under a coarse pointer in a narrow editor. */
const kRowButtonClasses =
  "relative size-10 shrink-0 p-0 rounded-lg bg-transparent text-foreground hover:bg-muted aria-expanded:bg-muted disabled:opacity-40 aria-disabled:cursor-default aria-disabled:opacity-40 @max-[30rem]/brain-editor:pointer-coarse:min-w-10 [&_svg]:size-5";

/** An arrow beside the page control, which stands where the editor is wide enough for both. */
const kArrowClasses = "hidden @min-[30rem]/brain-editor:inline-flex";

const kMenuClasses =
  "bg-popover border-border text-popover-foreground min-w-60 max-w-[min(24rem,var(--radix-dropdown-menu-content-available-width))] pointer-coarse:min-w-68";

const kMenuItemClasses = "cursor-pointer gap-3 px-3 py-2 focus:bg-accent focus:text-accent-foreground";

const kDestructiveItemClasses = "text-destructive focus:bg-destructive/10 focus:text-destructive";

function NameIcon({ kind, className }: { kind: NameKind; className: string }) {
  return (
    <img
      src={
        kind === "page"
          ? staticAssetUrl("assets/brain/icons/page.svg")
          : staticAssetUrl("assets/brain/icons/brain2.svg")
      }
      alt=""
      aria-hidden="true"
      className={cn("rounded-sm", className)}
    />
  );
}

/** What stands before the label of a menu entry, centred in a column of its own. */
function MenuIcon({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="flex w-5 shrink-0 items-center justify-center -space-x-1.5">
      {children}
    </span>
  );
}

function MenuActionItem({ label, icon, isDisabled, isDestructive, run }: HeaderMenuAction) {
  return (
    <DropdownMenuItem
      onClick={run}
      disabled={isDisabled}
      className={cn(kMenuItemClasses, isDestructive && kDestructiveItemClasses)}
    >
      <MenuIcon>{icon}</MenuIcon>
      {label}
    </DropdownMenuItem>
  );
}

/** Groups of menu entries with a line between them, each entry drawn by `renderEntry`. */
function MenuGroups<Entry extends string>({
  groups,
  renderEntry,
}: {
  groups: readonly (readonly Entry[])[];
  renderEntry: (entry: Entry) => ReactNode;
}) {
  return groups.map((group, index) => (
    <Fragment key={group[0]}>
      {index > 0 && <DropdownMenuSeparator className="shrink-0 bg-border" />}
      {group.map((entry) => (
        <Fragment key={entry}>{renderEntry(entry)}</Fragment>
      ))}
    </Fragment>
  ));
}

interface PageListProps {
  pages: readonly IBrainPageDef[];
  /** The number of the page shown, counting from one. */
  pageNumber: number;
  onChoosePage: (pageNumber: number) => void;
}

/**
 * The pages at the top of the page menu, the one shown marked. The list scrolls by
 * itself, and opens with the page shown in view and, in a menu opened by a key, with
 * the keyboard on it.
 */
export function PageList({ pages, pageNumber, onChoosePage }: PageListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The menu has the height it is given once it has been placed.
    const frame = requestAnimationFrame(() => {
      const list = listRef.current;
      const current = currentRef.current;
      if (list === null || current === null) return;
      if (list.contains(document.activeElement)) current.focus({ preventScroll: true });
      scrollIntoScroller(list, current);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has no place in a menu
    <div ref={listRef} role="group" aria-label="Pages" className="max-h-64 min-h-11 overflow-y-auto">
      {pages.map((page, index) => {
        const number = index + 1;
        const isCurrent = number === pageNumber;
        return (
          <DropdownMenuItem
            key={page.pageId()}
            ref={isCurrent ? currentRef : undefined}
            role="menuitemradio"
            aria-checked={isCurrent}
            onClick={() => onChoosePage(number)}
            className={cn(kMenuItemClasses, isCurrent && "bg-accent font-semibold")}
          >
            <span className="w-5 shrink-0 text-center text-muted-foreground tabular-nums">{number}</span>
            <span className="min-w-0 flex-1 wrap-anywhere">{page.name()}</span>
            {isCurrent && <Check aria-hidden="true" />}
          </DropdownMenuItem>
        );
      })}
    </div>
  );
}

/**
 * The brain editor's header, one row: the page control, which opens the page menu,
 * between its arrows; the brain's name; undo and redo; the side panel's button; and the "..." button of
 * the brain menu. `editor-menus.ts` says which entries the menus hold. The arrows
 * stand by the width of the `brain-editor` container the row is in. Render it inside a
 * `Dialog`, whose content takes its name and description from {@link kEditorTitleId}
 * and {@link kEditorDescriptionId}.
 */
export function BrainEditorHeader({
  isTight,
  isFlush = false,
  brainDef,
  givenBrainName,
  pageDef,
  pageNumber,
  pageCount,
  commandHistory,
  canUndo,
  canRedo,
  docs,
  sidePanel,
  actions,
  brainExports = [],
  zoom,
  onClose,
  onStepToPage,
  onChoosePage,
  onMenuCloseAutoFocus,
}: BrainEditorHeaderProps) {
  const names: Record<NameKind, string> = {
    page: pageDef?.name() ?? "Page",
    brain: brainDef?.name() ?? "Brain Editor",
  };

  const [edited, setEdited] = useState<{ readonly kind: NameKind; readonly text: string }>();
  /** The open menu, by what its name is that it can edit. */
  const [openMenu, setOpenMenu] = useState<NameKind>();
  const fieldRef = useRef<HTMLInputElement>(null);
  const menuButtonRefs = { page: useRef<HTMLButtonElement>(null), brain: useRef<HTMLButtonElement>(null) };
  const brainNameRef = useRef<HTMLButtonElement>(null);
  /** What the name being edited was opened from. */
  const openerRef = useRef<RefObject<HTMLButtonElement | null>>(undefined);
  /** The kind of pointer the side panel's button was last pressed with. */
  const pressedWithRef = useRef("mouse");

  /**
   * Edit a name, from its menu or from `opener`. The menu lets go of the keyboard and
   * the field takes it while the press is still being handled, as a phone asks for
   * before it shows its keyboard.
   */
  const editName = (kind: NameKind, opener = menuButtonRefs[kind]) => {
    openerRef.current = opener;
    flushSync(() => {
      setOpenMenu(undefined);
      setEdited({ kind, text: names[kind] });
    });
    fieldRef.current?.focus();
    fieldRef.current?.select();
  };

  /** Close the field. The keyboard goes to the button it was opened from where nothing else took it. */
  const closeField = () => {
    setEdited(undefined);
    requestAnimationFrame(() => {
      if (keyboardIsUnheld()) openerRef.current?.current?.focus({ preventScroll: true });
    });
  };

  const saveName = () => {
    if (edited === undefined) return;
    const name = edited.text.trim();
    if (name !== "" && name !== names[edited.kind]) {
      if (edited.kind === "page" && pageDef) commandHistory.executeCommand(new RenamePageCommand(pageDef, name));
      if (edited.kind === "brain" && brainDef) commandHistory.executeCommand(new RenameBrainCommand(brainDef, name));
    }
    closeField();
  };

  const handleFieldKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // The editor's own keys do not act on a name being typed.
    event.stopPropagation();
    if (event.key === "Enter") event.currentTarget.blur();
    else if (event.key === "Escape") closeField();
  };

  const rowButtonClasses = cn(kRowButtonClasses, isTight && kTightTargetClasses);

  const arrow = (step: "previous" | "next") => {
    const Icon = step === "previous" ? ChevronLeft : ChevronRight;
    const target = step === "previous" ? pageNumber - 1 : pageNumber + 1;
    return (
      <Button
        className={cn(rowButtonClasses, kArrowClasses)}
        onClick={() => onStepToPage(target)}
        disabled={target < 1 || target > pageCount}
        title={step === "previous" ? "Previous Page" : "Next Page"}
        aria-label={step === "previous" ? "Go to previous page" : "Go to next page"}
      >
        <Icon aria-hidden="true" />
      </Button>
    );
  };

  const undoAndRedo = (["undo", "redo"] as const).map((step) => {
    const Icon = step === "undo" ? Undo : Redo;
    return (
      // Undo and Redo keep the keyboard where the last step leaves them nothing to do.
      <Button
        key={step}
        className={rowButtonClasses}
        {...{ [kHistoryStepAttribute]: step }}
        onClick={() => commandHistory[step]()}
        aria-disabled={!(step === "undo" ? canUndo : canRedo)}
        title={step === "undo" ? "Undo (Ctrl/Cmd+Z)" : "Redo (Ctrl/Cmd+Shift+Z)"}
        aria-label={step === "undo" ? "Undo last action" : "Redo last undone action"}
      >
        <Icon aria-hidden="true" />
      </Button>
    );
  });

  const isWayToRules = sidePanel?.isOpen === true && sidePanel.isInRulesPlace;
  const sidePanelButton = sidePanel && (
    <Button
      ref={sidePanel.buttonRef}
      className={rowButtonClasses}
      onPointerDown={(event) => {
        pressedWithRef.current = event.pointerType;
      }}
      // A control pressed from the keyboard reports a click of no presses.
      onClick={(event) => sidePanel.toggle(event.detail > 0 && pressedWithRef.current !== "mouse")}
      {...(isWayToRules
        ? { title: "Rules", "aria-label": "Show the rules" }
        : {
            title: sidePanel.label ?? "Side panel",
            "aria-label": [sidePanelToggleLabel(sidePanel.label), sidePanel.news?.words].filter(Boolean).join(", "),
            "aria-expanded": sidePanel.isOpen,
            "aria-controls": sidePanel.regionId ?? kSidePanelRegionId,
          })}
    >
      {isWayToRules ? <Rows3 aria-hidden="true" /> : (sidePanel.icon ?? <PanelLeft aria-hidden="true" />)}
      {!isWayToRules && sidePanel.news && (
        <span aria-hidden="true" className="absolute top-1.5 right-1.5">
          {sidePanel.news.mark}
        </span>
      )}
    </Button>
  );

  const handleMenuCloseAutoFocus = (event: Event) => {
    // A name being edited from the menu has the keyboard already.
    if (nameFieldHoldsKeyboard()) event.preventDefault();
    else onMenuCloseAutoFocus(event);
  };

  const pageMenuEntry = (entry: PageMenuEntry) =>
    entry === "rename-page" ? (
      <MenuActionItem
        label="Rename Page"
        icon={<Pencil />}
        isDisabled={pageDef === undefined}
        run={() => editName("page")}
      />
    ) : (
      <MenuActionItem {...actions[entry]} />
    );

  const pageControl = (
    <DropdownMenu open={openMenu === "page"} onOpenChange={(isOpen) => setOpenMenu(isOpen ? "page" : undefined)}>
      <DropdownMenuTrigger asChild>
        <button
          ref={menuButtonRefs.page}
          type="button"
          className={cn(
            "flex h-10 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-muted px-2 text-foreground aria-expanded:border-ring @min-[30rem]/brain-editor:flex-initial",
            !isTight && "pointer-coarse:min-h-11"
          )}
          aria-live="polite"
          aria-atomic="true"
          title="Pages"
          aria-label={`Page ${pageNumber} of ${pageCount}: ${names.page}. Pages and page commands`}
        >
          <NameIcon kind="page" className="h-6 w-6 shrink-0" />
          <span className="truncate text-[0.9375rem] leading-normal font-semibold">{names.page}</span>
          <span className="ml-auto text-[0.8125rem] font-medium whitespace-nowrap text-muted-foreground tabular-nums @min-[30rem]/brain-editor:pl-2">
            {`${pageNumber}/${pageCount}`}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        {...{ [kEditorPopupAttribute]: "" }}
        align="start"
        onCloseAutoFocus={handleMenuCloseAutoFocus}
        collisionPadding={8}
        className={cn(kMenuClasses, "flex flex-col")}
      >
        <PageList pages={brainDef?.pages().toArray() ?? []} pageNumber={pageNumber} onChoosePage={onChoosePage} />
        <DropdownMenuSeparator className="shrink-0 bg-border" />
        <MenuGroups groups={kPageMenuGroups} renderEntry={pageMenuEntry} />
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const brainName = givenBrainName === undefined && (
    <button
      ref={brainNameRef}
      type="button"
      className={cn(
        "hidden h-10 min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-foreground hover:bg-muted @min-[44rem]/brain-editor:flex",
        !isTight && "pointer-coarse:min-h-11"
      )}
      onClick={() => editName("brain", brainNameRef)}
      disabled={brainDef === undefined}
      title="Rename Brain"
      aria-label={`Brain name: ${names.brain}. Rename`}
    >
      <NameIcon kind="brain" className="h-6 w-6 shrink-0" />
      <span className="truncate text-[0.9375rem] leading-normal font-semibold">{names.brain}</span>
    </button>
  );

  const nameField = edited && (
    <NameField
      ref={fieldRef}
      kind={edited.kind}
      text={edited.text}
      isTight={isTight}
      onChange={(text) => setEdited({ kind: edited.kind, text })}
      onSave={saveName}
      onKeyDown={handleFieldKeyDown}
    />
  );
  /** What makes way for the field where the row has no room for both. */
  const besideField =
    edited &&
    (edited.kind === "page" ? "hidden @min-[30rem]/brain-editor:flex" : "hidden @min-[44rem]/brain-editor:flex");

  const absentEntries = new Set<BrainMenuEntry>();
  if (zoom === undefined) absentEntries.add("zoom");
  if (givenBrainName !== undefined) absentEntries.add("rename-brain");
  if (docs === undefined) absentEntries.add("docs");
  if (actions["undo-all-changes"] === undefined) absentEntries.add("undo-all-changes");
  if (brainExports.length === 0) absentEntries.add("exports");

  const brainMenuEntry = (entry: BrainMenuEntry) => {
    switch (entry) {
      case "zoom":
        return zoom && <ZoomMenuRow {...zoom} />;
      case "rename-brain":
        return (
          <DropdownMenuItem
            onClick={() => editName("brain")}
            disabled={brainDef === undefined}
            className={kMenuItemClasses}
          >
            <NameIcon kind="brain" className="h-5 w-5 shrink-0" />
            <span className="line-clamp-2 min-w-0 flex-1 font-semibold wrap-anywhere">{names.brain}</span>
            <span className="shrink-0 pl-2 text-muted-foreground">Rename</span>
          </DropdownMenuItem>
        );
      case "docs":
        return (
          docs && (
            <DropdownMenuItem
              onClick={docs.toggle}
              aria-expanded={docs.isOpen}
              aria-controls="docs-sidebar"
              className={kMenuItemClasses}
            >
              <MenuIcon>
                <BookOpen />
              </MenuIcon>
              Documentation
            </DropdownMenuItem>
          )
        );
      case "exports":
        return brainExports.map(({ label, run }) => (
          <MenuActionItem key={label} label={label} icon={<Download />} run={run} />
        ));
      default: {
        const action = actions[entry];
        return action && <MenuActionItem {...action} />;
      }
    }
  };

  const brainMenu = (
    <DropdownMenu open={openMenu === "brain"} onOpenChange={(isOpen) => setOpenMenu(isOpen ? "brain" : undefined)}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={menuButtonRefs.brain}
          title="Brain menu"
          className={rowButtonClasses}
          aria-label="Open the brain menu"
          aria-haspopup="menu"
        >
          <MoreVertical aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        {...{ [kEditorPopupAttribute]: "" }}
        align="end"
        onCloseAutoFocus={handleMenuCloseAutoFocus}
        collisionPadding={8}
        className={kMenuClasses}
      >
        <MenuGroups groups={brainMenuGroups(absentEntries)} renderEntry={brainMenuEntry} />
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <DialogHeader
      {...{ [kPutAwayAttribute]: "picker" }}
      className={cn(
        "space-y-0 border-border",
        isFlush
          ? cn("border-b bg-card", isTight ? "px-1 py-0.5" : "px-1 py-1.5 @min-[30rem]/brain-editor:px-3")
          : !isTight && "border-b pb-3"
      )}
    >
      <DialogTitle id={kEditorTitleId} className="sr-only">
        {givenBrainName ?? names.brain}
      </DialogTitle>
      <DialogDescription id={kEditorDescriptionId} className="sr-only">
        Edit brain pages, rules, and tiles. Use the header to navigate pages, undo/redo, and manage the brain.
      </DialogDescription>
      <div className="flex min-h-10 items-center gap-0.5">
        {edited?.kind === "page" ? (
          nameField
        ) : (
          <div
            className={cn(
              "flex min-w-0 flex-1 items-center gap-0.5 @min-[30rem]/brain-editor:flex-initial",
              besideField
            )}
          >
            {arrow("previous")}
            {pageControl}
            {arrow("next")}
          </div>
        )}
        {edited?.kind === "brain" ? (
          nameField
        ) : (
          // Its width is what the rest of the row leaves, so the brain's name is cut short before the page's.
          <div
            className={cn(
              "hidden min-w-0 flex-1 justify-center px-2 @min-[30rem]/brain-editor:flex",
              brainName && "@min-[44rem]/brain-editor:min-w-14"
            )}
          >
            {brainName}
          </div>
        )}
        <div className={cn("flex shrink-0 gap-0.5", besideField)}>
          {undoAndRedo}
          {sidePanelButton}
          {brainMenu}
        </div>
        {onClose && <EditorCloseButton isTight={isTight} onClose={onClose} />}
      </div>
    </DialogHeader>
  );
}

interface NameFieldProps {
  ref: Ref<HTMLInputElement>;
  kind: NameKind;
  text: string;
  isTight: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

/** The field a name is edited in, and the button that saves it. Leaving the field saves too. */
function NameField({ ref, kind, text, isTight, onChange, onSave, onKeyDown }: NameFieldProps) {
  return (
    <div className="flex min-w-0 flex-1 items-center justify-center @min-[30rem]/brain-editor:shrink-999 @min-[30rem]/brain-editor:basis-96">
      <NameIcon kind={kind} className="mx-1.5 h-6 w-6 shrink-0" />
      <Input
        ref={ref}
        {...{ [kNameFieldAttribute]: "" }}
        aria-label={`Edit ${kind} name`}
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onSave}
        onKeyDown={onKeyDown}
        enterKeyHint="done"
        className={cn(
          "h-10 min-w-0 flex-1 text-foreground font-semibold px-2 py-1 bg-background border-input @min-[30rem]/brain-editor:max-w-sm",
          isTight && "pointer-coarse:min-h-10"
        )}
      />
      <Button
        onMouseDown={(event) => {
          event.preventDefault();
          onSave();
        }}
        className={cn("size-10 ml-1 shrink-0 p-0 rounded-lg", isTight && kTightTargetClasses)}
        title={`Save ${kind} name`}
        aria-label={`Save ${kind} name`}
      >
        <Save className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}
