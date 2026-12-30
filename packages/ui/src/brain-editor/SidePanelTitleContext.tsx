import { createContext } from "react";

/**
 * The element of the title row that a side panel puts its controls in, by a portal,
 * in place of a heading of its own. Undefined while the panel has no title row. The
 * editor gives it around the content it holds; a host that renders the content
 * elsewhere in its tree reads it where the editor puts the content, and gives it on.
 *
 * The row is the Tailwind group `side-panel-title`, and carries `data-title-alone`
 * while it stands without the panel under it: show words there, and hide the controls.
 */
export const SidePanelTitleContext = createContext<HTMLElement | undefined>(undefined);
