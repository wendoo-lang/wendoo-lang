/**
 * Marks the region the editor's rules lay out in. It covers the rules alone:
 * the editor's chrome and the side region stand outside it.
 */
export const kBrainRulesAttribute = "data-brain-rules";

/**
 * Attribute the rules' region carries while the side panel stands in its place,
 * valued empty. The rules are then laid out as ever, so they scroll and keep
 * where they stand, but are neither seen, nor reached by Tab or a screen reader.
 */
export const kRulesAwayAttribute = "data-rules-away";
