/**
 * The stacking steps the brain editor draws its layers at, lowest first, each
 * as the Tailwind z-index utility its element carries.
 *
 * The rule list shares one stacking context, so a step taken inside one rule
 * card compares directly against the same step inside any other. The tile
 * picker's dock is a sibling of the whole rule list and takes the step above all
 * of the cards, so the picker stands over every card it is laid across. The
 * dialog's own chrome is drawn in the dialog's stacking context, which holds
 * the whole rule list, so it stands above the picker whatever step the
 * picker takes.
 */

/**
 * The panels behind the tiles that belong together, drawn over their card's
 * fill. Stand them ahead of the tiles in the document, so the tiles, which take
 * no step of their own, are drawn over them.
 */
export const kAssociationPanelLayer = "z-0";

/** Rule rows and a tile's interior, drawn over their own card's fill and overlays. */
export const kRuleContentLayer = "z-10";

/** A tile's corner badges, and a rule card lifted by a drag: the top of a card's own chrome. */
export const kRuleChromeLayer = "z-30";

/** The dock the tile picker stands in, drawn over every rule card and all of its chrome. */
export const kOfferingLayer = "z-40";

/** The region a host's side panel stands in, a sibling of the rule list drawn over it. */
export const kSidePanelLayer = "z-45";

/**
 * The editor in an area of the page, in the stacking context of the document. The
 * dialogs, menus and panels over a page stand above it.
 */
export const kAreaLayer = "z-40";

/** The editor dialog's own chrome: its top-edge accent. */
export const kDialogChromeLayer = "z-50";
