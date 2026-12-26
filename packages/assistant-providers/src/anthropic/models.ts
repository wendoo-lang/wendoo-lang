import type { ModelChoice } from "../contract/model-provider.js";

/**
 * The Claude models offered, the recommended one first. Each takes adaptive
 * thinking and all five effort levels, which every request sends.
 */
export const anthropicModels: readonly ModelChoice[] = [
  { id: "claude-opus-5-6", displayName: "Claude Opus 5.6" },
  { id: "claude-sonnet-5-6", displayName: "Claude Sonnet 5.6" },
  { id: "claude-haiku-5-5", displayName: "Claude Haiku 5.5" },
];
