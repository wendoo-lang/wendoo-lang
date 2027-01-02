import { type Assistant, AssistantProvidersButton } from "@wendoo/assistant-panel";
import { BrainCodeBlock, DocMarkdown, useDocsSidebar } from "@wendoo/docs";
import { cn } from "@wendoo/ui";
import { Plus } from "lucide-react";
import { useId, useRef } from "react";
import { introductionRule } from "@/docs/introduction-rule";
import { LiveWorld } from "./LiveWorld";

const RULE_FENCE = JSON.stringify([introductionRule]);

/**
 * {@link introductionRule} as a picture, which takes neither the pointer nor the
 * keyboard. Its DO side goes under its WHEN side on a narrow screen.
 */
function RulePicture() {
  return (
    <div
      role="img"
      aria-label="A rule: when it sees a carnivore, it moves away from it."
      className="flow-root [zoom:1.0667] min-[22.5rem]:[zoom:1.1667]"
    >
      <div inert className="-my-3 w-fit">
        <BrainCodeBlock content={RULE_FENCE} meta="noframe" standalone />
      </div>
    </div>
  );
}

const LINK_LOOK =
  "cursor-pointer rounded-sm font-medium text-foreground/85 underline decoration-foreground/40 underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground";
const LINK_CLASSES = `inline-flex items-center py-2 text-base ${LINK_LOOK}`;
/** A link in a line of text. Under a finger the area to tap grows around it, so that the line keeps its height. */
const TEXT_LINK_CLASSES = `relative whitespace-nowrap pointer-coarse:min-h-0 pointer-coarse:min-w-0 pointer-coarse:before:absolute pointer-coarse:before:-inset-x-1 pointer-coarse:before:-inset-y-2 ${LINK_LOOK}`;

interface HomeBandProps {
  assistant: Assistant;
  onCreate: () => void;
  /** Whether a project is being opened. The actions then take no pointer and no keyboard. */
  isBusy: boolean;
  /** Whether the projects under the band have loaded, which its world waits for. */
  isPageReady: boolean;
}

/**
 * The band at the top of the home screen: what the app is, with the way to the
 * assistant's providers, a rule, and the ways on, over the live world on a wide screen and under it on a narrow one.
 * In a low window it is over the world too, in a narrower column and without the rule.
 */
export function HomeBand({ assistant, onCreate, isBusy, isPageReady }: HomeBandProps) {
  const { open: openDocs, navigateToEntry } = useDocsSidebar();
  const textRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="relative isolate overflow-hidden bg-canvas">
      <div className="relative h-64 sm:h-72 lg:absolute lg:inset-0 lg:h-auto low:absolute low:inset-0 low:h-auto">
        <LiveWorld isPageReady={isPageReady} clearOfRef={textRef} />
        {/* Softens the edge between the world and the text under it. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-b from-transparent to-canvas lg:hidden low:hidden"
        />
      </div>
      <div className="mx-auto w-full max-w-[77.5rem] px-4 pt-7 pb-8 sm:px-6 lg:pointer-events-none lg:py-11 low:pointer-events-none low:pt-3 low:pb-4">
        <div
          ref={textRef}
          inert={isBusy}
          className={cn(
            "relative isolate max-w-[37rem] lg:pointer-events-auto low:pointer-events-auto low:max-w-96",
            isBusy && "opacity-60"
          )}
        >
          {/* Shades the world from the left edge of the screen to past the text. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-y-11 -right-44 -z-10 hidden w-screen bg-linear-to-l from-transparent via-canvas-shade/40 via-[4.5rem] to-canvas-shade to-[11rem] lg:block low:-right-24 low:block low:via-[2.5rem] low:to-[6rem]"
          />
          <h2
            id={titleId}
            className="text-[clamp(1.625rem,8.1vw,2.0625rem)] leading-[1.08] font-bold tracking-tight text-balance lg:text-[2.75rem] low:text-[1.75rem]"
          >
            Program the creatures of a small world
          </h2>
          <p className="mt-4 text-[1.0625rem] leading-relaxed text-pretty text-foreground/90 low:mt-2.5 low:text-base low:leading-normal">
            Carnivores, herbivores and plants each follow a brain you can change. Build it from tiles instead of typing,
            or ask the{" "}
            <AssistantProvidersButton
              assistant={assistant}
              renderGuide={(markdown) => <DocMarkdown>{markdown}</DocMarkdown>}
              aria-label="AI assistant: set up or change its provider"
              className={TEXT_LINK_CLASSES}
            >
              AI assistant
            </AssistantProvidersButton>{" "}
            to write the rules.
            <span className="low:hidden"> With a rule like this one, a herbivore runs from carnivores:</span>
          </p>
          <div className="mt-5 low:hidden">
            <RulePicture />
          </div>
          {/* In a low window the row is as wide as its content, past the column, and has a soft shade of its own. */}
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 low:relative low:mt-3.5 low:w-max low:max-w-[calc(100vw-2rem)] low:gap-x-5 low:before:absolute low:before:-inset-x-2 low:before:inset-y-0 low:before:-z-10 low:before:bg-canvas-shade low:before:blur-sm">
            <button
              type="button"
              onClick={onCreate}
              className="flex h-12 cursor-pointer items-center gap-2 rounded-xl bg-foreground pr-5 pl-4 text-[1.0625rem] font-semibold text-background transition-colors hover:bg-foreground/85"
            >
              <Plus className="size-5" aria-hidden="true" />
              New Project
            </button>
            <button
              type="button"
              onClick={() => {
                openDocs();
                navigateToEntry("concepts", "about");
              }}
              className={LINK_CLASSES}
            >
              About this app
            </button>
            <a
              href="https://microbit.playwendoo.com"
              target="_blank"
              rel="noopener noreferrer"
              className={LINK_CLASSES}
            >
              Wendoo on a micro:bit
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
