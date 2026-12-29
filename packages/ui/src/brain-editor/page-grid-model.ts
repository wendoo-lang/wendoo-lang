import { RuleSide } from "@wendoo/core/brain";

/**
 * Attribute marking an element the page's selection rests on, valued by the
 * key of the cell it stands for. Exactly one such element carries `tabindex="0"`
 * at a time; the rest carry `tabindex="-1"` and are reached by the arrow keys.
 */
export const kPageGridCellAttribute = "data-page-grid-cell";

/**
 * One place the page's selection can rest. A rule stands one row: its handle,
 * its trigger-mode switch, the tiles of each side, and the add-tile control each
 * side offers. The page itself stands one further row, holding the control that
 * adds a rule at the end.
 */
export type PageGridCell =
  | { readonly kind: "handle"; readonly ruleId: string }
  | { readonly kind: "trigger"; readonly ruleId: string }
  | { readonly kind: "tile"; readonly ruleId: string; readonly side: RuleSide; readonly tileIndex: number }
  | { readonly kind: "append"; readonly ruleId: string; readonly side: RuleSide }
  | { readonly kind: "append-rule" };

/** The page's add-rule control, which stands the last row of every grid. */
export const kAppendRuleCell: PageGridCell = { kind: "append-rule" };

/**
 * What one rule contributes to the page's grid: how many tiles each side holds,
 * whether each side stands an add-tile control, and whether its trigger capsule
 * is a switch.
 */
export interface RuleCellDescriptor {
  /** The rule these cells belong to, as {@link PageGridCell} names it. */
  readonly ruleId: string;
  /** How many tiles the WHEN side holds. */
  readonly whenTileCount: number;
  /** How many tiles the DO side holds. */
  readonly doTileCount: number;
  /** True when the WHEN side stands an add-tile control the selection can rest on. */
  readonly whenAppendable: boolean;
  /** True when the DO side stands an add-tile control the selection can rest on. */
  readonly doAppendable: boolean;
  /**
   * True when the rule's trigger capsule is a switch the selection can rest on,
   * which is a capsule offering a real choice of mode. False on a capsule with
   * no choice, which stands as a static marker and no cell.
   */
  readonly triggerSwitchable: boolean;
}

/** Where the selection stands, and the column vertical movement is holding. */
export interface PageGridCursor {
  /** The cell the selection rests on. */
  readonly cell: PageGridCell;
  /**
   * The column vertical movement aims for, as an index along a row. A step onto
   * a shorter row rests at that row's last cell and carries this value on, so
   * the next step returns to it.
   */
  readonly desiredColumn: number;
}

/** Whether the keyboard rests on the cell itself or on something the cell contains. */
export type PageGridFocusPlacement = "on-cell" | "inside-cell";

/** One key press the page's selection reads. */
export interface PageGridKeyPress {
  /** The key pressed, as the keyboard event names it. */
  readonly key: string;
  /** True while the clipboard modifier is held, which is Meta or Control. */
  readonly withCommand: boolean;
  /** Where the keyboard rests relative to the selected cell. */
  readonly placement: PageGridFocusPlacement;
}

/** What a key asks be done to the selection's subject. */
type PageGridVerb = "delete" | "copy" | "cut" | "paste" | "insert-rule";

/**
 * What can be done to a whole rule. A paste puts the clipboard's rules, and an
 * insertion an empty rule, beside it at its own level.
 */
export type RuleOperation = "delete" | "copy" | "cut" | "paste-above" | "paste-below" | "insert-above" | "insert-below";

/** An operation on a rule as a menu offers it. `label` is translated in the rule bar's phrase context. */
export interface RuleMenuEntry {
  readonly operation: RuleOperation;
  readonly label: string;
}

/** The entries that put an empty rule beside a rule, which the rule's menu and the menu of each of its tiles hold. */
export const kNewRuleEntries: readonly RuleMenuEntry[] = [
  { operation: "insert-above", label: "New rule above" },
  { operation: "insert-below", label: "New rule below" },
];

/**
 * A step a rule takes: `up` and `down` reorder it
 * among its siblings, `indent` makes it a child of the sibling above it, and
 * `outdent` moves it out of its parent to sit just past it. Each carries the
 * rule's children with it.
 */
