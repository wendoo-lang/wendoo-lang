import type { ReadonlyList } from "@wendoo/core";
import type { ITileCatalog } from "@wendoo/core/brain";
import {
  type BrainCommandHistory,
  type BrainDef,
  BrainEditOrigin,
  ReplaceBrainCommand,
} from "@wendoo/core/brain/model";
import type { ReactNode } from "react";

/**
 * A separate brain holding what `brainDef` holds right now, carrying its id,
 * with every tile no page places dropped from its catalog. Later edits to
 * `brainDef` do not reach it, and `brainDef` itself is left untouched.
 */
export function detachedBrainSnapshot(brainDef: BrainDef): BrainDef {
  const snapshot = brainDef.workingCopy();
  snapshot.purgeUnusedTiles();
  return snapshot;
}

/**
 * Report every edit made through `history` to `onChange`: each command, undo,
 * redo and cleared history run by the person or by a tool call. Changes run
 * under {@link BrainEditOrigin.Editor} report nothing, and neither does a
 * command joining a batch still open; the batch reports once as it closes,
 * whether it is ended or aborted. A change while `readBrain` returns undefined
 * reports nothing.
 *
 * `onChange` is handed a function taking a {@link detachedBrainSnapshot} of the
 * brain `readBrain` returned at the change, read when the function is called, and
 * who the edit came from.
 *
 * @returns A function that stops the reporting.
 */
export function watchBrainEdits(
  history: BrainCommandHistory,
  readBrain: () => BrainDef | undefined,
  onChange: (snapshot: () => BrainDef, origin: BrainEditOrigin) => void
): () => void {
  return history.onChange((origin) => {
    if (origin === BrainEditOrigin.Editor || history.isBatchOpen()) return;
    const brainDef = readBrain();
    if (brainDef === undefined) return;
    onChange(() => detachedBrainSnapshot(brainDef), origin);
  });
}

/**
 * Replace everything `brainDef` holds with what `replacement` holds, as one
 * undoable step on `history`. `brainDef` keeps its own id, and takes on the
 * persisted references `replacement` carries so its unresolved tiles keep
 * their persisted identity.
 *
 * @param extraCatalogs - Catalogs the replaced content resolves tiles against;
 *   `brainDef`'s own when omitted.
 */
export function replaceBrainContent(
  history: BrainCommandHistory,
  brainDef: BrainDef,
  replacement: BrainDef,
  extraCatalogs?: ReadonlyList<ITileCatalog>
): void {
  const refs = brainDef.persistedIdRefs();
  replacement.persistedIdRefs().forEach((ref, id) => {
    refs.set(id, ref);
  });
  history.executeCommand(new ReplaceBrainCommand(brainDef, replacement.toJson(), extraCatalogs));
}

/**
 * A control the brain editor's footer stands.
 *
 * - `cancel` -- closes without handing the edits over, through the discard confirmation
 * - `submit` -- hands the edited brain to the host
 * - `close` -- closes, the host already holding every edit
 */
export type BrainEditorFooterControl = "cancel" | "submit" | "close";

/** The chrome a brain editing session stands. */
export interface BrainEditorChrome {
  /** The footer's controls, in the order they stand. An editor without a footer has none. */
  readonly footerControls: readonly BrainEditorFooterControl[];
  /** The row that ends with the close button, or undefined where the footer closes the editor or nothing does. */
  readonly closeButtonPlace?: "top-row" | "header" | undefined;
  /** Whether the person can close the editor. */
  readonly canClose: boolean;
  /** Where the zoom stands: in the footer, or in the menu of an editor without one. */
  readonly zoomPlace: "footer" | "menu";
  /** True when closing with edits standing first asks to discard them. */
  readonly closeConfirmsDiscard: boolean;
}

const kModalChrome: BrainEditorChrome = {
  footerControls: ["cancel", "submit"],
  canClose: true,
  zoomPlace: "footer",
  closeConfirmsDiscard: true,
};
const kContinuousChrome: BrainEditorChrome = {
  footerControls: ["close"],
  canClose: true,
  zoomPlace: "footer",
  closeConfirmsDiscard: false,
};

/** Whether a host's `topRow` gives the editor a row to stand: anything but nothing at all. */
export function standsTopRow(topRow: ReactNode): boolean {
  return topRow !== undefined && topRow !== null && typeof topRow !== "boolean";
}

/**
 * The chrome the session `props` ask for: a continuous one when `continuous`
 * is true, and a modal one otherwise. A continuous one may be without a footer,
 * and is then closed from the end of the top row, or of the header where there is
 * no such row. One that never closes, in an area of the page, has no control for it.
 */
export function brainEditorChrome(props: {
  readonly continuous?: boolean;
  readonly neverCloses?: boolean | undefined;
  readonly area?: HTMLElement | null | undefined;
  readonly hideFooter?: boolean | undefined;
  readonly topRow?: ReactNode;
}): BrainEditorChrome {
  if (props.continuous !== true) return kModalChrome;
  const canClose = props.neverCloses !== true || props.area == null;
  if (props.hideFooter !== true) {
    return canClose ? kContinuousChrome : { ...kContinuousChrome, footerControls: [], canClose };
  }
  return {
    footerControls: [],
    closeButtonPlace: !canClose ? undefined : standsTopRow(props.topRow) ? "top-row" : "header",
    canClose,
    zoomPlace: "menu",
    closeConfirmsDiscard: false,
  };
}
