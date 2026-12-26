import { Conversation, createWorkspaceToolClient } from "@wendoo/assistant-harness";
import { runOnClaude } from "./claude-runs";
import { DryTransport } from "./estimate";
import type { Surroundings } from "./live-runs";
import { runLocal } from "./local-runs";
import type { RunnerOptions } from "./options";
import type { TrialRequest } from "./requests";
import { BrainShelf } from "./starting-brains";

/** Send `request` through a conversation that reaches no model. Returns the prompt bytes of each turn's first call. */
async function rehearse(request: TrialRequest, shelf: BrainShelf): Promise<readonly number[]> {
  const workspace = shelf.open(request.brain);
  const conversation = new Conversation({
    manifest: shelf.adapter.manifest(),
    tools: createWorkspaceToolClient(() => workspace),
    timer: () => ({ cancel: () => {} }),
  });
  const transport = new DryTransport();
  for (const text of request.says) {
    const ending = await conversation.send({ kind: "text", text }, { transport });
    if (ending.kind !== "finished") throw new Error(`"${request.name}" cannot be sent: ${JSON.stringify(ending)}`);
  }
  return transport.promptBytes;
}

/**
 * Carry out one invocation: check every request, and make the runs when
 * `options` asks for live ones. Throws, in words for the person, when it cannot
 * start.
 */
export async function runInvocation(options: RunnerOptions, around: Surroundings): Promise<void> {
  const { plans, requests } = options;
  const { print } = around;
  const shelf = new BrainShelf();
  const sizes = new Map<string, readonly number[]>();
  for (const request of requests) sizes.set(request.name, await rehearse(request, shelf));

  print(`${requests.length} requests, ${plans.length} runs:`);
  for (const { brain, heldBack, kind, name, says } of requests) {
    print(`  ${name} (${kind}${heldBack ? ", held back" : ""}), from ${brain}: ${says.join(" / ")}`);
  }

  if ("server" in options) await runLocal(options, shelf, around);
  else await runOnClaude(options, sizes, shelf, around);
}
