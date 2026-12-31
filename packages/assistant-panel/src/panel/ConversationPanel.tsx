import type { ModelProvider } from "@wendoo/assistant-providers";
import { scrollIntoScroller } from "@wendoo/ui/scroll-into-scroller";
import { type ReactNode, useCallback, useEffect, useMemo, useRef } from "react";
import type { BrainConversationState } from "../assistant/brain-conversation";
import { seenNames } from "../assistant/seen-names";
import { CopyControl } from "../conversation/CopyControl";
import { useFollowingScroll } from "../conversation/following-scroll";
import { RequestBox } from "../conversation/RequestBox";
import { plainWords } from "../conversation/references";
import { WaitingAskView } from "../conversation/WaitingAskView";
import { HeaderButton, SurfaceFrame } from "../SurfaceFrame";
import type { ProviderStanding } from "../setup/providers";
import { ActivityAnnouncer } from "./ActivityIndicator";
import { NewConversationGlyph } from "./glyphs";
import { HeldAnnouncer, HeldForSignIn } from "./HeldForSignIn";
import type { TurnActions } from "./TurnView";
import { TurnView } from "./TurnView";

/** What a conversation is drawn from, and what the person can do in it. */
export interface ConversationPanelProps {
  /** The name of the entity whose brain is open. */
  name: string;
  conversation: BrainConversationState;
  /** The provider a held request waits for the person to sign in to; absent while none is held. */
  heldFor: ProviderStanding | undefined;
  /** Sign in to have what is held sent. Runs inside the click. */
  onSignIn: () => void;
  /** Take back what is held, ending the sign-in. */
  onCancelSignIn: () => void;
  /** The control that names the provider in use. */
  switcher: ReactNode;
  /** A control of the app's: in the box while folded, else at the end of the header. */
  appControl: ReactNode;
  /** Whether it stands without a frame, and its header without the name. */
  isPlain: boolean;
  /** Whether the box stands alone, the rest out of sight and reach. */
  isFolded: boolean;
  /** The code of the provider `providerId`; `undefined` while it is not loaded. */
  providerOf: (providerId: string) => ModelProvider | undefined;
  onDraftChange: (draft: string) => void;
  /** Send what the box holds. */
  onSend: () => void;
  /** Stop the running turn. */
  onStop: () => void;
  /** Put the waiting request `id` back in the box. */
  onTakeBack: (id: string) => void;
  /** Run the waiting request `id` next, stopping the running turn for it. */
  onSendNow: (id: string) => void;
  /** Ask again for what the turn `turnId` failed at. */
  onAskAgain: (turnId: string) => void;
  /** Begin a new conversation, keeping the request of the turn `turnId` for the box where one is named. */
  onStartOver: (turnId?: string) => void;
  /** Take the person to their access to the provider `providerId`, or to the choice of one where none is named. */
  onManage: (providerId?: string) => void;
  /** The conversation as a document for diagnosis. */
  transcript: () => string;
  /** Hand the keyboard to whatever stands around the panel. Answers whether anything took it. */
  onLeaveIntent?: (() => boolean) | undefined;
  /** How many times something the person did asked for the keyboard in the box. Absent lands it nowhere. */
  asksForKeyboard?: number | undefined;
  /** How many times something done by touch asked for it, each of which lands the keyboard on the panel itself. */
  asksByTouch: number;
}

/**
 * The conversation about the brain that is open: its turns, the requests that
 * wait, and the box the next one is typed in. It follows its newest line unless
 * the person has scrolled up.
 */
export function ConversationPanel(props: ConversationPanelProps) {
  const { appControl, conversation, asksByTouch, heldFor, isFolded, isPlain, name, switcher } = props;
  const { draft, turns, waiting } = conversation;
  const latest = useRef(props);
  latest.current = props;
  const surface = useRef<HTMLDivElement>(null);
  const { follow, noteScroll, scroller } = useFollowingScroll();
  const seen = useMemo(() => seenNames(turns), [turns]);
  const newest = turns[turns.length - 1];
  const running = newest && !newest.ending ? newest : undefined;
  const lastMessage = newest?.ending?.kind === "finished" ? newest.ending.message : undefined;
  const lastWords = useMemo(() => lastMessage && plainWords(lastMessage, seen), [lastMessage, seen]);
  const isEmpty = turns.length === 0 && waiting.length === 0;

  useEffect(() => {
    if (asksByTouch > 0) surface.current?.focus({ preventScroll: true });
  }, [asksByTouch]);

  /** Do what a control asked for that goes away with it, keeping the keyboard in the panel. */
  const act = useCallback((action: () => void): void => {
    action();
    surface.current?.focus({ preventScroll: true });
  }, []);

  const actions = useMemo<TurnActions>(
    () => ({
      providerOf: (providerId) => latest.current.providerOf(providerId),
      manage: (providerId) => latest.current.onManage(providerId),
      startOver: (turnId) => latest.current.onStartOver(turnId),
      askAgain: (turnId) => act(() => latest.current.onAskAgain(turnId)),
      changesOpened: (list) => {
        if (scroller.current) scrollIntoScroller(scroller.current, list);
        noteScroll();
      },
    }),
    [act, noteScroll, scroller]
  );

  return (
    <SurfaceFrame
      ref={surface}
      name={name}
      lastWords={lastWords}
      isPlain={isPlain}
      isFolded={isFolded}
      controls={
        <>
          {switcher}
          <HeaderButton
            data-assistant-start-over
            label="New conversation"
            disabled={isEmpty}
            onClick={() => props.onStartOver()}
          >
            <NewConversationGlyph />
          </HeaderButton>
          <CopyControl text={turns.length === 0 ? undefined : props.transcript} />
          {!isFolded && appControl}
        </>
      }
    >
      <ActivityAnnouncer activity={running?.activity} />
      <HeldAnnouncer standing={heldFor} />
      <div
        ref={scroller}
        data-assistant-turns
        hidden={isFolded}
        onScroll={noteScroll}
        className="relative min-h-0 grow overflow-y-auto"
      >
        {/* The padding stands inside what scrolls, so that a low panel can give all its room to the box. */}
        <div className="flex flex-col gap-5 px-3 py-4">
          {isEmpty && (
            <p data-assistant-resting className="text-muted-foreground text-sm">
              Hi! What should we build?
            </p>
          )}
          {turns.map((turn) => (
            <TurnView key={turn.id} turn={turn} seen={seen} actions={actions} />
          ))}
          {waiting.map((ask) => (
            <WaitingAskView
              key={ask.id}
              ask={ask}
              onCancelAsk={(id) => act(() => props.onTakeBack(id))}
              onSendNow={heldFor ? undefined : (id) => act(() => props.onSendNow(id))}
            />
          ))}
          {heldFor && (
            <HeldForSignIn
              standing={heldFor}
              onSignIn={props.onSignIn}
              onCancel={props.onCancelSignIn}
              onChooseProvider={() => props.onManage()}
            />
          )}
        </div>
      </div>
      <RequestBox
        name={name}
        text={draft}
        onTextChange={props.onDraftChange}
        onSend={() => {
          follow();
          props.onSend();
        }}
        onStop={running && (() => act(props.onStop))}
        onLeave={() => {
          if (props.onLeaveIntent?.() !== true) surface.current?.focus();
        }}
        asksForKeyboard={props.asksForKeyboard}
        control={isFolded && appControl}
      />
    </SurfaceFrame>
  );
}