export type RuleMoveDirection = "up" | "down" | "indent" | "outdent";

/** Which of a rule's four moves the model would carry out from where it stands. */
export interface RuleMoveCapabilities {
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly canIndent: boolean;
  readonly canOutdent: boolean;
}

/**
 * The steps `capabilities` says the rule can take, in reading order: up, down,
 * outdent, indent. A direction absent from the list is one the model would
 * refuse, so asking for it is left alone.
 */
export function ruleMoveDirections(capabilities: RuleMoveCapabilities): RuleMoveDirection[] {
  const directions: RuleMoveDirection[] = [];
  if (capabilities.canMoveUp) directions.push("up");
  if (capabilities.canMoveDown) directions.push("down");
  if (capabilities.canOutdent) directions.push("outdent");
  if (capabilities.canIndent) directions.push("indent");
  return directions;
}

/**
 * What an operation acts on, which the selected cell decides: the tile a tile
 * cell stands, the rule a handle stands, and the end of the side an add-tile
 * control stands, which a paste appends to.
 */
export type PageGridSubject =
  | { readonly kind: "tile"; readonly ruleId: string; readonly side: RuleSide; readonly tileIndex: number }
  | { readonly kind: "rule"; readonly ruleId: string }
  | { readonly kind: "side-end"; readonly ruleId: string; readonly side: RuleSide };

/**
 * Where a rule an insertion makes is put: straight after the rule `ruleId`
 * names, or at the end of the page.
 */
export type PageGridInsertionPoint =
  | { readonly kind: "after-rule"; readonly ruleId: string }
  | { readonly kind: "page-end" };

/**
 * One operation the selection asks for, and what it is aimed at: the subject
 * every verb but the insertion acts on, and the point an insertion puts its rule
 * at.
 */
export type PageGridOperation =
  | { readonly verb: Exclude<PageGridVerb, "insert-rule">; readonly subject: PageGridSubject }
  | { readonly verb: "insert-rule"; readonly at: PageGridInsertionPoint };

/** What a key press asks of the page's selection. */
export type PageGridKeyResult = { readonly kind: "inert" } | { readonly kind: "move"; readonly cursor: PageGridCursor };

/** The result returned for every key press the grid leaves alone. */
const inertResult: PageGridKeyResult = { kind: "inert" };

/** A step across the grid, named as the arrow key that asks for it. */
type PageGridDirection = "left" | "right" | "up" | "down";

/** The direction `key` asks for, or undefined for every key the grid leaves alone. */
function pageGridDirection(key: string): PageGridDirection | undefined {
  switch (key) {
    case "ArrowLeft":
      return "left";
    case "ArrowRight":
      return "right";
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    default:
      return undefined;
  }
}

/**
 * The key `cell` is addressed by, unique across the page and stable while the
 * rule holds that cell.
 */
export function pageGridCellKey(cell: PageGridCell): string {
  switch (cell.kind) {
    case "handle":
      return `${cell.ruleId}:handle`;
    case "trigger":
      return `${cell.ruleId}:trigger`;
    case "tile":
      return `${cell.ruleId}:tile:${cell.side}:${cell.tileIndex}`;
    case "append":
      return `${cell.ruleId}:append:${cell.side}`;
    case "append-rule":
      return "append-rule";
  }
}

/** The two sides in the order a rule's row reads them. */
const kRowSides = [RuleSide.When, RuleSide.Do] as const;

/**
 * The page's rows, in reading order: for each rule in `descriptors`, one row --
 * the handle, the trigger-mode switch, the WHEN tiles, the WHEN add-tile
 * control, the DO tiles, the DO add-tile control. An add-tile control the side
 * does not offer stands no cell, and a trigger capsule offering no choice of
 * mode stands no cell.
 *
 * The last row is always the page's add-rule control, so a page holding no
 * rules still stands one cell.
 */
