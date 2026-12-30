import type { AuthoringWorkspace, ProjectView, TargetManifest } from "@wendoo/assistant-bridge";
import type {
  ConversationRequest,
  LandedCommand,
  ModelTransport,
  Timer,
  TranscriptTurn,
  TurnActivity,
  TurnEnding,
  TurnEvent,
} from "@wendoo/assistant-harness";
import { Conversation, createWorkspaceToolClient, ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider } from "@wendoo/assistant-providers";
import type { TelemetryProvider } from "@wendoo/core/telemetry";
import type { PersonActivity } from "../app/person-activity";
import { trackAssistantEvent } from "../assistant-events";
import type { ListedProvider, ProviderAccess, Providers } from "../setup/providers";
import type { ChangeList } from "./change-list";
import { changeList } from "./change-list";

/** One turn of a conversation, as the panel draws it. */
export interface AssistantTurn {
  /** Names the turn for as long as the page lives. */
  readonly id: string;
  readonly request: ConversationRequest;
  /** The provider the turn runs on from its start to its end. Absent when none was in use. */
  readonly listed?: ListedProvider;
  /** Whether the access it runs on was shared as it began. Absent while nobody was signed in, and for a person's own. */
  readonly isShared?: boolean;
  /** Whether the person is told with this turn, the first of theirs on their sign-in, that it spends their credit. */
  readonly tellsOfSpending?: boolean;
  /** What the turn is at, or was at last once it has ended. */
  readonly activity: TurnActivity;
  /** The libraries it offered, by `<owner>/<repo>` coordinate, each once. */
  readonly offered: readonly string[];
  /** What each accepted proposal put in the brain, in order. */
  readonly landed: readonly (readonly LandedCommand[])[];
  /** Absent while the turn runs. */
  readonly ending?: TurnEnding;
  /** The brain as the turn found it. Absent while the turn runs, and for one that ended before the brain was read. */
  readonly brain?: ProjectView;
  /** What the turn changed; absent while it runs, and when it changed nothing. */
  readonly changes?: ChangeList;
  /**
   * Where the request of a turn that failed went: back in the box, or nowhere,
   * for the turn's line to offer to ask it again. Absent for a turn whose
   * request is not wanted back, and once it was asked again.
   */
  readonly unmetRequest?: "in-box" | "to-ask-again";
}

/** One request the person typed that waits for the running turn to end. */
export interface WaitingRequest {
  readonly id: string;
  readonly text: string;
}

/** A conversation as the panel draws it. A new object whenever anything in it changes. */
export interface BrainConversationState {
  readonly turns: readonly AssistantTurn[];
  readonly waiting: readonly WaitingRequest[];
  /** Whether what waits is held until the person has signed in to the provider in use. */
  readonly isHeld: boolean;
  /** What the box for the next request holds. */
  readonly draft: string;
}

/** What waits for a turn: words the person typed, or a library they added. */
type Waiting =
  /** `alone` keeps later requests out of its turn. */
  | (WaitingRequest & { readonly kind: "typed"; readonly alone?: true })
  /** `isAskedAgain` for one the person asked for again, which is a request they sent. */
  | { readonly kind: "library-added"; readonly coordinate: string; readonly isAskedAgain?: true };

/** What every conversation of an assistant is built over. */
export interface BrainConversationOptions {
  readonly manifest: TargetManifest;
  /** The live workspace of a brain. Throws while no editor holds it. */
  readonly workspace: (brainId: string) => AuthoringWorkspace;
  /** Where the person's own changes are recorded; a change made during a turn ends it. */
  readonly activity?: PersonActivity | undefined;
  readonly providers: Providers;
  readonly telemetry: TelemetryProvider;
  /** Mints an id no other call has had. */
  readonly nextId: () => string;
  /** Called after every change of a conversation's state. */
  readonly onChange: () => void;
}

/** How a conversation begins when it takes another's place. */
export interface ConversationStart {
  readonly draft: string;
  /** What is held for a sign-in from the start. */
  readonly held?: readonly Waiting[];
  /** Settles once the conversation before it has stopped touching the brain. No turn runs until then. */
  readonly after: Promise<void>;
}

/** The page's own clock. */
const pageTimer: Timer = (ms, callback) => {
  const id = setTimeout(callback, ms);
  return { cancel: () => clearTimeout(id) };
};

/** Stands in for a model that cannot be called at all: every call fails as `code`. */
function failingTransport(code: ProviderErrorCode, detail: string): ModelTransport {
  return {
    streamTurn: () => ({
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new ProviderError(code, { detail })) }),
    }),
  };
}

