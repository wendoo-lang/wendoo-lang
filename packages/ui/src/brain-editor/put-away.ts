/**
 * Attribute on what the brain editor puts away in a low space, naming what it makes
 * room for: `picker` on the row above the header, the header and the footer, away
 * while the tile picker is open, and `search` on the picker's bar, away while it
 * searches. The first three are away as well while a text field of a side panel that
 * stands in the rules' place holds the keyboard, and at any height while an
 * on-screen keyboard is up for a panel below the rules. A side panel marks with
 * `typing` what it puts away of its own, by its own styles, while it is typed in.
 * `ui.css` takes the editor's out of the layout, and so out of the reach of Tab and
 * of a screen reader. One that holds the keyboard stays until it has let it go.
 */
export const kPutAwayAttribute = "data-put-away";

/** Custom property that `ui.css` sets on the rules' region while the editor is low, and at no other time. */
export const kLowEditorVar = "--in-low-editor";
