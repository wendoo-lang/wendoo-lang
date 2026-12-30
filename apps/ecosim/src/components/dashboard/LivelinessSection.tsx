import type { Archetype } from "@/brain/actor";
import type { ScoreSnapshot } from "@/brain/score";
import { ARCHETYPE_LABELS } from "@/components/archetype-labels";
import { FoldArrow, FoldButton } from "./FoldButton";
import { formatTime } from "./format-time";
import { chartLine, type PopulationHistory, spreadApart } from "./population-chart";

/**
 * How each archetype's line is drawn. `shift` moves the whole line down, in
 * percent of the chart's height, so that lines of equal counts lie side by side
 * and none hides another.
 */
const LINES: readonly { archetype: Archetype; stroke: string; ink: string; shift: number }[] = [
  { archetype: "carnivore", stroke: "stroke-kind-carnivore", ink: "text-kind-carnivore", shift: -4.5 },
  { archetype: "herbivore", stroke: "stroke-kind-herbivore", ink: "text-kind-herbivore", shift: 0 },
  { archetype: "plant", stroke: "stroke-kind-plant", ink: "text-kind-plant", shift: 4.5 },
];

/** Where a line of `y`, a share from 0 to 1, stands from the top, in percent of the chart's height. */
function fromTop(y: number, shift: number): number {
  return 6 + (1 - y) * 88 + shift;
}

/** The lines of the populations, each named at its end by the first letter of its archetype. */
function PopulationLines({ history }: { history: PopulationHistory }) {
  const lines = LINES.map((line) => ({ ...line, points: chartLine(history, line.archetype) }));
  const newest = history[history.length - 1];
  const letterPlaces = spreadApart(
    lines.map(({ points, shift }) => fromTop(points[points.length - 1]?.y ?? 0, shift)),
    22,
    10,
    90
  );
  const current = LINES.map(({ archetype }) => `${ARCHETYPE_LABELS[archetype]} ${newest?.alive[archetype] ?? 0}`);
  return (
    <div
      role="img"
      aria-label={`Lines of how many were alive over the last minute. Now: ${current.join(", ")}.`}
      className="relative mt-1.5 mr-4 h-[4.9em] text-[0.8125rem]"
    >
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="size-full overflow-visible fill-none"
      >
        <path d="M0 100H100M0 50H100" className="stroke-border" vectorEffect="non-scaling-stroke" />
        {lines.map(({ archetype, points, stroke, shift }) => (
          <polyline
            key={archetype}
            points={points.map(({ x, y }) => `${(x * 100).toFixed(2)},${fromTop(y, shift).toFixed(2)}`).join(" ")}
            className={stroke}
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {lines.map(({ archetype, points, ink }, index) => {
        const end = points[points.length - 1];
        return (
          end && (
            <span
              key={archetype}
              aria-hidden="true"
              className={`absolute ml-1.5 -translate-y-1/2 leading-none font-semibold ${ink}`}
              style={{ left: `${end.x * 100}%`, top: `${letterPlaces[index]}%` }}
            >
              {ARCHETYPE_LABELS[archetype][0]}
            </span>
          )
        );
      })}
    </div>
  );
}

interface LivelinessSectionProps {
  /** The latest scores, or null before the world has given any. */
  snapshot: ScoreSnapshot | null;
  history: PopulationHistory;
  /** Whether the section shows only its name and the score. */
  isFolded: boolean;
  onToggleFolded: () => void;
}

/** The Liveliness score, the populations of the last minute, the running time and the deaths. */
export function LivelinessSection({ snapshot, history, isFolded, onToggleFolded }: LivelinessSectionProps) {
  const deaths = snapshot ? snapshot.carnivore.deaths + snapshot.herbivore.deaths + snapshot.plant.deaths : 0;
  return (
    <section aria-labelledby="liveliness-heading" className="@container rounded-2xl bg-panel px-3.5 py-1.5">
      <div className="flex items-center gap-x-2">
        <div className="group relative flex min-h-9 items-center gap-1 pointer-coarse:min-h-11">
          <h2 id="liveliness-heading" className="text-base font-semibold">
            <FoldButton label="Liveliness" isFolded={isFolded} onToggleFolded={onToggleFolded} />
          </h2>
          <FoldArrow isFolded={isFolded} />
        </div>
        {!isFolded && (
          <p className="min-w-0 truncate text-[0.8125rem] leading-tight text-muted-foreground">
            <span className="@max-[16.5rem]:hidden">Alive, last minute</span>
            <span className="@min-[16.5rem]:hidden">Last minute</span>
          </p>
        )}
        <span data-testid="liveliness-score" className="ml-auto text-[1.625rem] leading-none font-bold tabular-nums">
          {snapshot?.ecosystemScore ?? "--"}
        </span>
      </div>
      {!isFolded && (
        <div data-testid="liveliness-details" className="pb-1">
          <PopulationLines history={history} />
          <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-[0.8125rem] leading-tight text-muted-foreground tabular-nums">
            <span>Running {formatTime(snapshot?.elapsed ?? 0)}</span>
            <span>
              {deaths} {deaths === 1 ? "death" : "deaths"}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
