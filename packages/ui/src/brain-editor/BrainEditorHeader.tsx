import {
  type BrainCommandHistory,
  type BrainDef,
  type BrainPageDef,
  RenameBrainCommand,
  RenamePageCommand,
} from "@wendoo/core/brain/model";
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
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
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { staticAssetUrl } from "../asset-url";
import { cn } from "../lib/utils";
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
import { EditorCloseButton } from "./BrainEditorTopRow";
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

/** One entry of the editor's menu. */
export interface BrainMenuAction {
  /** Tells the entry from the others of the menu. */
  readonly key: string;
  readonly label: string;
  /** The glyph, or the glyphs, in the entry's box. */
  readonly icon: ReactNode;
  readonly isDisabled?: boolean;
  readonly isDestructive?: boolean;
  run(): void;
}

/** What the header shows of a panel the host stands, and how it opens and closes it. */
export interface HeaderPanel {
  readonly isOpen: boolean;
  toggle(): void;
}

/** What the header shows of the documentation panel. */
export interface HeaderDocs extends HeaderPanel {
  /** Whether the full toolbar has it in the menu too, as the slim row does, in place of a button. */
  readonly isInMenu?: boolean | undefined;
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
  /** Whether the header is one slim row, rather than the full toolbar. */
  isSlim: boolean;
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
  /** What the menu holds, in the groups it stands in. */
  actions: readonly (readonly BrainMenuAction[])[];
  /** The zoom, where it stands in the menu. */
  zoom?: ZoomMenuRowProps | undefined;
  /** Closes the editor, where the close button stands at the end of the header. */
  onClose?: (() => void) | undefined;
  /** Shows the page before or after the one shown. */
  onStepToPage: (pageNumber: number) => void;
  /** Shows a page chosen in the list of pages, as the list closes. */
  onChoosePage: (pageNumber: number) => void;
  /** Settles where the keyboard goes as the list of pages or the menu closes. */
  onPageMenuCloseAutoFocus: (event: Event) => void;
}

/** A name of the editor that can be edited. */
type NameKind = "page" | "brain";

/** A button of the full toolbar. */
const kToolButtonClasses =
  "h-8 w-8 px-3 bg-secondary hover:bg-secondary/80 text-secondary-foreground rounded-md aria-disabled:cursor-default aria-disabled:opacity-50";

/** A button of the slim row: glyph alone, 40 px on a side. */
const kSlimButtonClasses =
  "size-10 shrink-0 p-0 rounded-lg bg-transparent text-foreground hover:bg-muted aria-expanded:bg-muted aria-disabled:cursor-default aria-disabled:opacity-40 pointer-coarse:min-h-10 pointer-coarse:min-w-10 [&_svg]:size-5";

/** A control of the page navigation in the full toolbar. */
const kPageButtonClasses =
  "h-8 w-8 bg-background hover:bg-muted text-muted-foreground hover:text-foreground rounded-md border border-border";

const kMenuItemClasses = "cursor-pointer focus:bg-accent focus:text-accent-foreground";

const kToolbarGroupClasses = "flex shrink-0 items-center gap-2 bg-muted rounded-lg p-1 border border-border";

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

/** The glyph of a menu entry, in its box. */
function MenuIcon({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-8 min-w-8 shrink-0 items-center justify-center rounded-md border border-border px-1"
    >
      {children}
    </span>
  );
}

/**
 * The brain editor's header: which page is shown, the names, the history, the
 * host's panels and the editor's menu. It is one row in both its shapes: a toolbar
 * of groups, which cuts the names where they are too long for it, or with `isSlim`
 * a row 40 px high, where the names are edited and the documentation is opened from
 * the menu. Render it inside a `Dialog`, whose content takes its name and description
 * from {@link kEditorTitleId} and {@link kEditorDescriptionId}.
 */
