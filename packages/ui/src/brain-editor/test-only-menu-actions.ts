import type { HeaderMenuActions } from "./BrainEditorHeader";

const nothing = { label: "", icon: null, run: () => {} };

/** Actions for a header whose menus stay closed. */
export const menuActionsOfNothing: HeaderMenuActions = {
  "add-page-before": nothing,
  "add-page-after": nothing,
  "delete-page": nothing,
  copy: nothing,
  paste: nothing,
  "save-file": nothing,
  "load-file": nothing,
  print: nothing,
};
