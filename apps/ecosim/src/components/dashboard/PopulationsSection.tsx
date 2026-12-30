import type { PointerEvent, RefObject } from "react";
import type { Archetype } from "@/brain/actor";
import { ARCHETYPE_NAMES } from "@/brain/archetypes";
import { ICON_BASE } from "@/brain/icon-base";
import type { ScoreSnapshot } from "@/brain/score";
import { ARCHETYPE_LABELS } from "@/components/archetype-labels";
import { countAfterKey, countAt, MAX_POPULATION, shareOf } from "./population-scale";

/** How each kind's bar is drawn. */
const BARS: Record<Archetype, { fill: string; edge: string }> = {
  carnivore: { fill: "bg-kind-carnivore", edge: "border-kind-carnivore" },
  herbivore: { fill: "bg-kind-herbivore", edge: "border-kind-herbivore" },
  plant: { fill: "bg-kind-plant", edge: "border-kind-plant" },
};

/** How far from the middle of a flag a press still takes hold of it, in CSS pixels. */
const FLAG_REACH = 22;

/** How far a touch goes along the bar before it moves the flag, in CSS pixels. One that scrolls stays under it. */
const TOUCH_SLOP = 8;

/** A press on a bar that has not ended. */
export interface FlagHold {
  /** How far right of the flag it holds it, in CSS pixels. */
  readonly fromFlag: number;
  readonly startX: number;
  /** Whether the flag follows the pointer. A touch starts without. */
  isMoving: boolean;
}

const percent = (count: number) => `${shareOf(count) * 100}%`;

interface PopulationRowProps {
  archetype: Archetype;
  /** How many the person wants. */
  wanted: number;
  alive: number;
  onWantedChange: (wanted: number) => void;
  /** The press that goes on, on any of the bars. Keep it between renders. */
  holdRef: RefObject<FlagHold | undefined>;
}

/**
 * One creature's bar: solid up to how many are alive, outlined on to the flag
 * where more are wanted, and dimmer past the flag where fewer are. The flag is
 * the slider. A press anywhere else on the bar brings it there; one by touch does
 * so only once it is lifted or moves along the bar, so that the panel can be
 * scrolled from it.
 */
function PopulationRow({ archetype, wanted, alive, onWantedChange, holdRef }: PopulationRowProps) {
  const name = ARCHETYPE_LABELS[archetype];
  const { fill, edge } = BARS[archetype];
  const aliveId = `${archetype}-alive`;

  const want = (count: number | undefined) => {
    if (count !== undefined && count !== wanted) onWantedChange(count);
  };
  const bringFlagTo = (event: PointerEvent<HTMLElement>) => {
    if (holdRef.current === undefined) return;
    const { left, width } = event.currentTarget.getBoundingClientRect();
    want(countAt((event.clientX - holdRef.current.fromFlag - left) / width));
  };
  const drag = (event: PointerEvent<HTMLElement>) => {
    const hold = holdRef.current;
    if (hold === undefined) return;
    hold.isMoving ||= Math.abs(event.clientX - hold.startX) > TOUCH_SLOP;
    if (hold.isMoving) bringFlagTo(event);
  };
  const letGo = () => {
    holdRef.current = undefined;
  };
  const takeHold = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    // The flag takes the keyboard, which the press would take from it.
    event.preventDefault();
    const bar = event.currentTarget;
    bar.querySelector<HTMLElement>("[role=slider]")?.focus({ preventScroll: true });
    bar.setPointerCapture(event.pointerId);
    const { left, width } = bar.getBoundingClientRect();
    const fromFlag = event.clientX - (left + shareOf(wanted) * width);
    const isOnFlag = Math.abs(fromFlag) <= FLAG_REACH;
    const isMoving = event.pointerType === "mouse";
    holdRef.current = { fromFlag: isOnFlag ? fromFlag : 0, startX: event.clientX, isMoving };
    if (!isOnFlag && isMoving) bringFlagTo(event);
  };

  return (
    <div className="flex items-start gap-2">
      <img src={`${ICON_BASE}/${archetype}.svg`} alt="" className="mt-0.5 size-6 shrink-0" />
      <div
        data-testid={`${archetype}-population`}
        onPointerDown={takeHold}
        onPointerMove={drag}
        onPointerUp={(event) => {
          bringFlagTo(event);
          letGo();
        }}
        onPointerCancel={letGo}
        className="relative mr-3 ml-3 h-11 min-w-0 flex-1 cursor-pointer touch-pan-y select-none before:absolute before:-inset-x-5 before:inset-y-0"
      >
        <div className="absolute inset-x-0 top-3.5 h-0.5 rounded-full bg-foreground/25" />
        {alive < wanted && (
          <div
            data-testid="missing"
            className={`absolute top-2 left-0 h-3.5 rounded-sm border-[1.5px] bg-panel ${edge}`}
            style={{ width: percent(wanted) }}
          />
        )}
        {alive > wanted && (
          <div
            data-testid="surplus"
            className="absolute top-2 left-0 h-3.5 overflow-hidden rounded-sm bg-panel"
            style={{ width: percent(alive) }}
          >
            <div className={`h-full opacity-45 ${fill}`} />
          </div>
        )}
        <div
          data-testid="alive"
          className={`absolute top-2 left-0 h-3.5 rounded-sm ${fill}`}
          style={{ width: percent(Math.min(alive, wanted)) }}
        />
        <div
          role="slider"
          tabIndex={0}
          aria-label={`${name} population`}
          aria-valuemin={0}
          aria-valuemax={MAX_POPULATION}
          aria-valuenow={wanted}
          aria-valuetext={`${wanted} wanted`}
          aria-describedby={aliveId}
          onKeyDown={(event) => {
            const count = countAfterKey(event.key, wanted);
            if (count === undefined) return;
            event.preventDefault();
            want(count);
          }}
          className="group absolute top-0.5 flex -translate-x-1/2 cursor-grab flex-col items-center outline-none active:cursor-grabbing"
          style={{ left: percent(wanted) }}
        >
          <span className="h-5 w-0.5 bg-foreground" />
          <span className="min-w-8 rounded-full bg-foreground px-1.5 text-center text-sm leading-5 font-semibold text-background tabular-nums group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-ring">
            {wanted}
          </span>
        </div>
        <span id={aliveId} className="sr-only">
          {alive} alive
        </span>
      </div>
    </div>
  );
}

interface PopulationsSectionProps {
  /** The latest scores, or null before the world has given any. */
  snapshot: ScoreSnapshot | null;
  /** How many of each creature the person wants. */
  wanted: Readonly<Record<Archetype, number>>;
  onWantedChange: (archetype: Archetype, wanted: number) => void;
  /** As in {@link PopulationRowProps}. */
  holdRef: RefObject<FlagHold | undefined>;
}

/** The populations: for each creature, how many are alive and how many the person wants, which can be changed there. */
export function PopulationsSection({ snapshot, wanted, onWantedChange, holdRef }: PopulationsSectionProps) {
  return (
    <section aria-labelledby="populations-heading" className="rounded-2xl bg-panel px-3.5 pt-2.5 pb-2">
      <h2 id="populations-heading" className="mb-2 text-base font-semibold">
        Populations
      </h2>
      <div className="space-y-1">
        {ARCHETYPE_NAMES.map((archetype) => (
          <PopulationRow
            key={archetype}
            archetype={archetype}
            wanted={wanted[archetype]}
            alive={snapshot?.[archetype].aliveCount ?? 0}
            onWantedChange={(count) => onWantedChange(archetype, count)}
            holdRef={holdRef}
          />
        ))}
      </div>
    </section>
  );
}
