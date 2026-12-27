/**
 * The notices the harness adds to a running turn. Each opens with a bracketed
 * word the system prompt explains, and stands in a message of its own or beside
 * the tool results it follows.
 */

/** Says how many model calls the turn has left. */
export function budgetNotice(callsLeft: number, maxModelCalls: number): string {
  return (
    `[budget] ${callsLeft} of ${maxModelCalls} model calls remain in this turn. ` +
    "Finish the edit you are on, then write the final message."
  );
}

/** Answers a call of `tool` the model was cut off in the middle of writing. */
export function overflowNotice(tool: string): string {
  return `[overflow] The ${tool} call you were writing grew too long to finish and was dropped. Make the change in smaller calls.`;
}

/** Answers a model call that ended with neither a tool call nor a whole message. */
export function cutShortNotice(): string {
  return "[cut-short] Your last call ended without a tool call or a finished message. Think briefly, then take the next step.";
}

/** Answers a model call that was stopped for writing more than `maxToolCalls` tool calls. */
export function tooManyCallsNotice(maxToolCalls: number): string {
  return (
    `[cut-short] Your last answer held more than ${maxToolCalls} tool calls, so it was stopped and none of them ran. ` +
    "Send only the calls you need next, each of them once."
  );
}

/** Answers a call of `tool` that has failed `repeats` times with the same input. */
export function churnNotice(tool: string, repeats: number): string {
  return (
    `[repeat] The same ${tool} call, with the same input, has failed ${repeats} times. ` +
    "Do not send it again: change it, or write the final message with what you know."
  );
}
