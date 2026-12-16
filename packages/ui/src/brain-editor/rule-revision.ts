/**
 * A rule as {@link ruleRevisions} reads it: its trigger mode, the tile ids
 * standing on each of its sides, and the rules nested under it in the order they
 * stand.
 */
export interface RevisionRuleNode {
  /** The rule's trigger mode, as `IBrainRuleDef.trigger()` reads it. */
  readonly trigger: string;
  /** The ids of the tiles on the rule's WHEN side, in order. */
  readonly whenTileIds: readonly string[];
  /** The ids of the tiles on the rule's DO side, in order. */
  readonly doTileIds: readonly string[];
  /** The rules nested directly under this one, in the order they stand. */
  readonly children: readonly RevisionRuleNode[];
}

/** `ids` written so no two different lists can spell the same text. */
function spellIds(ids: readonly string[]): string {
  let out = "";
  for (const id of ids) out += `${id.length}:${id}`;
  return out;
}

/**
 * Reads every rule of `rules` and of the trees under them, appending one
 * revision per rule to `out` in depth-first pre-order.
 */
function readRevisions(rules: readonly RevisionRuleNode[], ancestorRevision: string, out: string[]): void {
  for (let index = 0; index < rules.length; index++) {
    const rule = rules[index];
    const precedes = index > 0 ? "1" : "0";
    const revision = `${ancestorRevision}|${precedes}${rule.trigger}:${spellIds(rule.whenTileIds)}>${spellIds(rule.doTileIds)}`;
    out.push(revision);
    readRevisions(rule.children, revision, out);
  }
}

/**
 * The revision of every rule in `rules` and of every rule nested under them, in
 * depth-first pre-order: a rule's own revision first, then its children's, then
 * the next rule at its own level.
 *
 * A rule's revision stands for everything the editor derives about it -- the
 * capabilities and output keys in scope, the tiles the oracle offers, whether a
 * tile consuming the preceding rule may stand in it -- and changes exactly when
 * its own tiles or trigger mode change, when the tiles of a rule it is nested
 * under change, or when it gains or loses a rule above it at its own level.
 * Revisions compare by value: equal trees spell equal revisions, and different
 * trees different ones.
 */
export function ruleRevisions(rules: readonly RevisionRuleNode[]): string[] {
  const out: string[] = [];
  readRevisions(rules, "", out);
  return out;
}
