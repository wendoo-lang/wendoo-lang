# @wendoo/assistant-harness

The assistant that edits a brain on request, without the model behind it: the
agent loop, the system prompt, the conversation, and the events a turn reports.
It runs in a browser page and in Node, holds no credential, and knows no
vendor. A model provider implements the `ModelTransport` it calls.

## Running a turn

```ts
import { Conversation, createWorkspaceToolClient } from "@wendoo/assistant-harness";

const conversation = new Conversation({
  manifest, // the target's TargetManifest
  tools: createWorkspaceToolClient(() => workspace), // a bridge AuthoringWorkspace
  timer: (ms, callback) => {
    const id = setTimeout(callback, ms);
    return { cancel: () => clearTimeout(id) };
  },
  personChanges: () => activity.mutations(brainId),
});

const ending = await conversation.send(
  { kind: "text", text: "beep when the signal comes on" },
  { transport, signal: stop.signal, onEvent: (event) => show(event) }
);
```

Every turn resolves with a `TurnEnding`, failures included. Edits that landed
stay in the brain whatever the ending, each an entry of the editor's own undo
history. One conversation runs one turn at a time.

## Writing a transport

`ModelTransport.streamTurn` makes one streamed model call and yields what the
model writes. The rules that are easy to miss:

- **Reasoning.** A request names the turn it writes, `turnId`, and that turn
  stands under the same id in later requests. Keep the provider's own form of
  the turn under the id and send it back unchanged; for an id with nothing
  under it, render the message's blocks.
- **Failures.** Throw a `ProviderError` with the code that fits, and
  `retryAfterMs` when the provider names a time. The harness does the waiting
  and the retry.
- **Silence.** A call that yields nothing for the silence limit is abandoned.
  Yield `thinking` for every sign of life that produces nothing else. For a model
  that reads slowly, send the turn with a `silenceMs` of its own.
- **Two user messages in a row** are part of the contract. A provider that
  refuses them needs them joined.

## Testing

`@wendoo/assistant-harness/testing` holds `ScriptedTransport`, which plays
written model calls, and `ManualTimer`, a clock that moves when told to.

## License

MIT
