import type { IBrainTileDef, LiteralDisplayFormat, RuleSide } from "@wendoo/core/brain";
import type { BrainCommandHistory, BrainRuleDef } from "@wendoo/core/brain/model";
import { RenameVariableCommand } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, type BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import { MoreHorizontal } from "lucide-react";
import { type ButtonHTMLAttributes, forwardRef, type ReactNode, useRef, useState } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { useBrainEditorConfig } from "./BrainEditorContext";
import { CreateLiteralDialog } from "./CreateLiteralDialog";
import { EditLiteralFormatDialog } from "./EditLiteralFormatDialog";
import { literalForkSeed, literalWord, takenLiteralNamesAround } from "./literal-naming";
import { RenameVariableDialog } from "./RenameVariableDialog";
import { kEditorPopupAttribute } from "./rule-elements";
import { StripBarButton } from "./StripBarButton";
import {
  buildTileMenuEntries,
  duplicateLiteralValue,
  EditPlacedLiteralCommand,
  editLiteralValue,
  type LiteralValueSubmitOptions,
  literalValueEditor,
  type TileMenuEntry,
} from "./tile-menu-model";
import { resolveTileVisual } from "./tile-visual-utils";
import { renamedVariableNameClash } from "./variable-naming";

/** `MouseEvent.button` of the press a right-click reports. */
const kSecondaryMouseButton = 2;

/** How the menu of the marked tile duplicates it at the armed position. */
export interface MarkedTileDuplication {
  /**
   * Duplicates the tile where the picker is armed, or undefined where that
   * position takes no value of the tile's type, which leaves the entry out.
   */
  readonly run: (() => void) | undefined;
}

/** What a placed tile's menu is built for: the tile, and where in the rule it stands. */
interface BrainTileMenuProps {
  /** The tile the menu acts on. */
  tileDef: IBrainTileDef;
  /** The side of `ruleDef` holding the tile. */
  side: RuleSide;
  /** The tile's place among the tiles of its side, counting from zero. */
  tileIndex: number;
  /** The rule holding the tile. */
  ruleDef: BrainRuleDef;
  /** History every edit the menu makes is recorded on. */
  commandHistory: BrainCommandHistory;
  /** How Duplicate places its copy, for the marked tile; left out for any other tile, whose place the copy takes. */
  markedDuplication?: MarkedTileDuplication;
}

/**
 * The entries `props` names, the dialogs those entries open, and the state
 * holding each dialog open. A tile whose kind offers nothing and a host wiring
 * up no tile documentation together yield no entries, which both menu shapes
 * read as nothing to open.
 *
 * @param props the tile the menu acts on and where in the rule it stands
 * @param menuTrigger the control the menu opens from, which the keyboard is
 * handed back to as a dialog closes; a control no longer rendering leaves the
 * keyboard wherever the dialog's own restoration put it
 */
