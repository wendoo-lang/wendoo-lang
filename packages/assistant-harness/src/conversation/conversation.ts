import type { CatalogView, ProjectView, TargetManifest } from "@wendoo/assistant-bridge";
import { CatalogScope, catalogTilesInScope } from "@wendoo/assistant-bridge";
import type { IRngServices } from "@wendoo/core/app";
import { createEntropySeededRng } from "@wendoo/core/app";
import { mintDocumentId } from "@wendoo/core/brain/model";
import type { LoopConversation, LoopOutcome, TurnLimits } from "../loop/agent-loop.js";
import { runAgentLoop } from "../loop/agent-loop.js";
import type { ConversationRequest, StatedTiles } from "../prompt/request-message.js";
import { requestMessage, tileLines } from "../prompt/request-message.js";
import { systemPrompt } from "../prompt/system-prompt.js";
import type { Timer } from "../timer.js";
import { offeredTools } from "../tools/offered-tools.js";
import type { ToolClient } from "../tools/tool-client.js";
import type {
  ConversationMessage,
  ModelEffort,
  ModelStopReason,
  ModelTransport,
  ModelUsage,
} from "../transport/model-transport.js";
import { ProviderErrorCode } from "../transport/provider-error.js";
import type { TurnEnding, TurnEvent } from "./turn-events.js";

/** What one completed model call used. */
export interface TranscriptCall {
  readonly stopReason: ModelStopReason;
  readonly usage: ModelUsage;
}

/** One turn as a diagnostic export holds it. JSON-serializable. */
export interface TranscriptTurn {
  readonly request: ConversationRequest;
  /** The brain as the turn found it. Absent for a turn that ended before it was read. */
  readonly brain?: ProjectView;
  /** Everything the turn added to the conversation, text beside tool calls included. */
  readonly messages: readonly ConversationMessage[];
  /** The model calls that completed, in order. */
  readonly calls: readonly TranscriptCall[];
  /** Absent while the turn runs. */
  readonly ending?: TurnEnding;
  /** What the provider or the tool client said of a failure, or what was given up on. For diagnosis, never for the person. */
  readonly detail?: string;
}

/** What a conversation is built over. */
export interface ConversationOptions {
  /** What the person is programming, and what its world provides. */
  readonly manifest: TargetManifest;
  readonly tools: ToolClient;
  readonly timer: Timer;
  /**
   * How many changes the person has made to the brain so far, their undos
   * included and the assistant's edits not. A turn that finds it moved ends.
   * Absent, no turn ends that way.
   */
  readonly personChanges?: () => number;
  /** Effort of every model call. Defaults to `medium`. */
  readonly effort?: ModelEffort;
  /**
   * Limits to use in place of the defaults: 24 model calls, 24 tool calls in one
   * answer, 90 s of silence, a 5 s hold, a 60 s longest hold.
   */
  readonly limits?: Partial<TurnLimits>;
}

/** What one turn is run with. */
export interface SendOptions {
  /**
   * Reaches the model. Pass the same one for every turn: it holds the reasoning
   * of the turns it wrote. A new one, for another provider or key, carries on
   * from the conversation without that reasoning.
   */
  readonly transport: ModelTransport;
  /** Stops the turn. */
  readonly signal?: AbortSignal;
  /** Longest silence of a model call of this turn, in milliseconds, in place of the conversation's own limit. */
  readonly silenceMs?: number;
  /** Called for every event of the turn, in order. Must not throw. */
  readonly onEvent?: (event: TurnEvent) => void;
}

/** Tokens of context a model needs for the assistant's requests to fit. */
export const neededContextLength = 48_000;

const defaultEffort: ModelEffort = "medium";

const defaultLimits: TurnLimits = {
  maxModelCalls: 24,
  maxToolCalls: 24,
  silenceMs: 90_000,
  retryMs: 5_000,
  maxRetryMs: 60_000,
};

/** One turn as the conversation keeps it. */
interface Turn {
  readonly request: ConversationRequest;
  brain?: ProjectView;
  messages: ConversationMessage[];
  readonly calls: TranscriptCall[];
  ending?: TurnEnding;
  detail?: string;
  /** Whether later requests hold the turn. */
  sent: boolean;
}

/**
 * Whether a turn stays out of later requests: one that ended before its request
 * was written, one the model refused, which would be refused again, and a
 * failed one the model never answered, whose request the person sends again.
 */
function isLeftOut(turn: Turn): boolean {
  if (turn.messages.length === 0) return true;
  if (turn.ending?.kind !== "failed") return false;
  return turn.ending.error === ProviderErrorCode.Refused || !turn.messages.some(({ role }) => role === "assistant");
}

/**
 * A conversation about one brain: {@link Conversation.send} runs one turn, and
 * each turn starts from everything the turns before it left. It lives in
 * memory; drop the object to forget it.
 *
 * What a request holds, later requests repeat unchanged and add to, so a
 * provider can reuse its cache and accept its own reasoning back. The one
 * exception is a conversation too long for the model, which drops its oldest
 * turns.
 */
