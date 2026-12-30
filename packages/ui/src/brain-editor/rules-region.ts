/**
 * Marks the region the editor's rules lay out in. It covers the rules alone:
 * the editor's chrome and the side region stand outside it.
 */
export const kBrainRulesAttribute = "data-brain-rules";

/** Attribute the rules' region carries where the page behind the editor shows through it, valued empty. See "See-through grounds" in `ui.css`. */
export const kSeeThroughAttribute = "data-see-through";

/** Id of the rules' region. A host's tabs that choose the brain to edit name it as what they control. */
export const kBrainRulesRegionId = "brain-editor-rules";

/**
 * Attribute the rules' region carries while the side panel stands in its place,
 * valued empty. The rules are then laid out as ever, so they scroll and keep
 * where they stand, but are neither seen, nor reached by Tab or a screen reader.
 */
export const kRulesAwayAttribute = "data-rules-away";