export function pageGridRows(descriptors: readonly RuleCellDescriptor[]): PageGridCell[][] {
  const rows: PageGridCell[][] = [];
  for (const descriptor of descriptors) {
    const ruleId = descriptor.ruleId;
    const row: PageGridCell[] = [{ kind: "handle", ruleId }];
    if (descriptor.triggerSwitchable) row.push({ kind: "trigger", ruleId });
    for (const side of kRowSides) {
      const isWhen = side === RuleSide.When;
      const count = isWhen ? descriptor.whenTileCount : descriptor.doTileCount;
      for (let tileIndex = 0; tileIndex < count; tileIndex++) {
        row.push({ kind: "tile", ruleId, side, tileIndex });
      }
      if (isWhen ? descriptor.whenAppendable : descriptor.doAppendable) {
        row.push({ kind: "append", ruleId, side });
      }
    }
    rows.push(row);
  }
  rows.push([kAppendRuleCell]);
  return rows;
}

/** The place a cell stands in, as a row of the page and a column along it. */
export interface PageGridPosition {
  readonly row: number;
  readonly column: number;
}

/** Where `cell` stands in `rows`, or undefined when the grid no longer holds it. */
export function pageGridCellPosition(
  rows: readonly (readonly PageGridCell[])[],
  cell: PageGridCell
): PageGridPosition | undefined {
  const key = pageGridCellKey(cell);
  for (let row = 0; row < rows.length; row++) {
    const column = rows[row].findIndex((candidate) => pageGridCellKey(candidate) === key);
    if (column !== -1) return { row, column };
  }
  return undefined;
}

/** The cursor resting at `position` of `rows`, with both coordinates clamped into the grid. */
function cursorAtPosition(
  rows: readonly (readonly PageGridCell[])[],
  position: PageGridPosition
): PageGridCursor | undefined {
  const row = rows[Math.min(Math.max(position.row, 0), rows.length - 1)];
  if (row === undefined || row.length === 0) return undefined;
  const column = Math.min(Math.max(position.column, 0), row.length - 1);
  return { cell: row[column], desiredColumn: column };
}

/**
 * The cursor resting on `cell`, with the desired column set to the column that
 * cell stands in.
 *
 * A `cell` the grid no longer holds rests instead on whatever stands at
 * `landing`, the place the selection is to take when its cell leaves the page,
 * with both coordinates clamped into the grid. Without a `landing` it falls back
 * to its own rule's handle, and then to the grid's first cell, so the selection
 * always addresses a cell that exists. With no `cell` named, returns the
 * selection the editor opens at, which is the first rule's handle whatever that
 * rule holds, and the page's add-rule control for a page holding no rules.
 *
 * Pass the rows {@link pageGridRows} builds, which always hold at least the
 * add-rule row.
 */
export function resolvePageGridCursor(
  rows: readonly (readonly PageGridCell[])[],
  cell?: PageGridCell,
  landing?: PageGridPosition
): PageGridCursor {
  const wanted = cell ?? rows[0][0];
  const at = pageGridCellPosition(rows, wanted);
  if (at !== undefined) return { cell: rows[at.row][at.column], desiredColumn: at.column };
  if (landing !== undefined) {
    const landed = cursorAtPosition(rows, landing);
    if (landed !== undefined) return landed;
  }
  if (wanted.kind !== "append-rule") {
    const handle: PageGridCell = { kind: "handle", ruleId: wanted.ruleId };
    const handleAt = pageGridCellPosition(rows, handle);
    if (handleAt !== undefined) return { cell: handle, desiredColumn: handleAt.column };
  }
  return { cell: rows[0][0], desiredColumn: 0 };
}

/**
 * What pressing `key` does to the page's selection. The arrow keys step it:
 * left and right along the row the cursor stands in, up and down between rows
 * and so between rules. Vertical movement carries `cursor.desiredColumn`,
 * resting at the last cell of a shorter row and returning to that column on the
 * next step; horizontal movement sets it to the column it lands in. Nothing
 * wraps. Inert for a step off any edge, for every other key, for a cursor the
 * grid no longer holds, and for a `placement` of "inside-cell", which is the
 * keyboard held by a control the cell contains.
 */
