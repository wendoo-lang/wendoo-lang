// ---------------------------------------------------------------------------
// Core documentation manifest -- locale-independent metadata for all core
// tile and concept docs. Content strings are loaded separately per locale.
//
// Each entry's `contentKey` matches the filename stem under
// content/{locale}/tiles/ or content/{locale}/concepts/.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Tile doc metadata
// ---------------------------------------------------------------------------

export interface CoreTileDocMeta {
  /** Full tile ID as registered in the brain services (e.g., "tile.op->and"). */
  tileId: string;
  /** Search/filter tags. */
  tags: string[];
  /** Display category for sidebar grouping. */
  category: string;
  /** Key into the locale content map (matches filename stem). */
  contentKey: string;
}

/** Documentation manifest for built-in core tiles. Pair each entry with the markdown content keyed by `contentKey`. */
export const coreTileDocs: readonly CoreTileDocMeta[] = [
  // -- Operators: logic ------------------------------------------------------
  {
    tileId: "tile.op->and",
    tags: ["and", "both", "logic", "boolean", "operators"],
    category: "Operators",
    contentKey: "op-and",
  },
  {
    tileId: "tile.op->or",
    tags: ["or", "either", "logic", "boolean", "operators"],
    category: "Operators",
    contentKey: "op-or",
  },
  {
    tileId: "tile.op->not",
    tags: ["not", "opposite", "reverse", "logic", "boolean", "operators"],
    category: "Operators",
    contentKey: "op-not",
  },

  // -- Operators: arithmetic -------------------------------------------------
  {
    tileId: "tile.op->add",
    tags: ["plus", "add", "sum", "join", "text", "math", "arithmetic", "operators"],
    category: "Operators",
    contentKey: "op-add",
  },
  {
    tileId: "tile.op->sub",
    tags: ["minus", "subtract", "difference", "math", "arithmetic", "operators"],
    category: "Operators",
    contentKey: "op-subtract",
  },
  {
    tileId: "tile.op->mul",
    tags: ["multiplied by", "multiply", "times", "math", "arithmetic", "operators"],
    category: "Operators",
    contentKey: "op-multiply",
  },
  {
    tileId: "tile.op->div",
    tags: ["divided by", "divide", "division", "math", "arithmetic", "operators"],
    category: "Operators",
    contentKey: "op-divide",
  },
  {
    tileId: "tile.op->mod",
    tags: ["modulo", "remainder", "even", "odd", "math", "arithmetic", "operators"],
    category: "Operators",
    contentKey: "op-modulo",
  },
  {
    tileId: "tile.op->neg",
    tags: ["negative", "negate", "sign", "math", "arithmetic", "operators"],
    category: "Operators",
    contentKey: "op-negate",
  },

  // -- Operators: comparison -------------------------------------------------
  {
    tileId: "tile.op->eq",
    tags: ["equal to", "equals", "same", "comparison", "boolean", "operators"],
    category: "Operators",
    contentKey: "op-equal",
  },
  {
    tileId: "tile.op->ne",
    tags: ["not equal to", "different", "comparison", "boolean", "operators"],
    category: "Operators",
    contentKey: "op-not-equal",
  },
  {
    tileId: "tile.op->lt",
    tags: ["less than", "smaller", "comparison", "boolean", "operators"],
    category: "Operators",
    contentKey: "op-less-than",
  },
  {
    tileId: "tile.op->le",
    tags: ["less than or equal to", "at most", "comparison", "boolean", "operators"],
    category: "Operators",
    contentKey: "op-less-equal",
  },
  {
    tileId: "tile.op->gt",
    tags: ["greater than", "more than", "larger", "comparison", "boolean", "operators"],
    category: "Operators",
    contentKey: "op-greater-than",
  },
  {
    tileId: "tile.op->ge",
    tags: ["greater than or equal to", "at least", "comparison", "boolean", "operators"],
    category: "Operators",
    contentKey: "op-greater-equal",
  },

  // -- Operators: assignment -------------------------------------------------
  {
    tileId: "tile.op->assign",
    tags: ["gets", "set", "assign", "store", "assignment", "variables", "operators"],
    category: "Operators",
    contentKey: "op-assign",
  },

  // -- Parentheses: two tiles, one page ---------------------------------------
  {
    tileId: "tile.cf->open-paren",
    tags: ["parentheses", "brackets", "group", "order", "operators"],
    category: "Operators",
    contentKey: "cf-parentheses",
  },
  {
    tileId: "tile.cf->close-paren",
    tags: ["parentheses", "brackets", "group", "order", "operators"],
    category: "Operators",
    contentKey: "cf-parentheses",
  },

  // -- Control flow ----------------------------------------------------------
  {
    tileId: "tile.actuator->switch-page",
    tags: ["pages", "navigation", "control flow"],
    category: "Control Flow",
    contentKey: "cf-switch-page",
  },

  // -- Core sensors ----------------------------------------------------------
  {
    tileId: "tile.sensor->on-page-entered",
    tags: ["pages", "events", "sensors"],
    category: "Sensors",
    contentKey: "sensor-on-page-entered",
  },
  {
    tileId: "tile.sensor->sensor.timeout",
    tags: ["time", "delay", "timer", "sensors"],
    category: "Sensors",
    contentKey: "sensor-timeout",
  },
  {
    tileId: "tile.sensor->random",
    tags: ["random", "numbers", "sensors"],
    category: "Sensors",
    contentKey: "sensor-random",
  },

  // -- Shapers ---------------------------------------------------------------
  {
    tileId: "tile.shaper->once",
    tags: ["edge", "once", "events", "shapers"],
    category: "Shapers",
    contentKey: "shaper-once",
  },
  {
    tileId: "tile.shaper->threshold",
    tags: ["hysteresis", "threshold", "numbers", "shapers"],
    category: "Shapers",
    contentKey: "shaper-threshold",
  },
  {
    tileId: "tile.shaper->count",
    tags: ["count", "edge", "events", "shapers"],
    category: "Shapers",
    contentKey: "shaper-count",
  },
  {
    tileId: "tile.shaper->invert",
    tags: ["invert", "not", "level", "shapers"],
    category: "Shapers",
    contentKey: "shaper-invert",
  },
  {
    tileId: "tile.shaper->latch",
    tags: ["latch", "hold", "memory", "shapers"],
    category: "Shapers",
    contentKey: "shaper-latch",
  },
  {
    tileId: "tile.shaper->toggle",
    tags: ["toggle", "switch", "edge", "memory", "shapers"],
    category: "Shapers",
    contentKey: "shaper-toggle",
  },
  {
    tileId: "tile.shaper->nth",
    tags: ["nth", "every", "edge", "count", "shapers"],
    category: "Shapers",
    contentKey: "shaper-nth",
  },
  {
    tileId: "tile.shaper->sustained",
    tags: ["sustained", "hold", "long press", "time", "shapers"],
    category: "Shapers",
    contentKey: "shaper-sustained",
  },
  {
    tileId: "tile.shaper->linger",
    tags: ["linger", "extend", "stretch", "time", "shapers"],
    category: "Shapers",
    contentKey: "shaper-linger",
  },
  {
    tileId: "tile.shaper->cooldown",
    tags: ["cooldown", "rate", "limit", "time", "shapers"],
    category: "Shapers",
    contentKey: "shaper-cooldown",
  },
  {
    tileId: "tile.shaper->mapped",
    tags: ["mapped", "scale", "range", "numbers", "shapers"],
    category: "Shapers",
    contentKey: "shaper-mapped",
  },
  {
    tileId: "tile.shaper->changed",
    tags: ["changed", "change", "edge", "difference", "shapers"],
    category: "Shapers",
    contentKey: "shaper-changed",
  },
  {
    tileId: "tile.shaper->smoothed",
    tags: ["smoothed", "smooth", "ease", "noise", "numbers", "time", "shapers"],
    category: "Shapers",
    contentKey: "shaper-smoothed",
  },
  {
    tileId: "tile.shaper->ramp",
    tags: ["ramp", "fade", "climb", "hold", "time", "shapers"],
    category: "Shapers",
    contentKey: "shaper-ramp",
  },

  // -- Parameters & Modifiers ------------------------------------------------
  {
    tileId: "tile.parameter->above",
    tags: ["threshold", "parameter"],
    category: "Parameters & Modifiers",
    contentKey: "parameter-above",
  },
  {
    tileId: "tile.parameter->below",
    tags: ["threshold", "parameter"],
    category: "Parameters & Modifiers",
    contentKey: "parameter-below",
  },
  {
    tileId: "tile.parameter->from",
    tags: ["mapped", "scale", "parameter"],
    category: "Parameters & Modifiers",
    contentKey: "parameter-from",
  },
  {
    tileId: "tile.parameter->input-to",
    tags: ["mapped", "scale", "parameter"],
    category: "Parameters & Modifiers",
    contentKey: "parameter-input-to",
  },
  {
    tileId: "tile.parameter->as",
    tags: ["mapped", "scale", "parameter"],
    category: "Parameters & Modifiers",
    contentKey: "parameter-as",
  },
  {
    tileId: "tile.parameter->output-to",
    tags: ["mapped", "scale", "parameter"],
    category: "Parameters & Modifiers",
    contentKey: "parameter-output-to",
  },
  {
    tileId: "tile.parameter->by",
    tags: ["changed", "amount", "parameter"],
    category: "Parameters & Modifiers",
    contentKey: "parameter-by",
  },

  // -- Page sensors ----------------------------------------------------------
  {
    tileId: "tile.sensor->current-page",
    tags: ["pages", "navigation", "sensors"],
    category: "Pages",
    contentKey: "sensor-current-page",
  },
  {
    tileId: "tile.sensor->previous-page",
    tags: ["pages", "navigation", "sensors"],
    category: "Pages",
    contentKey: "sensor-previous-page",
  },

  // -- Variable factories ----------------------------------------------------
  {
    tileId: "tile.var.factory->boolean",
    tags: ["variables", "boolean", "factory"],
    category: "Variables",
    contentKey: "var-factory-boolean",
  },
  {
    tileId: "tile.var.factory->number",
    tags: ["variables", "number", "factory"],
    category: "Variables",
    contentKey: "var-factory-number",
  },
  {
    tileId: "tile.var.factory->string",
    tags: ["variables", "string", "text", "factory"],
    category: "Variables",
    contentKey: "var-factory-string",
  },

  // -- Literal factories -----------------------------------------------------
  {
    tileId: "tile.lit.factory->number",
    tags: ["literals", "number", "factory"],
    category: "Literals",
    contentKey: "lit-factory-number",
  },
  {
    tileId: "tile.lit.factory->string",
    tags: ["literals", "string", "text", "factory"],
    category: "Literals",
    contentKey: "lit-factory-string",
  },
] as const;

