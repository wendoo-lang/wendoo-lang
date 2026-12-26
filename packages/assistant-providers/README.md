# @wendoo/assistant-providers

The ways the Wendoo assistant reaches a model. The root entry defines what a
provider is, `ModelProvider`, and holds no vendor code. Each provider is an entry
of its own, so an app ships only the ones it imports.

| Entry | Holds |
| --- | --- |
| `@wendoo/assistant-providers` | the provider contract |
| `@wendoo/assistant-providers/anthropic` | Claude, with the person's own Anthropic key |

A provider hands out transports for `@wendoo/assistant-harness`, which runs the
conversation. A key goes from the app to the provider and to the vendor's
address, and never to the harness.

## In a page

```ts
import { anthropicProvider } from "@wendoo/assistant-providers/anthropic";

const provider = anthropicProvider();
const connection = { kind: "key", key } as const; // what the person pasted

await provider.check(connection, signal); // rejects with a ProviderError
const transport = provider.createTransport(connection);

await conversation.send({ kind: "text", text }, { transport });
```

Each provider runs the assistant on one model, which it chooses.

Keep one transport for the whole of a conversation: it holds the model's
reasoning. The vendor's SDK is a large part of a page, so an app may prefer to
import a provider's entry when the assistant is first opened.

## In Node

The same calls work with a key. To use the SDK's own credential lookup, or a
model other than the provider's, make the client and build the transport over it:

```ts
import { Anthropic, anthropicModelId, createAnthropicTransport } from "@wendoo/assistant-providers/anthropic";

const client = new Anthropic(); // ANTHROPIC_API_KEY, or an `ant auth login` profile
const transport = createAnthropicTransport({ client, modelId: anthropicModelId });
```

Import `Anthropic` from this entry, not from the SDK. Failures are recognized by
the SDK's error classes, and a second installed copy of the SDK has its own.

## License

MIT