export function decidePageGridKey(
  rows: readonly (readonly PageGridCell[])[],
  cursor: PageGridCursor | undefined,
  key: string,
  placement: PageGridFocusPlacement
): PageGridKeyResult {
  const direction = pageGridDirection(key);
  if (direction === undefined || placement !== "on-cell" || cursor === undefined) return inertResult;
  const at = pageGridCellPosition(rows, cursor.cell);
  if (at === undefined) return inertResult;
  if (direction === "left" || direction === "right") {
    const row = rows[at.row];
    const column = at.column + (direction === "right" ? 1 : -1);
    if (column < 0 || column >= row.length) return inertResult;
    return { kind: "move", cursor: { cell: row[column], desiredColumn: column } };
  }
  const row = rows[at.row + (direction === "down" ? 1 : -1)];
  if (row === undefined) return inertResult;
  const column = Math.min(cursor.desiredColumn, row.length - 1);
  return { kind: "move", cursor: { cell: row[column], desiredColumn: cursor.desiredColumn } };
}

/**
 * The step `key` takes a rule by: ArrowUp and ArrowDown reorder it among its
 * siblings, ArrowLeft outdents it and ArrowRight indents it. Undefined for every
 * other key.
 */
export function ruleMoveDirectionForKey(key: string): RuleMoveDirection | undefined {
  switch (key) {
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "ArrowLeft":
      return "outdent";
    case "ArrowRight":
      return "indent";
    default:
      return undefined;
  }
}

/**
 * What a key press does to the page. `consume` is a press the page claims that
 * asks nothing of it, which the browser is not left to act on.
 */
export type PageKeyResult =
  | { readonly kind: "inert" }
  | { readonly kind: "consume" }
  | { readonly kind: "select"; readonly cursor: PageGridCursor }
  | { readonly kind: "move-rule"; readonly ruleId: string; readonly direction: RuleMoveDirection };

const inertPageKey: PageKeyResult = { kind: "inert" };
const consumedPageKey: PageKeyResult = { kind: "consume" };

/**
 * What pressing `press` does to the page. The plain arrows move the selection, as
 * {@link decidePageGridKey} decides, and the arrows held with the clipboard
 * modifier step the rule the selection's cell belongs to, leaving the selection
 * on it. On the page's add-rule control, which belongs to no rule, a modified
 * arrow is consumed: the horizontal pair is the browser's back and forward
 * gestures.
 *
 * The keys pressed on the number of the marked rule are read by
 * {@link decideMarkedRuleKey} instead.
 */
export function decidePageKey(
  rows: readonly (readonly PageGridCell[])[],
  cursor: PageGridCursor | undefined,
  press: PageGridKeyPress
): PageKeyResult {
  if (press.withCommand && press.placement === "on-cell") {
    const direction = ruleMoveDirectionForKey(press.key);
    if (direction === undefined) return inertPageKey;
    const ruleId = cursor === undefined ? undefined : pageGridOwningRule(cursor.cell);
    return ruleId === undefined ? consumedPageKey : { kind: "move-rule", ruleId, direction };
  }
  const stepped = decidePageGridKey(rows, cursor, press.key, press.placement);
  return stepped.kind === "move" ? { kind: "select", cursor: stepped.cursor } : inertPageKey;
}

/** One key pressed on the number of the marked rule or on a control of the rule bar. */
export interface MarkedRuleKeyPress {
  /** The key, as the keyboard event names it. */
  readonly key: string;
  /** True while Meta or Control is held. */
  readonly withCommand: boolean;
  /** True for a press the held key repeats. Read as a first press when omitted. */
  readonly isRepeat?: boolean;
}

/**
 * What a key asks of the marked rule. `put-back` takes its open steps back and
 * lets it go. `none` is a key of the rule's own that has nothing to do.
 */
export type MarkedRuleKeyEffect =
  | { readonly kind: "step"; readonly direction: RuleMoveDirection }
  | { readonly kind: "operate"; readonly operation: RuleOperation }
  | { readonly kind: "let-go" }
  | { readonly kind: "put-back" }
  | { readonly kind: "none" };

/** The operation each verb comes to on a whole rule. */
const kRuleOperations: Record<PageGridVerb, RuleOperation> = {
  delete: "delete",
  copy: "copy",
  cut: "cut",
  paste: "paste-below",
  "insert-rule": "insert-below",
};

/**
 * What pressing `press` asks of the marked rule, with the keyboard on its number
 * or on a control of the rule bar, or undefined for a key that is not the rule's.
 * On the bar, Enter and Space are the control's own. A held key repeats its step
 * and nothing else.
 */
