import { type ModifierTileInput, mod } from "@wendoo/core/app";
import { ICON_BASE } from "@/brain/icon-base";
import { TileIds } from "@/brain/tileids";

/**
 * `until done`: the rule waits until the action has finished. An action whose
 * call holds it settles its handle then, and at once when there is nothing to
 * wait for.
 */
export const UntilDone = mod(TileIds.Modifier.UntilDone);

/**
 * `immediately`: the action starts now, cutting off what the creature is doing
 * of the same kind. What is of the same kind, and what is not cut off, is each
 * action's own. A call that is cut off settles as if it had finished.
 */
export const Immediately = mod(TileIds.Modifier.Immediately);

/**
 * The tiles of the modifiers for actions that take time. An asynchronous
 * action takes one by listing {@link UntilDone} or {@link Immediately} in its
 * call spec and reading its slot.
 */
export const timingModifiers: ModifierTileInput[] = [
  { id: TileIds.Modifier.UntilDone, label: "until done", iconUrl: `${ICON_BASE}/until_done.svg` },
  { id: TileIds.Modifier.Immediately, label: "immediately", iconUrl: `${ICON_BASE}/immediately.svg` },
];