export function BrainEditorHeader({
  isSlim,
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
  zoom,
  onClose,
  onStepToPage,
  onChoosePage,
  onPageMenuCloseAutoFocus,
}: BrainEditorHeaderProps) {
  const names: Record<NameKind, string> = {
    page: pageDef?.name() ?? "Page",
    brain: brainDef?.name() ?? "Brain Editor",
  };

  const [edited, setEdited] = useState<{ readonly kind: NameKind; readonly text: string }>();
  const [menuIsOpen, setMenuIsOpen] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  /** The kind of pointer the side panel's button was last pressed with. */
  const pressedWithRef = useRef("mouse");

  const editName = (kind: NameKind) => {
    if ((kind === "page" ? pageDef : brainDef) !== undefined) setEdited({ kind, text: names[kind] });
  };

  /**
   * Edit a name from the menu. The menu lets go of the keyboard and the field takes
   * it while the press is still being handled, as a phone asks for before it shows
   * its keyboard.
   */
  const editNameFromMenu = (kind: NameKind) => {
    flushSync(() => {
      setMenuIsOpen(false);
      editName(kind);
    });
    fieldRef.current?.focus();
    fieldRef.current?.select();
  };

  /** Close the field. In the slim row the keyboard goes to the menu's button where nothing else took it. */
  const closeField = () => {
    setEdited(undefined);
    if (!isSlim) return;
    requestAnimationFrame(() => {
      if (keyboardIsUnheld()) menuButtonRef.current?.focus({ preventScroll: true });
    });
  };

  // The header turning to its other shape renders the field anew, which has the keyboard still.
  const drawnSlimRef = useRef(isSlim);
  useLayoutEffect(() => {
    if (drawnSlimRef.current === isSlim) return;
    drawnSlimRef.current = isSlim;
    const field = fieldRef.current;
    if (field === null || !(keyboardIsUnheld() || document.activeElement === field)) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }, [isSlim]);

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

  const nameField = edited && (
    <NameField
      ref={fieldRef}
      kind={edited.kind}
      text={edited.text}
      isSlim={isSlim}
      onChange={(text) => setEdited({ kind: edited.kind, text })}
      onSave={saveName}
      onKeyDown={handleFieldKeyDown}
    />
  );

  const showsBrainName = givenBrainName === undefined;
  const closeButton = onClose && <EditorCloseButton isSlim={isSlim} onClose={onClose} />;

  const undoAndRedo = (["undo", "redo"] as const).map((step) => {
    const Icon = step === "undo" ? Undo : Redo;
    return (
      // Undo and Redo keep the keyboard where the last step leaves them nothing to do.
      <Button
        key={step}
        className={isSlim ? kSlimButtonClasses : kToolButtonClasses}
        {...{ [kHistoryStepAttribute]: step }}
        onClick={() => commandHistory[step]()}
        aria-disabled={!(step === "undo" ? canUndo : canRedo)}
        title={step === "undo" ? "Undo (Ctrl/Cmd+Z)" : "Redo (Ctrl/Cmd+Shift+Z)"}
        aria-label={step === "undo" ? "Undo last action" : "Redo last undone action"}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </Button>
    );
  });

  // The header turning to its other shape draws the button anew, which has the keyboard still.
  const panelButtonHeldKeyboardRef = useRef(false);
  const panelButtonRef = sidePanel?.buttonRef;
  const setPanelButton = useCallback(
    (button: HTMLButtonElement) => {
      panelButtonRef?.(button);
      if (panelButtonHeldKeyboardRef.current) button.focus({ preventScroll: true });
      return () => {
        panelButtonHeldKeyboardRef.current = document.activeElement === button;
        panelButtonRef?.(null);
      };
    },
    [panelButtonRef]
  );
  useLayoutEffect(() => {
    panelButtonHeldKeyboardRef.current = false;
  });

  const isWayToRules = sidePanel?.isOpen === true && sidePanel.isInRulesPlace;
  const sidePanelButton = sidePanel && (
    <Button
      ref={setPanelButton}
      className={cn("relative", isSlim ? kSlimButtonClasses : kToolButtonClasses)}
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
      {isWayToRules ? (
        <Rows3 className="h-4 w-4" aria-hidden="true" />
      ) : (
        (sidePanel.icon ?? <PanelLeft className="h-4 w-4" aria-hidden="true" />)
      )}
      {!isWayToRules && sidePanel.news && (
        <span aria-hidden="true" className={cn("absolute", isSlim ? "top-1.5 right-1.5" : "top-0.5 right-0.5")}>
          {sidePanel.news.mark}
        </span>
      )}
    </Button>
  );

  /** What the documentation's control does and reports, wherever it stands. */
  const docsToggle = docs && {
    onClick: docs.toggle,
    "aria-expanded": docs.isOpen,
    "aria-controls": "docs-sidebar",
  };

  const docsAreInMenu = isSlim || docs?.isInMenu === true;

  const pageOf = `Page ${pageNumber} of ${pageCount}`;
  const pageList = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {isSlim ? (
          <button
            type="button"
            className="flex h-10 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-muted px-2 text-foreground"
            aria-live="polite"
            aria-atomic="true"
            aria-label={`${pageOf}: ${names.page}. Click to select a page.`}
          >
            <NameIcon kind="page" className="h-6 w-6 shrink-0" />
            <span className="truncate text-[0.9375rem] leading-normal font-semibold">{names.page}</span>
            <span className="ml-auto text-[0.8125rem] font-medium whitespace-nowrap text-muted-foreground tabular-nums">
              {`${pageNumber}/${pageCount}`}
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="flex items-center gap-1 px-3 h-8 text-sm font-medium text-muted-foreground hover:text-foreground whitespace-nowrap bg-background hover:bg-muted rounded-md border border-border cursor-pointer"
            aria-live="polite"
            aria-atomic="true"
            aria-label={`${pageOf}. Click to select a page.`}
          >
            {pageOf}
            <ChevronDown className="h-3 w-3 ml-1 text-muted-foreground" aria-hidden="true" />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        {...{ [kEditorPopupAttribute]: "" }}
        align={isSlim ? "start" : "center"}
        onCloseAutoFocus={onPageMenuCloseAutoFocus}
        className="bg-popover border-border text-popover-foreground max-h-[min(16rem,var(--radix-dropdown-menu-content-available-height))] max-w-(--radix-dropdown-menu-content-available-width) overflow-y-auto"
      >
        {brainDef
          ?.pages()
          .toArray()
          .map((page, index) => (
            <DropdownMenuItem
              key={`page-${page.name()}-${index}`}
              onClick={() => onChoosePage(index + 1)}
              className={cn(kMenuItemClasses, index + 1 === pageNumber && "bg-accent font-semibold")}
            >
              <span className="text-muted-foreground text-xs w-6 shrink-0 text-right mr-2">{index + 1}</span>
              <span className="min-w-0 wrap-anywhere">{page.name()}</span>
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const menu = (
    <DropdownMenu open={menuIsOpen} onOpenChange={setMenuIsOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={menuButtonRef}
          title="Page Actions"
          className={isSlim ? kSlimButtonClasses : kPageButtonClasses}
          aria-label="Open page actions menu"
          aria-haspopup="menu"
        >
          <MoreVertical className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        {...{ [kEditorPopupAttribute]: "" }}
        align="end"
        onCloseAutoFocus={(event) => {
          // A name being edited from the menu has the keyboard already.
          if (nameFieldHoldsKeyboard()) event.preventDefault();
          else onPageMenuCloseAutoFocus(event);
        }}
        collisionPadding={isSlim ? 8 : undefined}
        className={cn("bg-popover border-border text-popover-foreground", isSlim && "w-70")}
      >
        {zoom && (
          <>
            <ZoomMenuRow {...zoom} />
            <DropdownMenuSeparator className="bg-border" />
          </>
        )}
        {isSlim && showsBrainName && (
          <>
            <DropdownMenuItem
              onClick={() => editNameFromMenu("brain")}
              disabled={brainDef === undefined}
              className={kMenuItemClasses}
            >
              <NameIcon kind="brain" className="h-8 w-8 shrink-0" />
              <span className="line-clamp-2 min-w-0 flex-1 font-semibold wrap-anywhere">{names.brain}</span>
              <span className="shrink-0 pl-2 text-muted-foreground">Rename</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-border" />
          </>
        )}
        {docsToggle && docsAreInMenu && (
          <>
            <DropdownMenuItem {...docsToggle} className={kMenuItemClasses}>
              <MenuIcon>
                <BookOpen />
              </MenuIcon>
              Documentation
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-border" />
          </>
        )}
        {isSlim && (
          <>
            <DropdownMenuItem
              onClick={() => editNameFromMenu("page")}
              disabled={pageDef === undefined}
              className={kMenuItemClasses}
            >
              <MenuIcon>
                <Pencil />
              </MenuIcon>
              Rename Page
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-border" />
          </>
        )}
        {actions.map((group, index) => (
          <Fragment key={group[0].key}>
            {index > 0 && <DropdownMenuSeparator className="bg-border" />}
            {group.map((action) => (
              <DropdownMenuItem
                key={action.key}
                onClick={action.run}
                disabled={action.isDisabled}
                className={
                  action.isDestructive
                    ? "cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
                    : kMenuItemClasses
                }
              >
                <MenuIcon>{action.icon}</MenuIcon>
                <span className="w-full">{action.label}</span>
              </DropdownMenuItem>
            ))}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  /** A name with its icon and its pencil, or the field it is edited in, in the full toolbar. */
  const nameGroup = (kind: NameKind) => {
    const label = kind === "page" ? "Page" : "Brain";
    return (
      // biome-ignore lint/a11y/useSemanticElements: a fieldset would add form semantics to a toolbar
      <div
        className="flex min-w-0 bg-muted rounded-lg p-1 border border-border"
        role="group"
        aria-label={`${label} name controls`}
      >
        <NameIcon kind={kind} className="h-8 w-8 shrink-0 bg-muted" />
        <div className="flex min-w-0 items-center gap-1">
          {edited?.kind === kind ? (
            nameField
          ) : (
            <>
              <button
                type="button"
                className="min-w-0 truncate text-foreground font-semibold cursor-pointer hover:bg-accent px-2 py-1 rounded bg-transparent"
                onClick={() => editName(kind)}
                title={`Click to edit ${kind} name`}
                aria-label={`${label} name: ${names[kind]}. Click to edit.`}
              >
                {names[kind]}
              </button>
              <Button
                onClick={() => editName(kind)}
                className={cn(kPageButtonClasses, "shrink-0")}
                title={`Edit ${kind} name`}
                aria-label={`Edit ${kind} name`}
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </Button>
            </>
          )}
        </div>
      </div>
    );
  };

  const slimRow = (
    <div className="flex h-10 items-center gap-0.5">
      {nameField ?? (
        <>
          {pageList}
          {undoAndRedo}
          {sidePanelButton}
          {menu}
        </>
      )}
      {closeButton}
    </div>
  );

  const toolbar = (
    <div className="flex justify-center items-center gap-3">
      {nameGroup("page")}
      <div className="grow" />
      {showsBrainName && (
        <>
          {nameGroup("brain")}
          <div className="grow" />
        </>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would add form semantics to a toolbar */}
      <div className={cn(kToolbarGroupClasses, "mr-2")} role="group" aria-label="Undo, redo, and panel controls">
        {sidePanelButton && (
          <>
            {sidePanelButton}
            <span className="w-px h-5 bg-border" aria-hidden="true" />
          </>
        )}
        {undoAndRedo}
        {docsToggle && !docsAreInMenu && (
          <>
            <span className="w-px h-5 bg-border" aria-hidden="true" />
            <Button
              {...docsToggle}
              className={kToolButtonClasses}
              title="Documentation"
              aria-label="Toggle documentation panel"
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
            </Button>
          </>
        )}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would add form semantics to a toolbar */}
      <div className={kToolbarGroupClasses} role="group" aria-label="Page navigation controls">
        <Button
          title="Previous Page"
          className={kPageButtonClasses}
          onClick={() => onStepToPage(pageNumber - 1)}
          aria-label="Go to previous page"
          disabled={pageNumber <= 1}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        {pageList}
        <Button
          title="Next Page"
          className={kPageButtonClasses}
          onClick={() => onStepToPage(pageNumber + 1)}
          aria-label="Go to next page"
          disabled={pageNumber >= pageCount}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
        {menu}
      </div>
      {closeButton}
    </div>
  );
  const row = isSlim ? slimRow : toolbar;

  return (
    <DialogHeader
      {...{ [kPutAwayAttribute]: "picker" }}
      className={cn(
        isSlim ? "space-y-0" : "border-b border-border",
        isFlush ? cn("bg-card", isSlim ? "border-b border-border px-1 py-0.5" : "px-3 py-1.5") : !isSlim && "pb-3"
      )}
    >
      <DialogDescription id={kEditorDescriptionId} className="sr-only">
        Edit brain pages, rules, and tiles. Use the toolbar to navigate pages, undo/redo, and manage the brain.
      </DialogDescription>
      {showsBrainName ? (
        <DialogTitle id={kEditorTitleId}>{row}</DialogTitle>
      ) : (
        <>
          <DialogTitle id={kEditorTitleId} className="sr-only">
            {givenBrainName}
          </DialogTitle>
          <div className="text-lg font-semibold leading-none tracking-tight">{row}</div>
        </>
      )}
    </DialogHeader>
  );
}

interface NameFieldProps {
  ref: Ref<HTMLInputElement>;
  kind: NameKind;
  text: string;
  isSlim: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

/** The field a name is edited in, and the button that saves it. Leaving the field saves too. */
function NameField({ ref, kind, text, isSlim, onChange, onSave, onKeyDown }: NameFieldProps) {
  return (
    <>
      {isSlim && <NameIcon kind={kind} className="mx-1.5 h-6 w-6 shrink-0" />}
      <Input
        ref={ref}
        {...{ [kNameFieldAttribute]: "" }}
        aria-label={`Edit ${kind} name`}
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onSave}
        onKeyDown={onKeyDown}
        // The slim row gives the field the keyboard itself, as its menu lets go of it.
        autoFocus={!isSlim}
        enterKeyHint="done"
        className={cn(
          "text-foreground font-semibold px-2 py-1 bg-background border-input",
          isSlim ? "h-10 min-w-0 flex-1 pointer-coarse:min-h-10" : "h-8 max-w-xs"
        )}
      />
      <Button
        onMouseDown={(event) => {
          event.preventDefault();
          onSave();
        }}
        className={
          isSlim
            ? "size-10 ml-1 shrink-0 p-0 rounded-lg pointer-coarse:min-h-10 pointer-coarse:min-w-10"
            : "h-8 w-8 min-w-8 p-0 rounded-sm"
        }
        title={`Save ${kind} name`}
        aria-label={`Save ${kind} name`}
      >
        <Save className="h-4 w-4" aria-hidden="true" />
      </Button>
    </>
  );
}
