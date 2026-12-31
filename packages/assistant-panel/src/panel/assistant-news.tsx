import { cn } from "@wendoo/ui/lib/utils";
import { useEffect, useSyncExternalStore } from "react";
import type { Assistant } from "../assistant/assistant";

/** What the person has not seen of the assistant: that it is `working`, or has `answered`. */
export type AssistantNews = "working" | "answered";

/** The parts of a turn the news is read from. */
interface Turn {
  readonly id: string;
  /** Absent while the turn runs. */
  readonly ending?: { readonly kind: string };
}

/**
 * The news of a conversation whose newest turn is `newest`, given the ids of the
 * turns whose end the person has `seen`. A turn the person ended, by Stop, by an
 * edit or by leaving the brain, is no answer.
 */
export function assistantNews(newest: Turn | undefined, seen: ReadonlySet<string>): AssistantNews | undefined {
  if (newest === undefined) return undefined;
  if (newest.ending === undefined) return "working";
  if (newest.ending.kind === "stopped" || newest.ending.kind === "person-took-over") return undefined;
  return seen.has(newest.id) ? undefined : "answered";
}

/**
 * The news of the assistant about the brain `brainId` while its panel is not
 * shown, and undefined while it is. The end of a turn is added to `seen` as the
 * panel shows it. Keep `seen` for as long as the assistant.
 */
export function useAssistantNews(
  assistant: Assistant,
  brainId: string | undefined,
  isShown: boolean,
  seen: Set<string>
): AssistantNews | undefined {
  const readNewest = () => {
    if (brainId === undefined) return undefined;
    const { turns } = assistant.conversation(brainId).getState();
    return turns[turns.length - 1];
  };
  const newest = useSyncExternalStore(assistant.subscribe, readNewest, readNewest);
  useEffect(() => {
    if (isShown && newest?.ending) seen.add(newest.id);
  }, [isShown, newest, seen]);
  return isShown ? undefined : assistantNews(newest, seen);
}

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
