import type { ProjectView } from "@wendoo/assistant-bridge";
import { readProject } from "@wendoo/assistant-bridge";
import type {
  ModelEffort,
  ModelTransport,
  Timer,
  TranscriptCall,
  TranscriptTurn,
  TurnEnding,
} from "@wendoo/assistant-harness";
import { Conversation, createWorkspaceToolClient, refusalOf } from "@wendoo/assistant-harness";
import type { Check } from "./expectations";
import { checkExpectations } from "./expectations";
import type { CutOff } from "./metered-transport";
import type { CallReport } from "./model-access";
import type { TrialRequest } from "./requests";
import type { BrainShelf } from "./starting-brains";
import type { CallFacts, TimedCall } from "./timed-transport";

/** One run to make: a request on a model at an effort. */
export interface RunPlan {
  readonly request: TrialRequest;
  readonly model: string;
  readonly effort: ModelEffort;
  /** Counts from 1 through the repeats of the same request, model and effort. */
  readonly repeat: number;
}

/** The name of a run, which its files carry too: the model stands in it URL-encoded, since an id may hold a slash. */
export function runName({ effort, model, repeat, request }: RunPlan): string {
  return `${request.name}--${encodeURIComponent(model)}--${effort}--${repeat}`;
}

/** One tool call and what came of it. */
export interface ToolCallRecord {
  readonly tool: string;
  readonly input: unknown;
  /** Why the tool refused it. Absent for a call that was served. */
  readonly refused?: string;
}

/** What one model call wrote, or what the harness told the model between two. */
export type TurnStep =
  | {
      readonly kind: "model";
      /** Which of the turn's calls wrote it, counted from 0. A call that wrote nothing has no step. */
      readonly call: number;
      readonly reasoning?: string;
      readonly text?: string;
      readonly tools: readonly ToolCallRecord[];
    }
  | { readonly kind: "notice"; readonly text: string };

/** One completed model call. */
export interface CallRecord extends TranscriptCall, CallFacts {}

/** One turn of a run. */
export interface TurnRecord {
  readonly says: string;
  readonly ending: TurnEnding;
  /** The provider's or the tool client's words about a failure. */
  readonly detail?: string;
  readonly steps: readonly TurnStep[];
  readonly calls: readonly CallRecord[];
  /** The brain as the turn left it. */
  readonly after: ProjectView;
}

/** Everything recorded of one run. JSON-serializable, and without a credential. */
export interface RunRecord {
  readonly plan: RunPlan;
  readonly before: ProjectView;
  readonly turns: readonly TurnRecord[];
  /** Why the runner ended it, when it did: such a run says nothing about the model. */
  readonly cutOff?: CutOff;
  /** Which expectations held. Absent for a run that was cut off or that the provider failed. */
  readonly checks?: readonly Check[];
  /** Dollars. Absent for a run on a local server. */
  readonly cost?: number;
  /** The part of `cost` that stands for calls whose cost is not known, each at the most it could cost. */
  readonly estimatedCost?: number;
  /** What was said of each call a company took on and did not complete. Absent when there was none. */
  readonly brokenOff?: readonly CallReport[];
  readonly wallMs: number;
}

/** The transport of one run, which can end the run itself. */
export interface RunTransport extends ModelTransport {
  /** Set once it did not make a call. */
  readonly cutOff?: CutOff;
  /** Dollars counted so far. Absent where calls cost nothing. */
  readonly spent?: number;
  /** The part of `spent` that stands for calls whose cost is not known. */
  readonly estimated?: number;
}

/** What a run is made with. */
export interface RunMeans {
  readonly shelf: BrainShelf;
  readonly transport: RunTransport;
  /** The facts of each completed call, as the transport collects them. */
  readonly calls: readonly TimedCall[];
  /** What was said of the calls that did not complete, as the transport collects it. */
  readonly brokenOff: readonly CallReport[];
  /** Reasoning summaries by the turn id of the call that wrote them, as the transport collects them. */
  readonly reasoning: ReadonlyMap<string, string>;
  /** Milliseconds a call may go without a sign of life. Absent, the harness's own limit holds. */
  readonly silenceMs?: number;
}

