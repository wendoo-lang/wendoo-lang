import type { ProjectTile, RuleSideName } from "@wendoo/assistant-bridge";
import { RuleTriggerMode } from "@wendoo/core/brain";
import type { DrawnRule } from "./drawn-rule";
import { TileChip } from "./TileChip";
import type { TileLook } from "./tile-visuals";
import { unresolvedTileLook, useTileLooks } from "./tile-visuals";

/** Pixels a rule is indented per rule it stands under. */
const ruleIndentPx = 16;

/** The gradient a rule is drawn on. */
const ruleCardFill = "linear-gradient(55deg, var(--color-brain-rule-from) 0%, var(--color-brain-rule-to) 100%)";

/** The number a rule stands at on its page, drawn as a pill. */
function LinePill({ line }: { line: number }) {
  return (
    <span
      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-brain-pill-edge bg-brain-pill font-semibold text-[11px] text-brain-pill-ink"
      aria-hidden="true"
    >
      {line}
    </span>
  );
}

/** The word the trigger band's capsule stands for each mode. */
const triggerCapWords: Record<RuleTriggerMode, string> = {
  [RuleTriggerMode.When]: "WHEN",
  [RuleTriggerMode.Otherwise]: "ELSE",
  [RuleTriggerMode.Then]: "THEN",
};

/** The fill, rim, and letters the DO band's capsule wears. */
const doCapChrome = "bg-brain-capsule border-brain-capsule-edge text-brain-capsule-ink";

/** The fill, rim, and letters the trigger band's capsule wears for each mode. */
const triggerCapChrome: Record<RuleTriggerMode, string> = {
  [RuleTriggerMode.When]: doCapChrome,
  [RuleTriggerMode.Otherwise]:
    "bg-brain-capsule-otherwise border-brain-capsule-otherwise-edge text-brain-capsule-otherwise-ink",
  [RuleTriggerMode.Then]: "bg-brain-capsule-then border-brain-capsule-then-edge text-brain-capsule-then-ink",
};

/** Everything a side capsule wears but its fill, rim, and letter colors. */
const capsuleClasses =
  "inline-flex shrink-0 items-center rounded-sm rounded-l-md border px-1 py-px font-semibold text-[10px] tracking-wide";

/** The compact capsule opening one side of a rule, reading the trigger mode's word or DO. */
function SideCap({ word, chrome }: { word: string; chrome: string }) {
  return (
    <span className={`${capsuleClasses} ${chrome}`} aria-hidden="true">
      {word}
    </span>
  );
}

/**
 * One side of a rule: the capsule opening it, and the tiles standing on it,
 * wrapping as one band. A band holding no tiles draws nothing unless
 * `standsEmpty`, which stands it on its capsule alone.
 */
function RuleBand({
  side,
  word,
  chrome,
  standsEmpty,
  tiles,
  looks,
}: {
  side: RuleSideName;
  word: string;
  chrome: string;
  /** Draw the band on its capsule alone when it holds no tiles. */
  standsEmpty: boolean;
  tiles: readonly ProjectTile[];
  looks: readonly TileLook[];
}) {
  if (tiles.length === 0 && !standsEmpty) return null;
  return (
    <span data-assistant-side={side} className="flex flex-wrap items-center gap-1">
      <SideCap word={word} chrome={chrome} />
      {tiles.map((tile, at) => (
        <TileChip key={`${tile.tileId}-${at}`} tileId={tile.tileId} look={looks[at] as TileLook} />
      ))}
    </span>
  );
}

/** How the trigger mode reads aloud, ahead of the tiles gating the rule. */
const triggerReadings: Record<RuleTriggerMode, string> = {
  [RuleTriggerMode.When]: "when",
  [RuleTriggerMode.Otherwise]: "otherwise",
  [RuleTriggerMode.Then]: "then",
};

/**
 * How a rule reads aloud, for a reader who is given the whole line at once. A
 * rule in a mode other than `when` opens on the mode's word, whether or not it
 * carries any WHEN-side tiles.
 */
function ruleReading(trigger: RuleTriggerMode, when: readonly TileLook[], done: readonly TileLook[]): string {
  const words = (looks: readonly TileLook[]): string => looks.map((look) => look.label).join(", ");
  const mode = triggerReadings[trigger];
  const parts: string[] = [];
  if (when.length > 0) parts.push(`${mode} ${words(when)}`);
  else if (trigger !== RuleTriggerMode.When) parts.push(mode);
  if (done.length > 0) parts.push(`do ${words(done)}`);
  return parts.join(", ");
}

/**
 * One rule drawn with its tiles, standing in as far as the rules it is nested
 * under: its number where `line` gives one, and one wrapping band of chips per
 * side, each opened by that side's capsule.
 */
export function RuleCard({ rule, line }: { rule: DrawnRule; line?: number | undefined }) {
  const look = useTileLooks();
  const when = rule.when.map((tile) => look(tile.tileId, "when") ?? unresolvedTileLook(tile.label));
  const done = rule.do.map((tile) => look(tile.tileId, "do") ?? unresolvedTileLook(tile.label));
  return (
    <span
      data-assistant-rule={rule.ruleId}
      data-assistant-rule-depth={rule.depth}
      data-assistant-rule-trigger={rule.trigger}
      role="img"
      aria-label={ruleReading(rule.trigger, when, done)}
      style={{ marginLeft: rule.depth * ruleIndentPx, background: ruleCardFill }}
      className="flex items-start gap-1.5 rounded-lg border border-border px-1.5 py-1 text-sm shadow-sm"
    >
      {line !== undefined && (
        <span className="flex h-5 items-center">
          <LinePill line={line} />
        </span>
      )}
      <span className="flex min-w-0 flex-col gap-0.5">
        <RuleBand
          side="when"
          word={triggerCapWords[rule.trigger]}
          chrome={triggerCapChrome[rule.trigger]}
          standsEmpty={rule.trigger !== RuleTriggerMode.When}
          tiles={rule.when}
          looks={when}
        />
        <RuleBand side="do" word="DO" chrome={doCapChrome} standsEmpty={false} tiles={rule.do} looks={done} />
      </span>
    </span>
  );
}