// ---------------------------------------------------------------------------
// Concept doc metadata
// ---------------------------------------------------------------------------

export interface CoreConceptDocMeta {
  /** Unique concept identifier. */
  id: string;
  /** Display title. */
  title: string;
  /** Search/filter tags. */
  tags: string[];
  /** Key into the locale content map (matches filename stem). */
  contentKey: string;
}

/**
 * Documentation manifest for core conceptual articles (not tied to a specific tile).
 * Listed in reading order: the basics first, each page after the ones it builds on.
 */
export const coreConceptDocs: readonly CoreConceptDocMeta[] = [
  {
    id: "rule-evaluation",
    title: "How Rules Work",
    tags: ["rules", "frames", "order", "child rules", "fundamentals"],
    contentKey: "rule-evaluation",
  },
  {
    id: "pages",
    title: "Pages",
    tags: ["pages", "navigation", "control flow", "fundamentals"],
    contentKey: "pages",
  },
  {
    id: "literals",
    title: "Literals",
    tags: ["literals", "values", "numbers", "fundamentals"],
    contentKey: "literals",
  },
  {
    id: "variables",
    title: "Variables",
    tags: ["variables", "state", "storage", "fundamentals"],
    contentKey: "variables",
  },
  {
    id: "typing-tiles",
    title: "Typing Tiles",
    tags: ["typing", "search", "keyboard", "numbers", "text", "variables"],
    contentKey: "typing-tiles",
  },
  {
    id: "operators",
    title: "Operators",
    tags: ["operators", "math", "comparison", "logic", "order", "parentheses", "fundamentals"],
    contentKey: "operators",
  },
  {
    id: "data-types",
    title: "Data Types",
    tags: ["types", "variables", "literals", "fundamentals"],
    contentKey: "data-types",
  },
  {
    id: "trigger-modes",
    title: "Rule Triggers: WHEN, ELSE and THEN",
    tags: ["rules", "triggers", "else", "then", "sequencing", "fundamentals"],
    contentKey: "trigger-modes",
  },
  {
    id: "sequencing",
    title: "Sequencing Rules",
    tags: ["rules", "sequencing", "children", "nesting", "then", "fundamentals"],
    contentKey: "sequencing",
  },
  {
    id: "shapers",
    title: "Shapers",
    tags: ["rules", "shapers", "once", "timing", "state", "fundamentals"],
    contentKey: "shapers",
  },
  {
    id: "combining-shapers",
    title: "Combining Shapers",
    tags: ["rules", "shapers", "combinations", "examples"],
    contentKey: "combining-shapers",
  },
  {
    id: "nothing",
    title: "When There Is No Value",
    tags: ["nil", "nothing", "values", "parameters", "fundamentals"],
    contentKey: "nothing",
  },
] as const;
