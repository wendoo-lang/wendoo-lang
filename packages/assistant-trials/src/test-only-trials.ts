/**
 * Trials over the bridge's fake target, for specs of whole invocations. The
 * target senses a signal and acts by emitting.
 */

import type { AuthoringWorkspace } from "@wendoo/assistant-bridge";
import { createAuthoringWorkspace } from "@wendoo/assistant-bridge";
import { createTargetAdapter, FakeActionKeys, FakeTileIds } from "@wendoo/assistant-bridge/testing";
import type { AllowedTrials } from "./allowance";
import type { BrainShelf } from "./trials";
import type { WrittenRule } from "./written-brain";
import { writeOnePage } from "./written-brain";

export const tile = {
  signal: `tile.sensor->${FakeActionKeys.Signal}`,
  emit: `tile.actuator->${FakeActionKeys.Emit}`,
  loudly: `tile.modifier->${FakeTileIds.Loudly}`,
} as const;

const brains: Readonly<Record<string, readonly WrittenRule[]>> = {
  quiet: [{ when: [tile.signal], do: [tile.emit] }],
  loud: [{ when: [tile.signal], do: [tile.emit, tile.loudly] }],
};

const shelf: BrainShelf = {
  target: createTargetAdapter(),
  open(name: string): AuthoringWorkspace {
    const draft = createAuthoringWorkspace(this.target, name);
    writeOnePage(draft, brains[name]!);
    return createAuthoringWorkspace(this.target, name, { brainJson: draft.brainDef.toJson() });
  },
};

export const trials: AllowedTrials = {
  shelf,
  sets: {
    first: [
      { name: "add", kind: "add", brain: "quiet", says: ["emit all the time too"], expect: { changes: true } },
      {
        name: "adjust",
        kind: "adjust",
        brain: "loud",
        says: ["not so loud"],
        expect: { changes: true, appear: [tile.emit], gone: [tile.loudly], atMostRules: 1, onlyRules: ["1"] },
      },
      { name: "adjust-held-back", kind: "adjust", brain: "quiet", heldBack: true, says: ["louder"] },
      { name: "explain", kind: "explain", brain: "quiet", says: ["what does it do?"], expect: { changes: false } },
    ],
    harder: [{ name: "add-harder", kind: "add", brain: "loud", says: ["emit twice when the signal is on"] }],
  },
  setsHelp: "first is small, harder is not",
  firstTry: ["add", "explain"],
  allowance: { anthropic: 50, openai: 20, huggingface: 10 },
};
