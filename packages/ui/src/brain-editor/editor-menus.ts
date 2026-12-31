/** An entry of the page menu below its list of pages: a command on the page shown. */
export type PageMenuEntry = "rename-page" | "add-page-before" | "add-page-after" | "delete-page";

/** An entry of the brain menu, behind the header's "..." button. */
export type BrainMenuEntry =
  | "zoom"
  | "rename-brain"
  | "docs"
  | "undo-all-changes"
  | "copy"
  | "paste"
  | "save-file"
  | "load-file"
  | "print"
  | "exports";

/** The commands of the page menu, in the groups they stand in below the list of pages. */
export const kPageMenuGroups: readonly (readonly PageMenuEntry[])[] = [
  ["rename-page", "add-page-before", "add-page-after"],
  ["delete-page"],
];

const kBrainMenuGroups: readonly (readonly BrainMenuEntry[])[] = [
  ["zoom"],
  ["rename-brain"],
  ["docs", "undo-all-changes"],
  ["copy", "paste"],
  ["save-file", "load-file", "print"],
  ["exports"],
];

/** The entries of the brain menu in the groups they stand in, for an editor that is `without` some of them. */
export function brainMenuGroups(without: ReadonlySet<BrainMenuEntry>): readonly (readonly BrainMenuEntry[])[] {
  return kBrainMenuGroups
    .map((group) => group.filter((entry) => !without.has(entry)))
    .filter((group) => group.length > 0);
}