export class Conversation {
  private readonly turns: Turn[] = [];
  private readonly rng: IRngServices = createEntropySeededRng();
  private readonly limits: TurnLimits;
  /** The system prompt every request carries; written on the first turn that reaches the brain. */
  private system?: string;
  /** The target's tiles as the requests so far have stated them. */
  private stated: StatedTiles = new Map();
  private running = false;

  constructor(private readonly options: ConversationOptions) {
    this.limits = { ...defaultLimits, ...options.limits };
  }

  /**
   * Run one turn to its end. Every failure is an ending; it rejects only when a
   * turn is already running.
   */
  async send(request: ConversationRequest, options: SendOptions): Promise<TurnEnding> {
    if (this.running) throw new Error("a turn is already running in this conversation");
    this.running = true;
    const emit = options.onEvent ?? (() => {});
    const turn: Turn = { request, messages: [], calls: [], sent: true };
    const before = { system: this.system, stated: this.stated };
    let outcome: LoopOutcome;
    try {
      emit({ kind: "started" });
      outcome = await this.run(turn, options, emit);
      turn.ending = outcome.ending;
      if (outcome.detail !== undefined) turn.detail = outcome.detail;
    } finally {
      this.running = false;
    }
    if (isLeftOut(turn)) {
      turn.sent = false;
      // A system prompt written during the turn stands, and states the tiles itself.
      if (this.system === before.system) this.stated = before.stated;
    }
    emit({ kind: "ended", ending: outcome.ending });
    return outcome.ending;
  }

  /** Every turn so far, those no longer sent to the model included, for a diagnostic export. */
  transcript(): readonly TranscriptTurn[] {
    return this.turns.map(({ request, brain, messages, calls, ending, detail }) => ({
      request,
      ...(brain ? { brain } : {}),
      messages: [...messages],
      calls: [...calls],
      ...(ending ? { ending } : {}),
      ...(detail === undefined ? {} : { detail }),
    }));
  }

  private async run(turn: Turn, options: SendOptions, emit: (event: TurnEvent) => void): Promise<LoopOutcome> {
    const { manifest, personChanges = () => 0, timer, tools } = this.options;
    const { silenceMs = this.limits.silenceMs } = options;
    const signal = options.signal ?? new AbortController().signal;
    const previousEnding = this.turns.filter((earlier) => earlier.sent).at(-1)?.ending;
    this.turns.push(turn);
    const changesAtStart = personChanges();

    let project: ProjectView;
    let catalog: CatalogView;
    try {
      signal.throwIfAborted();
      project = await tools.project(signal);
      catalog = await tools.catalog(signal);
    } catch (cause) {
      if (signal.aborted) return { ending: { kind: "stopped" } };
      const detail = cause instanceof Error ? cause.message : String(cause);
      return { ending: { kind: "failed", error: "tool-failed" }, detail };
    }

    turn.brain = project;
    const tiles = tileLines(catalogTilesInScope(catalog, CatalogScope.Environment));
    if (this.system === undefined) {
      this.system = systemPrompt(manifest, tiles);
      this.stated = tiles;
    }
    turn.messages.push(
      requestMessage({ request: turn.request, project, catalog, stated: this.stated, previousEnding })
    );
    this.stated = tiles;

    return runAgentLoop({
      transport: options.transport,
      tools,
      conversation: this.loopConversation(turn, this.system, tiles),
      limits: { ...this.limits, silenceMs },
      timer,
      signal,
      personTookOver: () => personChanges() !== changesAtStart,
      emit,
    });
  }

  /** The conversation as the loop of `turn` works on it, opening with `system`. */
  private loopConversation(turn: Turn, system: string, tiles: StatedTiles): LoopConversation {
    let prompt = system;
    return {
      nextRequest: () => ({
        turnId: mintDocumentId(this.rng),
        system: prompt,
        tools: offeredTools,
        messages: this.turns.filter((held) => held.sent).flatMap((held) => held.messages),
        effort: this.options.effort ?? defaultEffort,
      }),
      append: (message) => {
        turn.messages.push(message);
      },
      noteCall: (stopReason, usage) => {
        turn.calls.push({ stopReason, usage });
      },
      dropOldestTurns: () => {
        if (!this.dropOlderHalf(turn)) return false;
        prompt = systemPrompt(this.options.manifest, tiles);
        this.system = prompt;
        return true;
      },
    };
  }

  /**
   * Leave the older half of the turns before `running` out of later requests,
   * and give what the model wrote in the others new ids, because what stands
   * before it has changed. Returns `false` when there is no turn to leave out.
   */
  private dropOlderHalf(running: Turn): boolean {
    const earlier = this.turns.filter((held) => held.sent && held !== running);
    if (earlier.length === 0) return false;
    for (const oldest of earlier.slice(0, Math.ceil(earlier.length / 2))) oldest.sent = false;
    for (const kept of this.turns.filter((held) => held.sent)) {
      kept.messages = kept.messages.map((message) =>
        message.role === "assistant" ? { ...message, turnId: mintDocumentId(this.rng) } : message
      );
    }
    return true;
  }
}
