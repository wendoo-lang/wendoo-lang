import type { BrainDiagnosticEntry } from "@wendoo/bridge-app";
import { Button } from "@wendoo/ui";
import type { Archetype } from "@/brain/actor";
import { ICON_BASE } from "@/brain/icon-base";
import type { ArchetypeScore } from "@/brain/score";
import { ARCHETYPE_LABELS } from "@/components/archetype-labels";
import { BrainDiagnosticsList, BrainErrorBadge } from "@/components/BrainDiagnostics";
import { FoldArrow, FoldButton } from "./FoldButton";
import { formatTime } from "./format-time";
import { PanelSlider } from "./PanelSlider";

/** One figure of a card under its label. */
function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.8125rem] leading-tight text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-base leading-tight font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

export interface ArchetypeCardProps {
  archetype: Archetype;
  /** The archetype's latest statistics, or undefined before the world has given any. */
  score: ArchetypeScore | undefined;
  /** How many of the archetype the world keeps. */
  population: number;
  onPopulationChange: (population: number) => void;
  /** Whether the card shows only its face, name, count, problems and Edit Brain. */
  isFolded: boolean;
  onToggleFolded: () => void;
  /** What is wrong with the archetype's brain. */
  diagnostics: readonly BrainDiagnosticEntry[];
  isDiagnosticsExpanded: boolean;
  onToggleDiagnostics: () => void;
  /** Whether the brain can be opened now. */
  canEditBrain: boolean;
  onEditBrain: () => void;
}

/** The dashboard's card for one archetype. Its face, name and count together are the control that folds it. */
export function ArchetypeCard({
  archetype,
  score,
  population,
  onPopulationChange,
  isFolded,
  onToggleFolded,
  diagnostics,
  isDiagnosticsExpanded,
  onToggleDiagnostics,
  canEditBrain,
  onEditBrain,
}: ArchetypeCardProps) {
  const name = ARCHETYPE_LABELS[archetype];
  const headingId = `${archetype}-heading`;
  const averageEnergy = score && score.aliveCount > 0 ? score.totalEnergy / score.aliveCount : 0;
  return (
    <section aria-labelledby={headingId} className="@container rounded-2xl bg-card px-3.5 py-3 text-card-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <div className="group relative flex min-h-11 flex-1 items-center gap-2.5 @max-[16rem]:gap-2">
          <img src={`${ICON_BASE}/${archetype}.svg`} alt="" className="size-11 shrink-0 @max-[16rem]:size-9" />
          <div>
            <h2 id={headingId} className="text-lg leading-tight font-semibold @max-[16rem]:text-[1.0625rem]">
              <FoldButton label={name} isFolded={isFolded} onToggleFolded={onToggleFolded} />
            </h2>
            <div className="mt-0.5 flex items-center gap-1 text-[0.9375rem] leading-tight tabular-nums">
              <span data-testid="alive-count" className="whitespace-nowrap">
                {score?.aliveCount ?? "--"} alive
              </span>
              <FoldArrow isFolded={isFolded} />
            </div>
          </div>
        </div>
        <Button
          onClick={onEditBrain}
          disabled={!canEditBrain}
          aria-label={`Edit Brain of ${name}`}
          className="h-10 rounded-xl bg-panel-action px-3 @max-[16rem]:px-2.5 text-[0.9375rem] font-semibold text-foreground hover:bg-panel-action-hover disabled:bg-secondary disabled:text-muted-foreground disabled:opacity-100"
        >
          Edit Brain
        </Button>
      </div>

      {diagnostics.length > 0 && (
        <div className="mt-1.5">
          <BrainErrorBadge
            count={diagnostics.length}
            expanded={isDiagnosticsExpanded}
            onToggle={onToggleDiagnostics}
            brainName={name}
          />
          {isDiagnosticsExpanded && <BrainDiagnosticsList diagnostics={diagnostics} />}
        </div>
      )}

      {!isFolded && (
        <>
          <dl className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(5.6em,1fr))] gap-x-2 gap-y-1 text-[0.8125rem] @max-[16rem]:gap-x-1">
            <Figure label="Average life" value={score ? formatTime(score.avgLifespan) : "--"} />
            <Figure label="Longest" value={score && score.deaths > 0 ? formatTime(score.longestLife) : "--"} />
            <Figure label="Energy" value={score ? `${Math.round(averageEnergy)}%` : "--"} />
          </dl>
          <div className="mt-1 -mb-1 flex flex-wrap items-center gap-x-3">
            <span className="text-sm font-medium">Population</span>
            <PanelSlider
              value={[population]}
              onValueChange={([value]) => onPopulationChange(value)}
              min={0}
              max={100}
              step={1}
              aria-label={`${name} population`}
            />
            <span className="min-w-[3ch] text-right text-base font-semibold tabular-nums">{population}</span>
          </div>
        </>
      )}
    </section>
  );
}