function useTileMenu(
  props: BrainTileMenuProps,
  menuTrigger: () => HTMLElement | null
): { entries: TileMenuEntry[]; dialogs: ReactNode } {
  const { tileDef, side, tileIndex, ruleDef, commandHistory, markedDuplication } = props;
  const [showEditFormatDialog, setShowEditFormatDialog] = useState(false);
  const [showEditValueDialog, setShowEditValueDialog] = useState(false);
  const [showDuplicateValueDialog, setShowDuplicateValueDialog] = useState(false);
  const [showRenameVariableDialog, setShowRenameVariableDialog] = useState(false);
  const editorConfig = useBrainEditorConfig();
  const { onTileDocs, brainServices, customLiteralTypes, tileCatalogs } = editorConfig;

  const literalDef = tileDef.kind === "literal" ? (tileDef as BrainTileLiteralDef) : undefined;
  const variableDef = tileDef.kind === "variable" ? (tileDef as BrainTileVariableDef) : undefined;
  const valueEditor = literalValueEditor(
    tileDef,
    customLiteralTypes,
    brainServices?.edit.tiles,
    ruleDef.brain()?.catalog()
  );

  const handleRenameVariableSubmit = (newName: string) => {
    if (!variableDef) return;
    const brainDef = ruleDef.brain();
    if (!brainDef) return;
    commandHistory.executeCommand(new RenameVariableCommand(brainDef, variableDef, newName));
    setShowRenameVariableDialog(false);
  };

  // The variable refusing a name for the variable being renamed: any other
  // variable of the brain holding that name, whatever its type.
  const renameNameClash = (newName: string) =>
    variableDef && renamedVariableNameClash(ruleDef.brain()?.catalog(), variableDef, newName);

  const handleEditFormatSubmit = (newFormat: LiteralDisplayFormat) => {
    if (!literalDef) return;
    let newTileDef: IBrainTileDef = new BrainTileLiteralDef(
      literalDef.valueType,
      literalDef.value,
      {
        valueLabel: literalDef.valueLabel,
        displayFormat: newFormat,
      },
      brainServices!
    );
    const catalog = ruleDef.brain()?.catalog();
    if (catalog) {
      const existing = catalog.get(newTileDef.tileId);
      if (existing) {
        newTileDef = existing;
      } else {
        catalog.registerTileDef(newTileDef);
      }
    }
    commandHistory.executeCommand(new EditPlacedLiteralCommand(ruleDef, side, tileIndex, newTileDef));
    setShowEditFormatDialog(false);
  };

  /** What either literal-value dialog's submission acts on. */
  const submitOptions = (value: unknown, displayName?: string): LiteralValueSubmitOptions | undefined =>
    valueEditor && { ruleDef, side, tileIndex, editor: valueEditor, value, displayName, commandHistory };

  const handleEditValueSubmit = (value: unknown, _displayFormat?: LiteralDisplayFormat, displayName?: string) => {
    const options = submitOptions(value, displayName);
    if (options) editLiteralValue(options);
    setShowEditValueDialog(false);
  };

  const handleDuplicateValueSubmit = (value: unknown, _displayFormat?: LiteralDisplayFormat, displayName?: string) => {
    const options = submitOptions(value, displayName);
    if (options) duplicateLiteralValue(options);
    setShowDuplicateValueDialog(false);
  };

  // The seed the fork of this literal opens on, read as its dialog is built.
  const forkSeed = () =>
    valueEditor === undefined
      ? undefined
      : literalForkSeed(
          valueEditor.literalDef,
          takenLiteralNamesAround(tileCatalogs, ruleDef.brain()?.catalog(), valueEditor.literalDef.valueType)
        );

  const entries: TileMenuEntry[] = buildTileMenuEntries(tileDef, valueEditor, {
    editFormat: () => setShowEditFormatDialog(true),
    editValue: () => setShowEditValueDialog(true),
    duplicateValue: markedDuplication ? markedDuplication.run : () => setShowDuplicateValueDialog(true),
    renameVariable: () => setShowRenameVariableDialog(true),
    openDocs: onTileDocs ? () => onTileDocs(tileDef) : undefined,
  });

  // The dialog restores the keyboard to the menu item it was opened from, which
  // stopped rendering with the menu; the trigger the menu itself opened from
  // takes it instead.
  const handleCloseAutoFocus = (event: Event) => {
    const returnTo = menuTrigger();
    if (returnTo === null || !returnTo.isConnected) return;
    event.preventDefault();
    returnTo.focus();
  };

  const dialogs = (
    <>
      {showEditFormatDialog && literalDef && (
        <EditLiteralFormatDialog
          isOpen={showEditFormatDialog}
          literalDef={literalDef}
          onOpenChange={(open) => {
            if (!open) setShowEditFormatDialog(false);
          }}
          onCloseAutoFocus={handleCloseAutoFocus}
          onSubmit={handleEditFormatSubmit}
        />
      )}
      {showEditValueDialog && valueEditor && (
        <CreateLiteralDialog
          isOpen={showEditValueDialog}
          title="Edit Value"
          literalType={valueEditor.literalDef.valueType}
          initialValue={valueEditor.literalDef.value}
          initialName={literalWord(valueEditor.literalDef)}
          onOpenChange={(open) => {
            if (!open) setShowEditValueDialog(false);
          }}
          onCloseAutoFocus={handleCloseAutoFocus}
          onSubmit={handleEditValueSubmit}
        />
      )}
      {showDuplicateValueDialog && valueEditor && (
        <CreateLiteralDialog
          isOpen={showDuplicateValueDialog}
          title="Duplicate"
          literalType={valueEditor.literalDef.valueType}
          initialValue={valueEditor.literalDef.value}
          initialName={forkSeed()?.displayName}
          onOpenChange={(open) => {
            if (!open) setShowDuplicateValueDialog(false);
          }}
          onCloseAutoFocus={handleCloseAutoFocus}
          onSubmit={handleDuplicateValueSubmit}
        />
      )}
      {showRenameVariableDialog && variableDef && (
        <RenameVariableDialog
          isOpen={showRenameVariableDialog}
          initialName={variableDef.varName}
          onOpenChange={(open) => {
            if (!open) setShowRenameVariableDialog(false);
          }}
          onCloseAutoFocus={handleCloseAutoFocus}
          onSubmit={handleRenameVariableSubmit}
          nameClash={renameNameClash}
        />
      )}
    </>
  );

  return { entries, dialogs };
}

