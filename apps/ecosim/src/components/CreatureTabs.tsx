import type { BrainDiagnosticEntry } from "@wendoo/bridge-app";
import { cn, kBrainRulesRegionId, Popover, PopoverContent, PopoverTrigger } from "@wendoo/ui";
import type { KeyboardEvent } from "react";
import type { Archetype } from "@/brain/actor";
import { ARCHETYPE_NAMES } from "@/brain/archetypes";
import { ICON_BASE } from "@/brain/icon-base";
import { ARCHETYPE_LABELS } from "./archetype-labels";
import { BrainDiagnosticsList, ProblemMark, problemsInWords } from "./BrainDiagnostics";

/** The tab a press of `key` on the tab of `from` moves to, or undefined for a key that moves to none. */
export function tabAfterKey(key: string, from: Archetype): Archetype | undefined {
  const last = ARCHETYPE_NAMES.length - 1;
  const at = ARCHETYPE_NAMES.indexOf(from);
  switch (key) {
    case "ArrowLeft":
      return ARCHETYPE_NAMES[at === 0 ? last : at - 1];
    case "ArrowRight":
      return ARCHETYPE_NAMES[at === last ? 0 : at + 1];
    case "Home":
      return ARCHETYPE_NAMES[0];
    case "End":
      return ARCHETYPE_NAMES[last];
    default:
      return undefined;
  }
}

const tabId = (archetype: Archetype) => `creature-tab-${archetype}`;

export interface CreatureTabsProps {
  /** The creature whose brain the editor shows. */
  shown: Archetype;
  /** Asked for another creature than {@link shown}. */
  onShow: (archetype: Archetype) => void;
  /** What is wrong with each brain. */
  problems: Readonly<Record<Archetype, readonly BrainDiagnosticEntry[]>>;
}

/**
 * The brain editor's tabs, one for each creature, for its `topRow`. Beside the
 * tab of a brain with problems stands a button that opens their list. The buttons
 * follow the tab list in the document, since such a list holds tabs alone; `order`
 * puts each at the end of its tab. A row with too little width for the names shows
 * the faces alone.
 */
export function CreatureTabs({ shown, onShow, problems }: CreatureTabsProps) {
  const show = (archetype: Archetype) => {
    if (archetype !== shown) onShow(archetype);
  };
  const moveByKey = (event: KeyboardEvent, from: Archetype) => {
    const next = tabAfterKey(event.key, from);
    if (next === undefined) return;
    event.preventDefault();
    // The editor leaves the keyboard on a tab it finds it on.
    event.currentTarget.ownerDocument.getElementById(tabId(next))?.focus();
    show(next);
  };
  const ground = (archetype: Archetype) =>
    archetype === shown
      ? "bg-card text-card-foreground"
      : "text-muted-foreground group-hover:text-foreground hover:text-foreground";
  return (
    <div className="@container h-full">
      <div className="flex h-full items-end pl-4 @max-[34rem]:pl-0.5">
        <div role="tablist" aria-label="Creatures" className="contents">
          {ARCHETYPE_NAMES.map((archetype, index) => (
            <button
              key={archetype}
              id={tabId(archetype)}
              type="button"
              role="tab"
              aria-selected={archetype === shown}
              aria-controls={kBrainRulesRegionId}
              tabIndex={archetype === shown ? 0 : -1}
              onClick={() => show(archetype)}
              onKeyDown={(event) => moveByKey(event, archetype)}
              style={{ order: 2 * index }}
              className="group flex h-full min-w-0 cursor-pointer items-end outline-none"
            >
              <span
                className={cn(
                  "flex h-[calc(100%-0.375rem)] min-w-0 items-center gap-2.5 rounded-t-xl px-5 text-base font-semibold transition-colors group-focus-visible:outline-2 group-focus-visible:-outline-offset-2 group-focus-visible:outline-ring @max-[34rem]:gap-1 @max-[34rem]:px-2 @max-[34rem]:text-sm @max-[24rem]:px-1.5 @max-[24rem]:text-[0.8125rem] @max-[13rem]:px-2",
                  ground(archetype),
                  problems[archetype].length > 0 && "rounded-tr-none pr-1 @max-[34rem]:pr-0.5 @max-[24rem]:pr-0.5"
                )}
              >
                <img
                  src={`${ICON_BASE}/${archetype}.svg`}
                  alt=""
                  className="size-6 shrink-0 @max-[34rem]:size-5 @max-[24rem]:size-4.5 @min-[13rem]:@max-[20rem]:hidden"
                />
                <span className="truncate @max-[13rem]:sr-only">{ARCHETYPE_LABELS[archetype]}</span>
              </span>
            </button>
          ))}
        </div>
        {ARCHETYPE_NAMES.map((archetype, index) => {
          const diagnostics = problems[archetype];
          if (diagnostics.length === 0) return null;
          const name = ARCHETYPE_LABELS[archetype];
          return (
            // Modal, since the dialog lets nothing outside itself scroll.
            <Popover key={archetype} modal>
              <PopoverTrigger
                data-testid={`${archetype}-problems`}
                aria-label={`${problemsInWords(diagnostics.length)} in ${name}`}
                style={{ order: 2 * index + 1 }}
                className="group flex h-full shrink-0 cursor-pointer items-end outline-none"
              >
                <span
                  className={cn(
                    "flex h-[calc(100%-0.375rem)] items-center rounded-tr-xl pr-3 pl-1.5 group-focus-visible:outline-2 group-focus-visible:-outline-offset-2 group-focus-visible:outline-ring @max-[34rem]:px-1.5 @max-[24rem]:px-1",
                    ground(archetype)
                  )}
                >
                  <ProblemMark
                    count={diagnostics.length}
                    className="transition-[filter] group-hover:brightness-125 @max-[24rem]:h-4.5 @max-[24rem]:min-w-4.5 @max-[24rem]:px-1 @max-[24rem]:text-xs"
                  />
                </span>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                collisionPadding={8}
                aria-label={`Problems in ${name}`}
                className="w-96 max-w-[calc(100vw-1rem)] rounded-xl border-border p-3"
              >
                <h2 className="mb-2 text-sm font-semibold">Problems in {name}</h2>
                <BrainDiagnosticsList diagnostics={diagnostics} />
              </PopoverContent>
            </Popover>
          );
        })}
      </div>
    </div>
  );
}
