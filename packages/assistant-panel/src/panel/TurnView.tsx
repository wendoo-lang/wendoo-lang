import type { ConversationRequest } from "@wendoo/assistant-harness";
import type { ModelProvider } from "@wendoo/assistant-providers";
import { SafeMarkdown } from "@wendoo/ui/markdown/SafeMarkdown";
import { memo, useMemo } from "react";
import type { AssistantTurn } from "../assistant/brain-conversation";
import { useBrainPlaces } from "../conversation/brain-places";
import { askBubbleClasses, assistantBubbleClasses, noteControlClasses } from "../conversation/bubbles";
import { LibraryCard } from "../conversation/LibraryCard";
import { useLibraryOffers } from "../conversation/library-offers";
import type { SeenNames } from "../conversation/references";
import { referenceRenderer } from "../conversation/references";
import { useTileLooks } from "../conversation/tile-visuals";
import { ActivityIndicator } from "./ActivityIndicator";
import { ChangeListView } from "./ChangeListView";
import type { EndingRemedy } from "./ending-words";
import { endingReason } from "./ending-words";

/** What a turn's lines are worded from, and let the person do. Hand every turn the same object. */
export interface TurnActions {
  /** The code of the provider `providerId`; `undefined` while it is not loaded. */
  readonly providerOf: (providerId: string) => ModelProvider | undefined;
  /** Take the person to their access to the provider `providerId`, or to the choice of one where none is named. */
  readonly manage: (providerId?: string) => void;
  /** Begin a new conversation, keeping the request of the turn `turnId` for the box. */
  readonly startOver: (turnId: string) => void;
  /** Ask again for what the turn `turnId` failed at. */
  readonly askAgain: (turnId: string) => void;
  /** Called with a change list the person has just opened. */
  readonly changesOpened: (list: HTMLElement) => void;
}

/** What opened a turn, in the bubble the person speaks from. */
function RequestView({ request }: { request: ConversationRequest }) {
  const offers = useLibraryOffers();
  return (
    <p
      data-assistant-request={request.kind}
      className={`${askBubbleClasses} whitespace-pre-wrap break-words text-foreground text-sm`}
    >
      {request.kind === "text"
        ? request.text
        : `Added ${offers?.entryFor(request.coordinate)?.name ?? request.coordinate}`}
    </p>
  );
}

/** The assistant's final message, with the rules, pages and tiles it names drawn as themselves. */
function MessageView({ message, seen }: { message: string; seen: SeenNames }) {
  const look = useTileLooks();
  const places = useBrainPlaces();
  const renderReference = useMemo(() => referenceRenderer(seen, look, places), [seen, look, places]);
  return (
    <div data-assistant-message className={`${assistantBubbleClasses} text-card-foreground text-sm`}>
      <SafeMarkdown text={message} renderReference={renderReference} />
    </div>
  );
}

/** The control that does what `remedy` offers. A link opens in a tab of its own. */
function RemedyControl({ remedy }: { remedy: EndingRemedy }) {
  if (remedy.kind === "link") {
    return (
      <a
        href={remedy.url}
        target="_blank"
        rel="noopener noreferrer"
        data-assistant-remedy="link"
        className={noteControlClasses}
      >
        {remedy.label}
      </a>
    );
  }
  return (
    <button type="button" data-assistant-remedy="action" onClick={remedy.run} className={noteControlClasses}>
      {remedy.label}
    </button>
  );
}

/** The line of a turn that ended before its final message: why, and what the person can do. */
function EndingView({
  turn: { ending, id, isShared, listed, unmetRequest },
  actions,
}: {
  turn: AssistantTurn;
  actions: TurnActions;
}) {
  if (!ending || ending.kind === "finished") return null;
  const reason = endingReason(ending, listed && { listed, isShared, provider: actions.providerOf(listed.id) }, {
    manage: () => actions.manage(listed?.id),
    chooseProvider: () => actions.manage(),
    startOver: () => actions.startOver(id),
  });
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <p
        data-assistant-ending={reason.code}
        className={`${assistantBubbleClasses} text-muted-foreground text-sm italic`}
      >
        {reason.text}
        {unmetRequest === "in-box" && <span className="sr-only"> Your request is back in the box.</span>}
      </p>
      {reason.remedy && <RemedyControl remedy={reason.remedy} />}
      {unmetRequest === "to-ask-again" && reason.offersAskAgain && (
        <button
          type="button"
          data-assistant-ask-again
          onClick={() => actions.askAgain(id)}
          className={noteControlClasses}
        >
          Try again
        </button>
      )}
    </div>
  );
}

/**
 * One turn: what was asked, then either that the assistant is at work or how it
 * ended, what it changed and the libraries it offered. Nothing of how it got
 * there is drawn. What it ended with is announced as it arrives.
 */
export const TurnView = memo(function TurnView({
  turn,
  seen,
  actions,
}: {
  turn: AssistantTurn;
  seen: SeenNames;
  actions: TurnActions;
}) {
  const { activity, changes, ending, listed, offered, request, tellsOfSpending } = turn;
  return (
    <div data-assistant-turn={ending?.kind ?? "running"} className="flex w-full flex-col items-start gap-2">
      <RequestView request={request} />
      {tellsOfSpending && listed && (
        <p data-assistant-spending className="text-muted-foreground text-xs">
          What I do here is paid for with your {listed.displayName} credit.
        </p>
      )}
      {!ending && <ActivityIndicator activity={activity} />}
      <div aria-live="polite" className="flex w-full flex-col items-start">
        {ending?.kind === "finished" && <MessageView message={ending.message} seen={seen} />}
        <EndingView turn={turn} actions={actions} />
      </div>
      {ending && changes && <ChangeListView changes={changes} onOpened={actions.changesOpened} />}
      {ending && offered.length > 0 && (
        <div data-assistant-offers={offered.length} className="flex w-full flex-col">
          {offered.map((coordinate) => (
            <LibraryCard key={coordinate} coordinate={coordinate} />
          ))}
        </div>
      )}
    </div>
  );
});