/** Whether a turn that ended as `ending` leaves the person still wanting what they asked for. */
function leavesRequestUnmet(ending: TurnEnding): boolean {
  return ending.kind === "failed" || ending.kind === "gave-up";
}

/** `first` on the lines above `second`, or `first` alone where `second` is blank. */
function above(first: string, second: string): string {
  return second.trim().length === 0 ? first : `${first}\n${second}`;
}

/**
 * The person's conversation with the assistant about one brain: its turns, what
 * waits for the running one, and the box the next request is typed in. One turn
 * runs at a time. It belongs to an {@link Assistant}, which hands it out.
 */
export class BrainConversation {
  private state: BrainConversationState;
  private readonly conversation: Conversation;
  private queue: readonly Waiting[] = [];
  /** Stops the running turn; absent while none runs. */
  private stopper?: AbortController;
  /** Settles once nothing of this conversation, or of the one before it, touches the brain. */
  private settled: Promise<void> | undefined;
  private isClosed = false;
  /** The transport the conversation keeps, and the access it was made from. */
  private reached?: { readonly access: ProviderAccess; readonly transport: ModelTransport };

  constructor(
    readonly brainId: string,
    private readonly options: BrainConversationOptions,
    start?: ConversationStart
  ) {
    const { activity, manifest, workspace } = options;
    this.queue = start?.held ?? [];
    this.state = {
      turns: [],
      waiting: this.queue.filter((waiting) => waiting.kind === "typed"),
      isHeld: this.queue.length > 0,
      draft: start?.draft ?? "",
    };
    this.settled = start?.after;
    this.conversation = new Conversation({
      manifest,
      tools: createWorkspaceToolClient(() => workspace(brainId)),
      timer: pageTimer,
      ...(activity ? { personChanges: () => activity.mutations(brainId) } : {}),
    });
  }

  readonly getState = (): BrainConversationState => this.state;

  /** Whether a turn has begun and not ended. */
  isTurnRunning(): boolean {
    const last = this.state.turns[this.state.turns.length - 1];
    return last !== undefined && last.ending === undefined;
  }

  setDraft(draft: string): void {
    this.change({ draft });
  }

  /** Ask for what the box holds, emptying it. Does nothing for a blank box. */
  send(): void {
    const text = this.state.draft.trim();
    if (text.length === 0) return;
    this.setDraft("");
    this.ask({ kind: "text", text });
  }

  /** Ask again for what the turn `turnId` failed at. Does nothing unless its request is there `to-ask-again`. */
  askAgain(turnId: string): void {
    const turn = this.state.turns.find(({ id }) => id === turnId);
    if (turn?.unmetRequest !== "to-ask-again") return;
    this.changeTurn(turnId, { unmetRequest: undefined });
    this.ask(turn.request);
  }

  /** Put a waiting request back in the box, above whatever is typed there. */
  takeBack(id: string): void {
    const taken = this.state.waiting.find((waiting) => waiting.id === id);
    if (!taken) return;
    this.setQueue(this.queue.filter((waiting) => waiting.kind !== "typed" || waiting.id !== id));
    this.setDraft(above(taken.text, this.state.draft));
  }

  /** Run a waiting request next, in a turn of its own, stopping the running turn for it. */
  sendNow(id: string): void {
    const hurried = this.queue.find((waiting) => waiting.kind === "typed" && waiting.id === id);
    if (hurried?.kind !== "typed") return;
    this.setQueue([{ ...hurried, alone: true }, ...this.queue.filter((waiting) => waiting !== hurried)]);
    this.stopper?.abort();
  }

  /**
   * Carry on with the library at `coordinate`, which the person added to the
   * project from an offer of this conversation. Does nothing for one that waits
   * already.
   */
  libraryAdded(coordinate: string): void {
    this.enqueueLibrary({ kind: "library-added", coordinate });
  }

  /** Stop the running turn. What waits behind it runs next. */
  stop(): void {
    this.stopper?.abort();
  }

  /** Run what is held, now that the person has signed in to have it sent. Does nothing while nothing is held. */
  sendHeld(): void {
    if (!this.state.isHeld) return;
    this.change({ isHeld: false });
    void this.runQueue();
  }

