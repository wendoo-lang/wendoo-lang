import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { LoadingIndicator } from "../ui/loading-indicator";
import { kBrainDeskFill } from "./brain-desk";
import { type RulesAreaStand, rulesAreaStand, useLatchedPage } from "./rules-latch";
import { kBrainRulesAttribute, kBrainRulesRegionId, kRulesAwayAttribute, kSeeThroughAttribute } from "./rules-region";

/** Props for {@link BrainRulesRegion}. */
export interface BrainRulesRegionProps {
  /** What the region stands, from {@link rulesAreaStand}. */
  stand: RulesAreaStand;
  /** Whether the side panel stands in the region's place, which leaves it laid out but out of sight and reach. */
  isAway?: boolean;
  /** Whether the region reaches the edges of what it stands in, without rounded corners. */
  isFlush?: boolean;
  /** Whether the page behind the editor shows through the region. */
  isSeeThrough?: boolean;
  /** What stands at the bottom of the region, under the rules, whatever `stand` is. The rules have the rest of its height. */
  underRules?: ReactNode;
  /** The rules, rendered only while `stand` is `"rules"`. */
  children: ReactNode;
}

/**
 * The recessed desk the editor's rules lay out on. Renders `children` only in
 * the `"rules"` stand; until then it marks itself busy and stands a loading
 * indicator in their place.
 */
export function BrainRulesRegion({
  stand,
  isAway = false,
  isFlush = false,
  isSeeThrough = false,
  underRules,
  children,
}: BrainRulesRegionProps) {
  return (
    <section
      id={kBrainRulesRegionId}
      {...{
        [kBrainRulesAttribute]: "",
        ...(isAway && { [kRulesAwayAttribute]: "" }),
        ...(isSeeThrough && { [kSeeThroughAttribute]: "" }),
      }}
      className={cn(
        "overflow-hidden grow data-rules-away:invisible",
        !isFlush && "rounded-lg",
        underRules !== undefined && "flex flex-col"
      )}
      // Only the flat ground lies over what shows through.
      style={
        isSeeThrough
          ? { background: kBrainDeskFill }
          : {
              background: `radial-gradient(130% 90% at 50% -10%, var(--color-brain-desk-glow) 0%, transparent 55%), radial-gradient(circle at center, rgba(255, 255, 255, 0.035) 1px, transparent 1.3px), ${kBrainDeskFill}`,
              backgroundSize: "100% 100%, 22px 22px, 100% 100%",
              boxShadow: "inset 0 0 0 1px rgba(255, 255, 255, 0.06), inset 0 4px 20px var(--color-brain-desk-shade)",
            }
      }
      aria-label="Brain page editor content"
      aria-busy={stand === "loading"}
    >
      {stand === "rules" && children}
      {stand === "loading" && <LoadingIndicator label="Loading..." className="text-brain-ink/80" />}
      {stand === "no-page" && <p className="text-brain-ink/80 p-6">No BrainDef attached to this object.</p>}
      {underRules}
    </section>
  );
}

/** Props for {@link LatchedBrainRulesRegion}. */
export interface LatchedBrainRulesRegionProps<T> {
  /** Identity of the page being shown, or undefined while there is no page. */
  shownPage: T | undefined;
  /** As in {@link BrainRulesRegionProps}. */
  isAway?: boolean;
  /** As in {@link BrainRulesRegionProps}. */
  isFlush?: boolean;
  /** As in {@link BrainRulesRegionProps}. */
  isSeeThrough?: boolean;
  /** As in {@link BrainRulesRegionProps}. */
  underRules?: ReactNode;
  /** The rules of `shownPage`, rendered once they are latched on. */
  children: ReactNode;
}

/**
 * The rules region for `shownPage`, latching its rules on in an effect. Mount
 * it where the rules themselves are mounted: the commit that mounts it carries
 * the editor's chrome and the loading indicator, and the rules follow on the
 * next commit.
 */
export function LatchedBrainRulesRegion<T>({ shownPage, children, ...region }: LatchedBrainRulesRegionProps<T>) {
  const stand = rulesAreaStand(shownPage, useLatchedPage(shownPage));
  return (
    <BrainRulesRegion stand={stand} {...region}>
      {children}
    </BrainRulesRegion>
  );
}
