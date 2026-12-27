import type { Trials } from "@wendoo/assistant-trials";
import { requestSets } from "./requests";
import { EcosimShelf } from "./starting-brains";

/** What ecosim tries its assistant on. */
export const ecosimTrials: Trials = {
  shelf: new EcosimShelf(),
  sets: requestSets,
  setsHelp: `first has one or more of each kind, harder aims at ways to go wrong, everyday at
complaints asked as questions, small asks, and which rule stands where, timing
at how long, how often and how many times`,
  firstTry: ["add-flee", "adjust-speed", "fix-never-eats", "explain-herbivore", "follow-up-faster"],
  approved: { anthropic: 50, openai: 20, huggingface: 10 },
};
