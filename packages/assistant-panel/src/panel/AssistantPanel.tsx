import { type ReactNode, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Assistant } from "../assistant/assistant";
import type { BrainConversationState } from "../assistant/brain-conversation";
import { diagnosticTranscript } from "../assistant/diagnostic-transcript";
import type { BrainPlaces } from "../conversation/brain-places";
import { BrainPlacesProvider, useCurrentPlaces } from "../conversation/brain-places";
import type { LibraryOffers } from "../conversation/library-offers";
import { LibraryOffersProvider, offersReporting } from "../conversation/library-offers";
import type { BrainSurface } from "../conversation/tile-visuals";
import { BrainSurfaceProvider } from "../conversation/tile-visuals";
import { SetupSurface } from "../setup/SetupSurface";
import { ConversationPanel } from "./ConversationPanel";

/** What an app tells the panel of its assistant and of the brain that is open. */
export interface AssistantPanelProps {
  assistant: Assistant;
  /** The brain that is open, whose conversation is shown; absent while the editor holds none. */
  brainId: string | undefined;
  /** The name of the entity whose brain is open, as the app reads it from the document. */
  name: string;
  /** Draws the provider's guide: trusted markdown with links and nested lists. */
  renderGuide: (markdown: string) => ReactNode;
  /**
   * Hand the keyboard to whatever the app stands the panel in, called as the
   * person leaves the box with Escape. Answers whether the app took it; the
   * panel keeps it when it did not.
   */
  onLeaveIntent?: (() => boolean) | undefined;
  /**
   * How many times the person themselves opened the panel. Each new count lands
   * the keyboard in the box. Absent for an open the person did not ask for,
   * which lands the keyboard nowhere.
   */
  opensByPerson?: number | undefined;
  /** What the tiles the assistant names are drawn as. Absent draws each by the word it was last seen under. */
  brainSurface?: BrainSurface | undefined;
  /** Where the rules and pages of the open brain stand. Absent leaves nothing tappable. */
  brainPlaces?: BrainPlaces | undefined;
  /** The shelf of libraries, and the app's own install. Absent leaves every offer inert. */
  libraryOffers?: LibraryOffers | undefined;
}

/** A conversation about no brain. */
const noConversation: BrainConversationState = { turns: [], waiting: [], draft: "" };

/**
 * The assistant's panel over the brain that is open: the conversation about it,
 * or the setup standing in its place while the person has given no key. Mounting
 * it loads the provider; it sends nothing by itself.
 */
export function AssistantPanel({
  assistant,
  brainId,
  name,
  renderGuide,
  onLeaveIntent,
  opensByPerson,
  brainSurface,
  brainPlaces,
  libraryOffers,
}: AssistantPanelProps) {
  const { access } = assistant;
  const accessState = useSyncExternalStore(access.subscribe, access.getState, access.getState);
  const readConversation = () => (brainId === undefined ? undefined : assistant.conversation(brainId));
  const conversation = useSyncExternalStore(assistant.subscribe, readConversation, readConversation);
  const readState = () => conversation?.getState() ?? noConversation;
  const state = useSyncExternalStore(assistant.subscribe, readState, readState);
  const places = useCurrentPlaces(brainPlaces);
  const [isAtKey, setIsAtKey] = useState(false);
  /** How many times something the person did here changed what stands. Each moves the keyboard as an open of the panel does. */
  const [moves, setMoves] = useState(0);
  const [announced, setAnnounced] = useState("");

  useEffect(() => access.open(), [access]);

  const offers = useMemo(
    () => conversation && offersReporting(libraryOffers, (coordinate) => conversation.libraryAdded(coordinate)),
    [conversation, libraryOffers]
  );

  /** Move to the key or to the conversation, saying `done` to whoever cannot see it. */
  const moveTo = useCallback((key: boolean, done = "") => {
    setIsAtKey(key);
    setAnnounced(done);
    setMoves((count) => count + 1);
  }, []);

  const isConversing = accessState.kind === "ready" && !isAtKey;
  const opens = moves === 0 ? opensByPerson : (opensByPerson ?? 0) + moves;

  return (
    <BrainSurfaceProvider value={brainSurface}>
      <BrainPlacesProvider value={places}>
        <LibraryOffersProvider value={offers}>
          <output className="sr-only">{announced}</output>
          {!isConversing && (
            <SetupSurface
              name={name}
              state={accessState}
              access={access}
              renderGuide={renderGuide}
              opensByPerson={opens}
              onLeave={() => (accessState.kind === "ready" ? moveTo(false) : onLeaveIntent?.())}
              onConnected={() => moveTo(false, "The assistant is connected.")}
              onRemove={() => {
                assistant.stopAll();
                access.disconnect();
                moveTo(false, "The key is removed.");
              }}
            />
          )}
          {/* The conversation stays mounted behind the setup, so it is come back to as it was left. */}
          {"provider" in accessState && (
            <div className={isConversing ? "contents" : "hidden"}>
              <ConversationPanel
                name={name}
                conversation={state}
                provider={accessState.provider}
                onDraftChange={(draft) => conversation?.setDraft(draft)}
                onSend={() => conversation?.send()}
                onStop={() => conversation?.stop()}
                onTakeBack={(id) => {
                  conversation?.takeBack(id);
                  moveTo(false);
                }}
                onSendNow={(id) => conversation?.sendNow(id)}
                onAskAgain={(turnId) => conversation?.askAgain(turnId)}
                onStartOver={(turnId) => {
                  if (brainId !== undefined) assistant.startOver(brainId, turnId);
                  moveTo(false, "This is a new conversation.");
                }}
                onChangeKey={() => moveTo(true)}
                transcript={() =>
                  diagnosticTranscript(conversation?.transcript() ?? [], {
                    brainName: name,
                    brainId: brainId ?? "",
                    provider: accessState.provider.id,
                  })
                }
                onLeaveIntent={onLeaveIntent}
                opensByPerson={opens}
              />
            </div>
          )}
        </LibraryOffersProvider>
      </BrainPlacesProvider>
    </BrainSurfaceProvider>
  );
}
