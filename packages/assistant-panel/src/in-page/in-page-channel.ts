import type { AuthoringWorkspace, TargetManifest, ToolCallError, ToolCallOutcome } from "@wendoo/assistant-bridge";
import { ToolCallErrorCode } from "@wendoo/assistant-bridge";
import type {
  ConversationRequest,
  ModelTransport,
  Timer,
  ToolCall,
  TurnActivity,
  TurnEnding,
  TurnEvent,
} from "@wendoo/assistant-harness";
import { Conversation, createWorkspaceToolClient, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ModelProvider, ProviderConnection } from "@wendoo/assistant-providers";
import type { RelayToolResultBatch, RelayUpstreamMessage } from "@wendoo/assistant-relay";
import { RelayTurnEndCode, thinkingWritingName } from "@wendoo/assistant-relay";
import type { PersonActivity } from "../app/person-activity";
import { retryWaitName } from "../conversation/activity";
import type { AssistantChannel, AssistantConnect } from "../session/channel";
import { AssistantSessionClosed, Inbox } from "../session/inbox";

/** A provider and the person's way into it. One object stands for one connection: a new key is a new object. */
export interface ModelAccess {
  readonly provider: ModelProvider;
  readonly connection: ProviderConnection;
}

/** What sessions answered in the page are built over. */
export interface InPageConnectOptions {
  /** What the person is programming, and what its world provides. */
  readonly manifest: TargetManifest;
  /** The live workspace of a brain. Throws while no editor stands it. */
  readonly workspace: (brainId: string) => AuthoringWorkspace;
  /** Where the person's own changes are recorded; a change made during a turn ends it. */
  readonly activity?: PersonActivity;
  /** How to reach a model, read as each turn begins. A turn that finds none ends as `credential-rejected`. */
  readonly modelAccess: () => ModelAccess | undefined;
  /** Called with how a turn on a brain ended, before the panel is told that it did. */
  readonly onEnded: (brainId: string, ending: TurnEnding) => void;
}

/**
 * What the panel is told a turn is writing, by what the turn is at. Which read
 * the assistant is making is told by the call itself, once it is asked for.
 */
const writingNames: Readonly<Record<TurnActivity, string>> = {
  thinking: thinkingWritingName,
  reading: thinkingWritingName,
  editing: "propose_edit",
  checking: "compile",
  "waiting-to-retry": retryWaitName,
};

/** The code each ending closes its turn with in the panel. */
const endCodes: Readonly<Record<TurnEnding["kind"], RelayTurnEndCode>> = {
  finished: RelayTurnEndCode.Complete,
  stopped: RelayTurnEndCode.Stopped,
  "person-took-over": RelayTurnEndCode.Stopped,
  "gave-up": RelayTurnEndCode.Truncated,
  failed: RelayTurnEndCode.Failed,
};

/** The page's own clock. */
const pageTimer: Timer = (ms, callback) => {
  const id = setTimeout(callback, ms);
  return { cancel: () => clearTimeout(id) };
};

/** The panel's answer to a batch that is still awaited. */
interface AwaitedAnswer {
  resolve(batch: RelayToolResultBatch): void;
  reject(reason: unknown): void;
}

/** One session answered in the page: one conversation about one brain. */
class InPageChannel implements AssistantChannel {
  readonly closed: Promise<void>;
  private settleClosed: () => void = () => {};
  private readonly inbox = new Inbox();
  private readonly conversation: Conversation;
  private isClosed = false;
  /** Stops the running turn; absent while none runs. */
  private turn?: AbortController;
  private awaited?: AwaitedAnswer;
  /** The transport the conversation keeps, and the access it was made from. */
  private reached?: { readonly access: ModelAccess; readonly transport: ModelTransport };
  private callsAsked = 0;

