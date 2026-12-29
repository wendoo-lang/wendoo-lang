import { kPageGridCellAttribute, type PageGridCell } from "./page-grid-model";
import { kRulesAwayAttribute } from "./rules-region";

/**
 * The cell of the rule `ruleId` names that the page's selection rests on, or
 * undefined while it rests on another rule, on the page's own add-rule control,
 * or nowhere at all.
 *
 * The cell is returned as it was passed, so two reads taken across a move the
 * rule is neither the source nor the destination of are the same value.
 */
export function ruleSelectionCell(cursorCell: PageGridCell | undefined, ruleId: string): PageGridCell | undefined {
  if (cursorCell === undefined || cursorCell.kind === "append-rule") return undefined;
  return cursorCell.ruleId === ruleId ? cursorCell : undefined;
}

/** Matches the one grid cell carrying the page's tab stop, which the arrow keys move the selection from, while the rules are in sight. */
const kPageGridTabStopSelector = `[${kPageGridCellAttribute}][tabindex="0"]:not([${kRulesAwayAttribute}] *)`;

/**
 * The cell of `root`'s page grid that the selection rests on, which the arrow
 * keys move from. Null while `root` stands no page grid, while the grid it stands
 * offers no tab stop, and while the side panel stands in the place of the rules.
 */
export function pageGridTabStop(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>(kPageGridTabStopSelector);
}

/**
 * Give the keyboard to the cell `root`'s page grid rests its selection on,
 * without moving the view. Answers whether a cell took it; a root standing no
 * such cell takes none and leaves the keyboard where it was.
 */
export function takePageGridKeyboard(root: ParentNode): boolean {
  const target = pageGridTabStop(root);
  if (target === null) return false;
  target.focus({ preventScroll: true });
  return true;
}

/**
 * The dialog container the editor's rules stand in, or null while the document
 * holds no page grid. This element takes the keyboard whenever nothing inside
 * the dialog holds it: as the dialog opens, and whenever the element that held
 * it is removed with nothing left to hand the keyboard back to.
 */
function editorDialogRoot(): Element | null {
  return document.querySelector(`[${kPageGridCellAttribute}]`)?.closest("[role='dialog']") ?? null;
}

/**
 * True when the keyboard has landed nowhere: on no element at all, on the
 * document body, or on the editor's own dialog container. Every other element
 * is holding the keyboard, and is left holding it.
 */
export function keyboardIsUnheld(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active === editorDialogRoot();
}
