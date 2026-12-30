import { AssistantGlyph, type AssistantPanelStanding, isPanelOpen } from "@wendoo/assistant-panel";
import { cn, kOutsidePanelAttribute } from "@wendoo/ui";
import { Globe } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import type { AssistantNews } from "@/hooks/use-assistant-news";

/** The two tabs of the side panel while the brain editor stands over the world. */
export type PanelTab = "world" | "assistant";

/** The id of the side panel, for the buttons that open it. */
export const SIDE_PANEL_ID = "side-panel";

/** The tab shown for the brain `brainKey` names: Assistant where the assistant's panel stands open for it. */
export function panelTabFor(standing: AssistantPanelStanding, brainKey: string | undefined): PanelTab {
  return isPanelOpen(standing, brainKey) ? "assistant" : "world";
}

/** What each tab is called. */
export const PANEL_TAB_LABELS: Readonly<Record<PanelTab, string>> = { world: "World", assistant: "Assistant" };

const TABS = [
  { tab: "world", label: PANEL_TAB_LABELS.world, icon: <Globe className="size-4.5" aria-hidden="true" /> },
  { tab: "assistant", label: PANEL_TAB_LABELS.assistant, icon: <AssistantGlyph /> },
] as const;

const NEWS_IN_WORDS: Readonly<Record<AssistantNews, string>> = { working: "working", answered: "has answered" };

/** The dot that tells of `news`. Say {@link newsInWords} beside it. */
export const newsDot = (news: AssistantNews) => (
  <span
    data-testid="assistant-news"
    data-news={news}
    className={cn("block size-2 rounded-full bg-brain-accent", news === "working" && "animate-pulse")}
  />
);

/** `news` in words that go on from the name of the assistant. */
export const newsInWords = (news: AssistantNews): string => NEWS_IN_WORDS[news];

/** Announces an answer to a screen reader, while it stands. */
export const answerAnnouncement = (news: AssistantNews | undefined) => (
  <output className="sr-only">{news === "answered" && "The assistant has answered."}</output>
);

const tabId = (tab: PanelTab) => `panel-tab-${tab}`;
const cardsId = (tab: PanelTab) => `panel-${tab}`;

interface PanelTabsProps {
  shown: PanelTab;
  /** Asked for the other tab than {@link shown}. `isByTouch` is true for a press made with a finger or a pen. */
  onChoose: (tab: PanelTab, isByTouch: boolean) => void;
  /** What a dot on the Assistant tab tells of. */
  news: AssistantNews | undefined;
  /** Remembers what a press is made with, from its start to its click. */
  pressedWithRef: { current: string | undefined };
}

/**
 * The tabs that stand in the place of Edit Brains. The arrow keys, Home and End
 * move the keyboard between them, and Enter, Space or a press shows one: showing
 * the assistant hands the keyboard to it.
 */
export function PanelTabs({ shown, onChoose, news, pressedWithRef }: PanelTabsProps) {
  const moveByKey = (event: KeyboardEvent, from: PanelTab) => {
    const other = from === "world" ? "assistant" : "world";
    const next = { ArrowLeft: other, ArrowRight: other, Home: "world", End: "assistant" }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.currentTarget.ownerDocument.getElementById(tabId(next as PanelTab))?.focus();
  };
  return (
    <>
      <div role="tablist" aria-label="Side panel" className="flex h-full rounded-xl bg-panel px-0.5">
        {TABS.map(({ tab, label, icon }) => (
          <button
            key={tab}
            id={tabId(tab)}
            type="button"
            role="tab"
            aria-selected={tab === shown}
            aria-controls={cardsId(tab)}
            tabIndex={tab === shown ? 0 : -1}
            onPointerDown={(event) => {
              pressedWithRef.current = event.pointerType;
            }}
            onClick={(event) => {
              // A tab pressed from the keyboard reports a click of no presses.
              if (tab !== shown) onChoose(tab, event.detail > 0 && pressedWithRef.current !== "mouse");
            }}
            onKeyDown={(event) => moveByKey(event, tab)}
            className="group h-full min-w-0 flex-1 cursor-pointer px-0.5 py-1 outline-none"
          >
            <span
              className={cn(
                "flex h-full items-center justify-center gap-2 rounded-lg text-[0.9375rem] font-semibold transition-colors group-focus-visible:outline-2 group-focus-visible:outline-ring",
                tab === shown
                  ? "bg-panel-tab text-primary-foreground"
                  : "text-muted-foreground group-hover:text-foreground"
              )}
            >
              {icon}
              {label}
              {tab === "assistant" && news && (
                <>
                  {newsDot(news)}
                  <span className="sr-only">, {newsInWords(news)}</span>
                </>
              )}
            </span>
          </button>
        ))}
      </div>
      {answerAnnouncement(news)}
    </>
  );
}

interface WorldButtonProps {
  /** Whether the panel is in sight, on World. */
  isInSight: boolean;
  onPress: () => void;
  /** Called with the button as it comes, and with null as it goes. */
  buttonRef: (button: HTMLButtonElement | null) => void;
}

/** The button in the brain editor's top row that opens the folded side panel on World. */
export function WorldButton({ isInSight, onPress, buttonRef }: WorldButtonProps) {
  const { label, icon } = TABS[0];
  return (
    <button
      ref={buttonRef}
      type="button"
      title={label}
      aria-label={label}
      aria-expanded={isInSight}
      aria-controls={SIDE_PANEL_ID}
      onClick={onPress}
      className="flex size-10 shrink-0 cursor-pointer items-center justify-center self-center rounded-lg text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-10 pointer-coarse:w-12"
    >
      {icon}
    </button>
  );
}

interface PanelCardsProps {
  /** The tab shown. Absent while there are no tabs, where the world's cards stand alone. */
  shown: PanelTab | undefined;
  world: ReactNode;
  /** The assistant's panel. It stays mounted out of sight and reach while World is shown. */
  assistant: ReactNode;
}

/** What the tabs show, one of the two at a time. The world's cards scroll where they do not fit. */
export function PanelCards({ shown, world, assistant }: PanelCardsProps) {
  const asTabPanel = (tab: PanelTab) =>
    shown && ({ id: cardsId(tab), role: "tabpanel", "aria-labelledby": tabId(tab) } as const);
  return (
    <>
      <div
        {...asTabPanel("world")}
        data-testid="world-cards"
        className={cn(
          "flex min-h-0 flex-col gap-2 overflow-y-auto low:shrink-0 low:overflow-visible [&>*]:shrink-0",
          shown === "assistant" && "hidden"
        )}
      >
        {world}
      </div>
      {shown && (
        <div
          {...asTabPanel("assistant")}
          {...{ [kOutsidePanelAttribute]: "" }}
          data-testid="assistant-cards"
          className={shown === "assistant" ? "min-h-0 flex-1" : "hidden"}
        >
          {assistant}
        </div>
      )}
    </>
  );
}
