import { SidePanelTitleContext } from "@wendoo/ui/brain-editor/SidePanelTitleContext";
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Assistant } from "../assistant/assistant";
import type { BrainConversationState } from "../assistant/brain-conversation";
import { diagnosticTranscript } from "../assistant/diagnostic-transcript";
import type { BrainPlaces } from "../conversation/brain-places";
import { BrainPlacesProvider, useCurrentPlaces } from "../conversation/brain-places";
import type { LibraryOffers } from "../conversation/library-offers";
import { LibraryOffersProvider, offersReporting } from "../conversation/library-offers";
import type { BrainSurface } from "../conversation/tile-visuals";
import { BrainSurfaceProvider } from "../conversation/tile-visuals";
import { ProvidersDialog } from "../setup/ProvidersDialog";
import { ConversationPanel } from "./ConversationPanel";
import { useLastPressIsByTouch } from "./last-press";
import { NoConversation, SetUpAssistant } from "./NoConversation";
import { ProviderSwitcher } from "./ProviderSwitcher";
import { useChangeOfSurface } from "./surface-change";

/** What an app tells the panel of its assistant and of the brain that is open. */
export interface AssistantPanelProps {
  assistant: Assistant;
  /** The brain that is open, whose conversation is shown; absent while the editor holds none. */
  brainId: string | undefined;
  /** The name of the entity whose brain is open, as the app reads it from the document. */
  name: string;
  /** Draws a provider's guide: trusted markdown with links and nested lists. */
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
  /**
   * How many of those opens were made by touch. Each of them lands the keyboard
   * on the panel in place of the box, where a phone would raise its own.
   */
  opensByTouch?: number | undefined;
  /** What the tiles the assistant names are drawn as. Absent draws each by the word it was last seen under. */
  brainSurface?: BrainSurface | undefined;
  /** Where the rules and pages of the open brain stand. Absent leaves nothing tappable. */
  brainPlaces?: BrainPlaces | undefined;
  /** The shelf of libraries, and the app's own install. Absent leaves every offer inert. */
  libraryOffers?: LibraryOffers | undefined;
  /** Why the person cannot sign out of the app now, as they are to read it. Absent lets them. */
  signOutHindrance?: string | undefined;
  /**
   * Whether the panel is folded to its request box, or while no provider is in use
   * to one button that opens the providers dialog, at the foot of its place and
   * without a ground. The rest stays mounted, and a turn goes on.
   */
  isFolded?: boolean | undefined;
  /** Whether the panel stands without a frame, and its header without the name, which the app shows beside it. */
  isPlain?: boolean | undefined;
  /** A control of the app's own: in the request box while folded, else at the end of the header. Absent while folded with no provider in use. */
  appControl?: ReactNode;
  /** Called as the person sends what the box holds, by its button or by Enter. */
  onSend?: (() => void) | undefined;
}

/** A conversation about no brain. */
const noConversation: BrainConversationState = { turns: [], waiting: [], isHeld: false, draft: "" };

/**
 * The assistant's panel over the brain that is open: the conversation about it,
 * or the way to a provider while none is in use. Mounting it loads the code of
 * the one in use; it sends nothing by itself.
 */