  constructor(
    private readonly brainId: string,
    private readonly options: InPageConnectOptions
  ) {
    const { activity, manifest, workspace } = options;
    const direct = createWorkspaceToolClient(() => workspace(brainId));
    this.closed = new Promise((resolve) => {
      this.settleClosed = resolve;
    });
    this.conversation = new Conversation({
      manifest,
      tools: { project: direct.project, catalog: direct.catalog, call: (call) => this.askPanel(call) },
      timer: pageTimer,
      ...(activity ? { personChanges: () => activity.mutations(brainId) } : {}),
    });
  }

  send(message: RelayUpstreamMessage): void {
    if (this.isClosed) return;
    switch (message.type) {
      case "session:connect":
        this.inbox.deliver({ type: "session:accepted", sessionId: this.brainId });
        break;
      case "session:userMessage":
        void this.runTurn({ kind: "text", text: message.text });
        break;
      case "session:libraryAdded":
        void this.runTurn({ kind: "library-added", coordinate: message.coordinate });
        break;
      case "turn:toolResults":
        this.awaited?.resolve(message);
        break;
      case "turn:stop":
        this.turn?.abort();
        break;
      default:
        message satisfies never;
    }
  }

  next() {
    return this.inbox.next();
  }

  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.turn?.abort();
    this.awaited?.reject(new AssistantSessionClosed());
    this.inbox.close();
    this.settleClosed();
  }

  /** Run one turn and tell the panel of it, from its start to its end. */
  private async runTurn(request: ConversationRequest): Promise<void> {
    const turn = new AbortController();
    this.turn = turn;
    const transport = this.transport();
    const ending: TurnEnding = transport
      ? await this.conversation.send(request, {
          transport,
          signal: turn.signal,
          onEvent: (event) => this.report(event),
        })
      : { kind: "failed", error: ProviderErrorCode.CredentialRejected };
    this.turn = undefined;
    if (this.isClosed) return;
    this.options.onEnded(this.brainId, ending);
    if (ending.kind === "finished") this.inbox.deliver({ type: "turn:narration", text: ending.message });
    this.inbox.deliver({ type: "turn:end", code: endCodes[ending.kind] });
  }

  /** The conversation's transport, made anew when the person's access has changed since the last turn. */
  private transport(): ModelTransport | undefined {
    const access = this.options.modelAccess();
    if (!access) return undefined;
    if (this.reached?.access !== access) {
      this.reached = { access, transport: access.provider.createTransport(access.connection) };
    }
    return this.reached.transport;
  }

  private report(event: TurnEvent): void {
    if (this.isClosed) return;
    if (event.kind === "started") this.inbox.deliver({ type: "turn:start" });
    if (event.kind === "activity") {
      this.inbox.deliver({ type: "turn:writing", tool: writingNames[event.activity], chars: 0 });
    }
  }

  /** Have the panel run one call, draw it and answer it. Rejects when the brain cannot be reached. */
  private async askPanel({ input, name }: ToolCall): Promise<ToolCallOutcome> {
    const answer = new Promise<RelayToolResultBatch>((resolve, reject) => {
      this.awaited = { resolve, reject };
    });
    this.callsAsked++;
    this.inbox.deliver({
      type: "turn:toolCalls",
      requests: [{ requestId: `call-${this.callsAsked}`, name, input, timeoutMs: Number.MAX_SAFE_INTEGER }],
    });
    const { outcome } = (await answer).results[0]!;
    if (outcome.kind !== "ok") {
      // The person took the brain over, or the app declined the call. Neither leaves the model anything to go on.
      this.turn?.abort();
      throw new Error(outcome.code);
    }
    const { isError, payload } = outcome;
    if (isError && (payload as ToolCallError).error === ToolCallErrorCode.ServingFailed) {
      throw new Error((payload as ToolCallError).detail);
    }
    return { payload, ...(isError ? { isError } : {}) };
  }
}

/**
 * Open sessions that a harness conversation answers in this page, over the
 * messages the panel's machine reads. Every tool call the model makes is asked
 * of the panel, which draws it and runs it.
 */
export function createInPageConnect(options: InPageConnectOptions): AssistantConnect {
  return (brainId) => Promise.resolve(new InPageChannel(brainId, options));
}