  /**
   * Put the requests that are held back in the box, above whatever is typed
   * there. Does nothing while nothing is held.
   */
  takeBackHeld(): void {
    if (!this.state.isHeld) return;
    const texts = this.queue.flatMap((waiting) => (waiting.kind === "typed" ? [waiting.text] : []));
    this.setQueue([]);
    if (texts.length > 0) this.setDraft(above(texts.join("\n"), this.state.draft));
  }

  /** Stop the running turn and drop what waits, or put it back in the box where it is held for a sign-in. */
  stopAll(): void {
    this.takeBackHeld();
    this.setQueue([]);
    this.stop();
  }

  /**
   * Stop the running turn if it runs on the provider `providerId`, whose access
   * is gone. What waits is dropped unless it is held for a sign-in, or another
   * provider is in use, as `canGoOn` says.
   */
  accessGone(providerId: string, canGoOn: boolean): void {
    if (!canGoOn && !this.state.isHeld) this.setQueue([]);
    const running = this.state.turns[this.state.turns.length - 1];
    if (running && !running.ending && running.listed?.id === providerId) this.stop();
  }

  /**
   * End the conversation for good and answer how the one taking its place
   * begins: with the box as it stands here, holding the request of the turn
   * `turnId` as well when that turn's line still had it.
   */
  close(turnId?: string): ConversationStart {
    this.stopAll();
    const { draft, turns } = this.state;
    const turn = turns.find(({ id }) => id === turnId);
    const asked = turn?.request.kind === "text" ? turn.request.text : undefined;
    const isWanted = turn?.unmetRequest === "to-ask-again" || draft.trim().length === 0;
    this.isClosed = true;
    return {
      draft: asked !== undefined && isWanted ? above(asked, draft) : draft,
      after: this.settled ?? Promise.resolve(),
    };
  }

  /**
   * End the conversation for good because its person has gone, and answer how the
   * next one's begins: empty, but for what is held where the next one is signed in
   * already.
   */
  leave(): ConversationStart {
    const held = this.state.isHeld && !this.options.providers.needsSignIn() ? this.queue : [];
    this.setQueue([]);
    this.stop();
    this.isClosed = true;
    return { draft: "", held, after: this.settled ?? Promise.resolve() };
  }

  /** Every turn so far for a diagnostic export, what the provider said of a failure included. */
  transcript(): readonly TranscriptTurn[] {
    return this.conversation.transcript();
  }

  private ask(request: ConversationRequest): void {
    if (request.kind === "library-added") this.enqueueLibrary({ ...request, isAskedAgain: true });
    else this.enqueue({ kind: "typed", id: this.options.nextId(), text: request.text });
  }

  private enqueueLibrary(added: Extract<Waiting, { kind: "library-added" }>): void {
    const { coordinate } = added;
    if (this.queue.some((waiting) => waiting.kind === "library-added" && waiting.coordinate === coordinate)) return;
    this.enqueue(added);
  }

  private enqueue(waiting: Waiting): void {
    if (this.isClosed) return;
    this.setQueue([...this.queue, waiting]);
    if (!this.stopper) void this.runQueue();
  }

  /** Run a turn for everything that waits, one after another, until nothing does or the person has to sign in first. */
  private async runQueue(): Promise<void> {
    for (let request = this.nextRequest(); request; request = this.nextRequest()) {
      const stopper = new AbortController();
      this.stopper = stopper;
      this.settled = this.run(request, stopper.signal, this.settled);
      await this.settled;
      this.stopper = undefined;
    }
  }

  /**
   * Take what runs next out of the queue, or hold the queue where the person has
   * to sign in first. Requests typed one after another run
   * as one, a line apart, and a library added runs by itself. Each request the
   * person sent is reported here, as it goes to the provider in use.
   */
  private nextRequest(): ConversationRequest | undefined {
    const [head, ...rest] = this.queue;
    if (!head) return undefined;
    if (this.options.providers.needsSignIn()) {
      this.change({ isHeld: true });
      return undefined;
    }
    if (head.kind === "library-added") {
      this.setQueue(rest);
      if (head.isAskedAgain) this.reportSent();
      return { kind: head.kind, coordinate: head.coordinate };
    }
    const later = head.alone ? 0 : rest.findIndex((waiting) => waiting.kind !== "typed" || waiting.alone);
    const together = later === -1 ? rest : rest.slice(0, later);
    this.setQueue(rest.slice(together.length));
    const texts = [head, ...together].map((waiting) => (waiting.kind === "typed" ? waiting.text : ""));
    for (const _ of texts) this.reportSent();
    return { kind: "text", text: texts.join("\n") };
  }