export function AssistantPanel({
  assistant,
  brainId,
  name,
  renderGuide,
  onLeaveIntent,
  opensByPerson,
  opensByTouch = 0,
  brainSurface,
  brainPlaces,
  libraryOffers,
  signOutHindrance,
  isFolded = false,
  isPlain = false,
  appControl,
  onSend,
}: AssistantPanelProps) {
  const { providers } = assistant;
  const providersState = useSyncExternalStore(providers.subscribe, providers.getState, providers.getState);
  const { inUse } = providersState;
  const readConversation = () => (brainId === undefined ? undefined : assistant.conversation(brainId));
  const conversation = useSyncExternalStore(assistant.subscribe, readConversation, readConversation);
  const readState = () => conversation?.getState() ?? noConversation;
  const state = useSyncExternalStore(assistant.subscribe, readState, readState);
  const places = useCurrentPlaces(brainPlaces);
  const title = useContext(SidePanelTitleContext);
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const switcher = useRef<HTMLButtonElement>(null);
  const setUp = useRef<HTMLButtonElement>(null);
  /** What the providers dialog was last opened from. */
  const opener = useRef<Element | null>(null);
  /** The providers dialog, with the provider whose view it opens at; absent until it is first opened. */
  const [dialog, setDialog] = useState<{ readonly isOpen: boolean; readonly at?: string | undefined }>();
  /**
   * How many times what stands changed under the keyboard, and how many of those
   * followed a touch. Each moves the keyboard as an open of the panel does.
   */
  const [moves, setMoves] = useState({ all: 0, byTouch: 0 });
  const lastPressIsByTouch = useLastPressIsByTouch(opensByTouch > 0);
  const [announced, setAnnounced] = useState("");
  const inUseId = inUse?.listed.id;
  const nameInUse = inUse?.listed.displayName;

  useEffect(() => {
    if (inUseId !== undefined) void providers.load(inUseId);
  }, [providers, inUseId]);

  const offers = useMemo(
    () => conversation && offersReporting(libraryOffers, (coordinate) => conversation.libraryAdded(coordinate)),
    [conversation, libraryOffers]
  );

  // The box of a folded panel stands whether or not the code loaded, which is told as the panel opens.
  const isConversing = inUse !== undefined && (isFolded || !inUse.didNotLoad);
  const opens = moves.all === 0 ? opensByPerson : (opensByPerson ?? 0) + moves.all;
  const asksByTouch = opensByTouch + moves.byTouch;
  const moveKeyboard = (): void => {
    const touches = lastPressIsByTouch.current ? 1 : 0;
    setMoves(({ all, byTouch }) => ({ all: all + 1, byTouch: byTouch + touches }));
  };

  useChangeOfSurface(inUseId ?? "", root, () =>
    setAnnounced(nameInUse === undefined ? "No provider is in use." : `${nameInUse} is in use.`)
  );
  useChangeOfSurface(String(isConversing), root, (heldKeyboard) => {
    if (heldKeyboard && opens !== undefined) moveKeyboard();
  });

  // What held the keyboard under a held request goes away with it.
  useChangeOfSurface(String(state.isHeld), root, (heldKeyboard) => {
    if (heldKeyboard && !state.isHeld) moveKeyboard();
  });

  // The conversation's box takes the keyboard by itself; what stands in its place is handed it here.
  useEffect(() => {
    if (opens !== undefined) (heading.current ?? setUp.current)?.focus({ preventScroll: true });
  }, [opens]);

  const manage = (providerId?: string): void => {
    opener.current = document.activeElement;
    setDialog({ isOpen: true, at: providerId });
  };

  const switcherControl = inUse && (
    <ProviderSwitcher
      state={providersState}
      inUse={inUse}
      button={switcher}
      onUse={(id) => providers.use(id)}
      onManage={() => {
        manage();
        opener.current = switcher.current;
      }}
    />
  );

  return (
    <BrainSurfaceProvider value={brainSurface}>
      <BrainPlacesProvider value={places}>
        <LibraryOffersProvider value={offers}>
          <div ref={root} className="contents">
            <output className="sr-only">{announced}</output>
            {!isConversing && isFolded && (
              <SetUpAssistant name={name} isPlain={isPlain} button={setUp} onChoose={() => manage()} />
            )}
            {!isConversing && !isFolded && (
              <NoConversation
                name={name}
                providers={providers}
                inUse={inUse}
                controls={
                  <>
                    {switcherControl}
                    {appControl}
                  </>
                }
                isPlain={isPlain}
                heading={heading}
                onChoose={() => manage()}
                onLeave={() => onLeaveIntent?.()}
              />
            )}
            {/* The conversation stays mounted behind it, so it is come back to as it was left. */}
            <div className={isConversing ? "contents" : "hidden"}>
              <SidePanelTitleContext.Provider value={isConversing ? title : undefined}>
                <ConversationPanel
                  name={name}
                  conversation={state}
                  providerOf={(id) => providers.standing(id).provider}
                  heldFor={state.isHeld ? inUse : undefined}
                  onSignIn={() => {
                    if (inUseId !== undefined) void providers.signIn(inUseId);
                  }}
                  onCancelSignIn={() => {
                    providers.cancelSignIn();
                    if (inUseId !== undefined) providers.dismissFailedSignIn(inUseId);
                    conversation?.takeBackHeld();
                  }}
                  switcher={isConversing && switcherControl}
                  appControl={isConversing && appControl}
                  isPlain={isPlain}
                  isFolded={isFolded}
                  onDraftChange={(draft) => conversation?.setDraft(draft)}
                  onSend={() => {
                    conversation?.send();
                    onSend?.();
                  }}
                  onStop={() => conversation?.stop()}
                  onTakeBack={(id) => {
                    conversation?.takeBack(id);
                    setAnnounced("");
                    moveKeyboard();
                  }}
                  onSendNow={(id) => conversation?.sendNow(id)}
                  onAskAgain={(turnId) => conversation?.askAgain(turnId)}
                  onStartOver={(turnId) => {
                    if (brainId !== undefined) assistant.startOver(brainId, turnId);
                    setAnnounced("This is a new conversation.");
                    moveKeyboard();
                  }}
                  onManage={manage}
                  transcript={() =>
                    diagnosticTranscript(conversation?.transcript() ?? [], {
                      brainName: name,
                      brainId: brainId ?? "",
                      providers: state.turns.map(({ listed }) => listed?.id),
                    })
                  }
                  onLeaveIntent={onLeaveIntent}
                  // A count of zero is no ask.
                  asksForKeyboard={(opens ?? 0) - asksByTouch || undefined}
                  asksByTouch={asksByTouch}
                />
              </SidePanelTitleContext.Provider>
            </div>
            {dialog && (
              <ProvidersDialog
                providers={providers}
                isOpen={dialog.isOpen}
                onOpenChange={(isOpen) => setDialog({ ...dialog, isOpen })}
                opensAt={dialog.at}
                forUse
                signOutHindrance={signOutHindrance}
                renderGuide={renderGuide}
                onReturnKeyboard={() => {
                  const from = opener.current;
                  const isBoxByTouch = from instanceof HTMLTextAreaElement && lastPressIsByTouch.current;
                  if (from instanceof HTMLElement && from !== document.body && !isBoxByTouch) from.focus();
                  if (from === null || isBoxByTouch || document.activeElement !== from) moveKeyboard();
                }}
              />
            )}
          </div>
        </LibraryOffersProvider>
      </BrainPlacesProvider>
    </BrainSurfaceProvider>
  );
}