/**
 * Wraps `children` -- the placed tile itself -- in the tile's menu, opened by a
 * right-click, by Shift+F10 or the Menu key, and by a touch long-press.
 * `onOpenChange` is called with true as the menu opens and false as it closes.
 *
 * A tile offering no entry is rendered with no menu on it at all, and carries
 * no `aria-haspopup`, so nothing announces or opens an empty one.
 *
 * The panel the entries are drawn in is built in the same render that first
 * opens the tile's menu, and stands from then on; a tile no one has opened
 * renders no panel.
 */
export function BrainTileMenu({
  children,
  onOpenChange,
  ...props
}: BrainTileMenuProps & { children: ReactNode; onOpenChange: (open: boolean) => void }) {
  const tileRef = useRef<HTMLSpanElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isBuilt, setIsBuilt] = useState(false);
  const { entries, dialogs } = useTileMenu(props, () => tileRef.current);
  if (entries.length === 0) return <>{children}</>;

  const handleOpenChange = (open: boolean) => {
    if (open) setIsBuilt(true);
    setIsOpen(open);
    onOpenChange(open);
  };

  return (
    <>
      <ContextMenu open={isOpen} onOpenChange={handleOpenChange}>
        <ContextMenuTrigger
          ref={tileRef}
          asChild
          aria-haspopup="menu"
          // The press that opens the menu acts without taking the keyboard from
          // whatever holds it.
          onMouseDown={(event) => {
            if (event.button === kSecondaryMouseButton) event.preventDefault();
          }}
        >
          {children}
        </ContextMenuTrigger>
        {isBuilt && (
          <ContextMenuContent {...{ [kEditorPopupAttribute]: "" }}>
            {entries.map((entry) => (
              <ContextMenuItem key={entry.key} onClick={entry.run}>
                {entry.label}
              </ContextMenuItem>
            ))}
          </ContextMenuContent>
        )}
      </ContextMenu>
      {dialogs}
    </>
  );
}

/**
 * The control in the tile picker's bar that opens the marked tile's menu, which
 * is where the keyboard and touch both reach it without a gesture. `tile` is
 * undefined on an empty side. It is disabled there, and for a tile whose menu
 * offers no entry.
 */
export function BrainTileMenuButton({ tile }: { tile: BrainTileMenuProps | undefined }) {
  return tile === undefined ? <MenuControl name={menuName()} disabled /> : <MarkedTileMenu {...tile} />;
}

/** How the control reads, naming the tile whose menu it opens. */
function menuName(word?: string): string {
  return word === undefined ? "Tile actions" : `Actions for ${word}`;
}

/** The bar's "..." button, which the menu opens from. */
const MenuControl = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { name: string }>(
  (props, ref) => <StripBarButton ref={ref} icon={MoreHorizontal} data-strip-tile-menu="" {...props} />
);

MenuControl.displayName = "MenuControl";

/** {@link BrainTileMenuButton} for a tile, with the dialogs its entries open. */
function MarkedTileMenu(props: BrainTileMenuProps) {
  const editorConfig = useBrainEditorConfig();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { entries, dialogs } = useTileMenu(props, () => triggerRef.current);
  return (
    <>
      {/* The open menu takes no pointer events from the rest of the page, so the rules keep scrolling under it. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild disabled={entries.length === 0}>
          <MenuControl ref={triggerRef} name={menuName(resolveTileVisual(editorConfig, props.tileDef).label)} />
        </DropdownMenuTrigger>
        <DropdownMenuContent {...{ [kEditorPopupAttribute]: "" }}>
          {entries.map((entry) => (
            <DropdownMenuItem key={entry.key} onClick={entry.run}>
              {entry.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
    </>
  );
}