export function decideMarkedRuleKey(press: MarkedRuleKeyPress, on: "number" | "bar"): MarkedRuleKeyEffect | undefined {
  const direction = ruleMoveDirectionForKey(press.key);
  if (direction !== undefined) return { kind: "step", direction };
  const effect = markedRuleEffect(press, on);
  return effect !== undefined && press.isRepeat ? { kind: "none" } : effect;
}

function markedRuleEffect(press: MarkedRuleKeyPress, on: "number" | "bar"): MarkedRuleKeyEffect | undefined {
  const verb = pageGridVerb(press);
  if (verb !== undefined) return { kind: "operate", operation: kRuleOperations[verb] };
  if (press.withCommand) return undefined;
  if (press.key === "Escape") return { kind: "put-back" };
  if (on === "bar") return undefined;
  return press.key === "Enter" || press.key === " " ? { kind: "let-go" } : undefined;
}

/** The operation `verb` comes to on the rule whose number the selection rests on. */
export function ruleOperationOf(verb: PageGridOperation["verb"]): RuleOperation {
  return kRuleOperations[verb];
}

/** The verb `press` asks for, or undefined for every key that asks for none. */
function pageGridVerb(press: Pick<PageGridKeyPress, "key" | "withCommand">): PageGridVerb | undefined {
  if (press.withCommand) {
    switch (press.key) {
      case "c":
        return "copy";
      case "x":
        return "cut";
      case "v":
        return "paste";
      case "Enter":
        return "insert-rule";
      default:
        return undefined;
    }
  }
  return press.key === "Delete" || press.key === "Backspace" ? "delete" : undefined;
}

/**
 * What `cell` stands for, or undefined for a cell standing for nothing an
 * operation can act on, which the trigger-mode switch and the page's add-rule
 * control both are.
 */
function pageGridSubject(cell: PageGridCell): PageGridSubject | undefined {
  switch (cell.kind) {
    case "handle":
      return { kind: "rule", ruleId: cell.ruleId };
    case "tile":
      return { kind: "tile", ruleId: cell.ruleId, side: cell.side, tileIndex: cell.tileIndex };
    case "append":
      return { kind: "side-end", ruleId: cell.ruleId, side: cell.side };
    case "trigger":
    case "append-rule":
      return undefined;
  }
}

/**
 * The rule `cell` belongs to, or undefined for the page's add-rule control,
 * which belongs to no rule. A tile belongs to the rule holding it, so every cell
 * of a rule names that one rule.
 *
 * Use it for an insertion's starting point only; read the subject an operation
 * acts on from {@link pageGridSubject}.
 */
function pageGridOwningRule(cell: PageGridCell): string | undefined {
  return cell.kind === "append-rule" ? undefined : cell.ruleId;
}

/** True when `verb` has something to do to `subject`. */
function verbActsOn(verb: Exclude<PageGridVerb, "insert-rule">, subject: PageGridSubject): boolean {
  switch (verb) {
    case "delete":
    case "cut":
    case "copy":
      return subject.kind !== "side-end";
    case "paste":
      return true;
  }
}

/**
 * The operation pressing `press` on `cell` asks for, or undefined when the key
 * stays the browser's. Delete and Cmd/Ctrl+C, +X and +V act on the subject the
 * cell stands for: a tile cell its tile, a handle its whole rule, an add-tile
 * control the end of that side, which only a paste acts on. The trigger-mode
 * switch and the page's add-rule control stand for no subject. Cmd/Ctrl+Enter
 * inserts a rule from every cell: after the cell's rule, and at the page's end
 * from the add-rule control. A press arriving from inside the cell belongs to
 * the control there.
 */
export function decidePageGridOperation(cell: PageGridCell, press: PageGridKeyPress): PageGridOperation | undefined {
  if (press.placement !== "on-cell") return undefined;
  const verb = pageGridVerb(press);
  if (verb === undefined) return undefined;
  if (verb === "insert-rule") {
    const owner = pageGridOwningRule(cell);
    return { verb, at: owner === undefined ? { kind: "page-end" } : { kind: "after-rule", ruleId: owner } };
  }
  const subject = pageGridSubject(cell);
  if (subject === undefined || !verbActsOn(verb, subject)) return undefined;
  return { verb, subject };
}