const timer: Timer = (ms, callback) => {
  const handle = setTimeout(callback, ms);
  return { cancel: () => clearTimeout(handle) };
};

/** The steps of `turn` in order: each model call with the results of its tools, and each notice. `callIds` are the turn ids of its calls. */
function stepsOf(turn: TranscriptTurn, callIds: readonly string[], reasoning: ReadonlyMap<string, string>): TurnStep[] {
  const results = new Map(
    turn.messages.flatMap(({ role, content }) =>
      role === "user"
        ? content.flatMap((block) => (block.type === "tool_result" ? [[block.toolUseId, block] as const] : []))
        : []
    )
  );
  const steps: TurnStep[] = [];
  // The first message is the request, which the record holds already.
  for (const message of turn.messages.slice(1)) {
    const texts = message.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
    if (message.role === "user") {
      steps.push(...texts.map((text): TurnStep => ({ kind: "notice", text })));
      continue;
    }
    const tools = message.content.flatMap((block): ToolCallRecord[] => {
      if (block.type !== "tool_use") return [];
      const result = results.get(block.id);
      const refused = result && refusalOf(block.name, result);
      return [{ tool: block.name, input: block.input, ...(refused ? { refused } : {}) }];
    });
    const summary = reasoning.get(message.turnId);
    steps.push({
      kind: "model",
      call: callIds.indexOf(message.turnId),
      ...(summary ? { reasoning: summary } : {}),
      ...(texts.length > 0 ? { text: texts.join("") } : {}),
      tools,
    });
  }
  return steps;
}

/**
 * Send a request through a conversation over its starting brain, one turn per
 * thing the person says, and record what came of it. A turn that does not
 * finish is the last one.
 */
export async function runRequest(plan: RunPlan, means: RunMeans): Promise<RunRecord> {
  const { effort, request } = plan;
  const { brokenOff, calls, reasoning, shelf, silenceMs, transport } = means;
  const workspace = shelf.open(request.brain);
  const before = readProject(workspace);
  const conversation = new Conversation({
    manifest: shelf.target.manifest(),
    tools: createWorkspaceToolClient(() => workspace),
    timer,
    effort,
    ...(silenceMs === undefined ? {} : { limits: { silenceMs } }),
  });

  const turns: TurnRecord[] = [];
  let callsBefore = 0;
  const startedAt = performance.now();
  for (const says of request.says) {
    const ending = await conversation.send({ kind: "text", text: says }, { transport });
    const turn = conversation.transcript()[turns.length]!;
    const facts = calls.slice(callsBefore, callsBefore + turn.calls.length);
    turns.push({
      says,
      ending,
      ...(turn.detail === undefined ? {} : { detail: turn.detail }),
      steps: stepsOf(
        turn,
        facts.map(({ turnId }) => turnId),
        reasoning
      ),
      calls: turn.calls.map((call, index) => {
        const { turnId: _, ...known } = facts[index]!;
        return { ...call, ...known };
      }),
      after: readProject(workspace),
    });
    callsBefore += turn.calls.length;
    if (ending.kind !== "finished") break;
  }

  const { cutOff, estimated, spent } = transport;
  const judged = !cutOff && turns[turns.length - 1]!.ending.kind !== "failed";
  return {
    plan,
    before,
    turns,
    ...(cutOff ? { cutOff } : {}),
    ...(judged ? { checks: checkExpectations(request.expect ?? {}, before, readProject(workspace)) } : {}),
    ...(spent === undefined ? {} : { cost: spent, estimatedCost: estimated }),
    ...(brokenOff.length > 0 ? { brokenOff } : {}),
    wallMs: Math.round(performance.now() - startedAt),
  };
}
