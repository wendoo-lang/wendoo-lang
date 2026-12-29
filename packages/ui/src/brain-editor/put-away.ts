/**
 * Attribute on what the brain editor puts away in a low space, naming what it
 * makes room for: `picker` on the header and the footer, away while the tile
 * picker is open, and `search` on the picker's bar, away while it searches.
 * `ui.css` takes them out of the layout, and so out of the reach of Tab and of a
 * screen reader, by the height of the editor alone. One that holds the keyboard
 * stays until it has let it go.
 */
export const kPutAwayAttribute = "data-put-away";