  private reportSent(): void {
    const { inUse } = this.options.providers.getState();
    if (inUse) trackAssistantEvent(this.options.telemetry, "assistant.send", { provider: inUse.listed.id });
  }

  /** Run one turn from its start to its end, once `after` has settled, on the provider in use as it starts. */
  private async run(request: ConversationRequest, signal: AbortSignal, after?: Promise<void>): Promise<void> {
    const id = this.options.nextId();
    const { inUse } = this.options.providers.getState();
    const tellsOfSpending =
      inUse?.listed.session !== undefined && this.options.providers.takeSpendingNote(inUse.listed.id);
    const turn: AssistantTurn = {
      id,
      request,
      ...(inUse ? { listed: inUse.listed } : {}),
      ...(inUse?.isShared ? { isShared: true } : {}),
      ...(tellsOfSpending ? { tellsOfSpending } : {}),
      activity: "thinking",
      offered: [],
      landed: [],
    };
    this.change({ turns: [...this.state.turns, turn] });
    const provider = inUse && (await this.options.providers.load(inUse.listed.id));
    await after;
    const silenceMs = provider?.silenceMs;
    const ending = await this.conversation.send(request, {
      transport: this.transport(provider, inUse?.access),
      signal,
      ...(silenceMs === undefined ? {} : { silenceMs }),
      onEvent: (event) => this.follow(id, event),
    });
    if (!provider || !inUse.access) return;
    if (ending.kind === "finished") this.options.providers.noteUse(inUse.listed.id, inUse.access);
    if (ending.kind === "failed" && ending.error !== "tool-failed") {
      this.options.providers.noteUse(inUse.listed.id, inUse.access, ending.error);
    }
  }

  private follow(turnId: string, event: TurnEvent): void {
    const turn = this.state.turns.find(({ id }) => id === turnId);
    if (!turn) return;
    switch (event.kind) {
      case "started":
        break;
      case "activity":
        this.changeTurn(turnId, { activity: event.activity });
        break;
      case "landed":
        this.changeTurn(turnId, { landed: [...turn.landed, event.edits] });
        break;
      case "offered":
        this.changeTurn(turnId, { offered: [...new Set([...turn.offered, ...event.coordinates])] });
        break;
      case "ended":
        this.finish(turn, event.ending);
        break;
      default:
        event satisfies never;
    }
  }

  private finish(turn: AssistantTurn, ending: TurnEnding): void {
    const transcript = this.conversation.transcript();
    const brain = transcript[transcript.length - 1]?.brain;
    const { request } = turn;
    const isUnmet = leavesRequestUnmet(ending);
    const goesInBox = isUnmet && request.kind === "text" && this.state.draft.trim().length === 0;
    this.changeTurn(turn.id, {
      ending,
      brain,
      changes: brain && changeList(brain, turn.landed),
      unmetRequest: goesInBox ? "in-box" : isUnmet ? "to-ask-again" : undefined,
    });
    if (goesInBox) this.setDraft(request.text);
    if (ending.kind !== "failed" || !turn.listed) return;
    trackAssistantEvent(this.options.telemetry, "assistant.turn.fail", {
      provider: turn.listed.id,
      code: ending.error,
    });
  }

  /** The transport to `provider` over `access`, made anew when the last turn ran on other access. */
  private transport(provider: ModelProvider | undefined, access: ProviderAccess | undefined): ModelTransport {
    if (!access) return failingTransport(ProviderErrorCode.CredentialRejected, "no provider is in use");
    if (!provider) return failingTransport(ProviderErrorCode.Unreachable, "the provider's code did not load");
    if (this.reached?.access !== access) {
      this.reached = { access, transport: provider.createTransport(access.connection) };
    }
    return this.reached.transport;
  }

  private setQueue(queue: readonly Waiting[]): void {
    if (queue.length === 0 && this.queue.length === 0) return;
    this.queue = queue;
    this.change({
      waiting: queue.filter((waiting) => waiting.kind === "typed"),
      isHeld: this.state.isHeld && queue.length > 0,
    });
  }

  private changeTurn(turnId: string, change: Partial<{ [K in keyof AssistantTurn]: AssistantTurn[K] | undefined }>) {
    this.change({
      turns: this.state.turns.map((turn) => (turn.id === turnId ? ({ ...turn, ...change } as AssistantTurn) : turn)),
    });
  }

  private change(change: Partial<BrainConversationState>): void {
    if (this.isClosed) return;
    this.state = { ...this.state, ...change };
    this.options.onChange();
  }
}
