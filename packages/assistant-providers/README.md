# @wendoo/assistant-providers

The ways the Wendoo assistant reaches a model. The root entry defines what a
provider is, `ModelProvider`, and holds no vendor code. Each provider is an entry
of its own, so an app ships only the ones it imports.

| Entry | Holds |
| --- | --- |
| `@wendoo/assistant-providers` | the provider contract |
| `@wendoo/assistant-providers/anthropic` | Claude, with the person's own Anthropic key |
| `@wendoo/assistant-providers/openai` | OpenAI's model, with the person's own OpenAI key |
| `@wendoo/assistant-providers/local` | a model the person runs in LM Studio or Ollama |

A provider hands out transports for `@wendoo/assistant-harness`, which runs the
conversation. A key goes from the app to the provider and to the vendor's
address, and never to the harness.

## In a page

```ts
import { anthropicProvider } from "@wendoo/assistant-providers/anthropic";

const provider = anthropicProvider();
const connection = { kind: "key", key } as const; // what the person pasted

await provider.check(connection, signal); // rejects with a ProviderError; its code says whether the key itself was refused
const transport = provider.createTransport(connection);

await conversation.send({ kind: "text", text }, { transport });
```

A provider runs the assistant on one model, which it chooses. A server of the
person's own runs whichever they have installed.

Keep one transport for the whole of a conversation: it holds the model's
reasoning. The vendor's SDK is a large part of a page, so an app may prefer to
import a provider's entry when the assistant is first opened.

### A local model

```ts
import { localProvider } from "@wendoo/assistant-providers/local";

const provider = localProvider({ origin: location.origin, permissions: navigator.permissions });
const models = await provider.access.models("localhost:1234", token, signal); // loads none of them
const connection = { kind: "server", address: "localhost:1234", model: models[0].id } as const;
```

It speaks Anthropic's Messages API, as LM Studio and Ollama serve it, through the
same transport. The server is sent `accept`, `content-type` and, where there is a
token, `authorization`: Ollama refuses a page that sends any of Anthropic's own
headers. What is wrong with a server is told by the `fault` of a `ServerError`
where more is known than that it was unreachable.

## In Node

The same calls work with a key. To use the SDK's own credential lookup, or a
model other than the provider's, make the client and build the transport over it:

```ts
import { Anthropic, anthropicModelId, createAnthropicTransport } from "@wendoo/assistant-providers/anthropic";

const client = new Anthropic(); // ANTHROPIC_API_KEY, or an `ant auth login` profile
const transport = createAnthropicTransport({ client, modelId: anthropicModelId });
```

`@wendoo/assistant-providers/openai` has the same parts: `OpenAI`, `openaiModelId`
and `createOpenAITransport`, over a client that looks up `OPENAI_API_KEY`.

Import `Anthropic` and `OpenAI` from these entries, not from the SDKs. Failures are
recognized by an SDK's error classes, and a second installed copy has its own.

## License

MIT
