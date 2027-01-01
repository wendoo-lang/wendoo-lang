---
title: Assistant
status: Draft
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-25
updated: 2026-12-26
---

# Assistant

The assistant edits a brain on request. A person says what they want changed;
the assistant shows that it is working, its edits appear on the same rules
canvas the person edits, and it finishes with one short message saying what it
did. It does not narrate along the way.

The assistant runs in the browser page. It reaches a model through a
**provider** the person chooses: with their own key, with a Hugging Face sign-in,
or with a model they run themselves, and later with a Wendoo account that holds
credit. ecosim is the first
app to carry it.

The sections up to "Hosted, in outline" are written to be built from. Hosted
is an outline. Near the end, "Standing of this document" lists what is decided
and what is still unverified, and "Open questions" what is still to settle.

## What the assistant promises

| Promise | What guarantees it |
| --- | --- |
| It makes only edits the editor accepts. | Every change goes through the bridge's `propose_edit`, which runs editor commands and takes back any edit that introduces a diagnostic the proposal policy rejects. There is no other write path. |
| Its edits are ordinary edits. | They run through the open editor's own `BrainCommandHistory`, marked `BrainEditOrigin.Tool`. Undo takes them back like any other entry. |
| The list of changes is true. | The panel builds the list from the outcomes of accepted `propose_edit` calls, never from the model's words. |
| It does not narrate its work. | The harness emits only the text of the model call that ends the turn. Text beside a tool call is never sent to the panel. |
| It visibly shows that it is working. | The panel's activity indicator stands from the turn's `started` event to its `ended` event, whatever arrives between them. |
| Stopping is safe. | An edit lands whole or not at all, so the document always rests at the last accepted edit. |
| The app works without it. | The assistant sits over the editor and nothing in the editor depends on it. |

A valid edit is not proof of a right one. The editor's checks show that a rule
is well formed, not that it does what the person meant. The final message
therefore says what changed and never claims that a behavior was tested or
works.

## Parts

```
app
  builds the provider list, mounts the panel, owns sign-in and Settings
  |
assistant-panel
  request box, activity indicator, result, setup screens
  |                         |
  |                       assistant-providers
  |                         the provider contract, one entry per provider
  |                         |
assistant-harness  <--------+
  the turn: loop, prompt, conversation, turn events, the transport contract
  |
assistant-bridge
  the tools: reads, suggestions, proposed edits

identity
  who is signed in; used by the app and by the providers that need a sign-in
```

Dependencies point down and along the arrow: the panel uses both the harness and
the providers, the providers use the harness for the transport contract, and the
harness uses neither. `identity` depends on none of them. The panel does not use
it: a provider passes on what the panel needs through `SessionAccess`.

| Package | Owns | Must not contain |
| --- | --- | --- |
| `assistant-harness` (new) | the loop, the system prompt, the conversation record, turn events, `ModelTransport` and the error codes a transport reports | a provider, a vendor SDK or address, a credential, React, a DOM or Node API |
| `assistant-providers` (new) | the `ModelProvider` contract, and each provider's access, guide, model and transport, each under its own package entry (`assistant-providers/anthropic`) | knowledge of brains, tools or panels |
| `identity` (new) | what an identity provider is, the app's current identity, and sign-in with Hugging Face; later, with a Wendoo account | knowledge of the assistant or of projects |
| `assistant-bridge` | the tools and their validation | a model, a prompt, a provider |
| `assistant-panel` | everything the person sees of the assistant, where the browser keeps a person's access, and how the panel stands from one opening of the editor to the next | a branch on a provider's id |
| `assistant-trials` (new, private) | the runner that tries written requests on a model, what it spends, and the page that holds a key for it | an app's requests, brains or allowed spending |

The harness is built for browsers and for Node, so an evaluation run drives
the same code a person does. One entry per provider means an app bundles only
the vendor code of the providers it lists.

## The bridge

### Target facts

The tools and prompt need three things of a target, which the bridge names
`TargetFacts`:

```ts
interface TargetFacts {
  /** Target name, the noun for what the person is programming, what the target provides. */
  manifest(): TargetManifest;
  /** The modules that carry the target's tiles. */
  modules(): readonly WendooModule[];
  /** Markdown keyed by tile id. */
  tileDocs(): ReadonlyMap<string, string>;
}
```

They do not need a way to run a world. `AuthoringWorkspace` therefore carries no
`TargetAdapter`. The manifest goes to the harness, tile docs reach the workspace as
`descriptions` and `assistantSections`, and catalogs come from the environment and
the document.

A target's facts are stated once, in a module of their own: `ecosimTargetFacts` in ecosim,
`microBitV2TargetFacts` in wodal, which owns the micro:bit's modules and tile pages.
The page, the trial runner and the rehearsal adapter all take them from there. The
page loads nothing of the rehearsal world, and a lint rule refuses the import.

`TargetAdapter` is the facts with a way to rehearse. Only `simulate` needs one, so it
is handed to the call that serves `simulate`, and without it such a call is refused.

### Tools

| Tool | In the assistant |
| --- | --- |
| `read_project`, `read_catalog`, `suggest_tiles` | offered |
| `propose_edit` | offered; the only one that changes the document |
| `compile` | offered |
| `read_libraries`, `offer_libraries` | offered |
| `simulate` | not offered |

Nothing the model reads tells it to rehearse: not the prompt, the tool
descriptions, or a tile's `assistant` docs section. When `simulate` leaves the
tool list, these change with it:

- the rehearsal line in the `assistant` section of 14 core shaper pages
  (`packages/core/src/docs/content/en/tiles/shaper-*.md`) and of ecosim's
  `see.md`; the text people read on those pages does not mention rehearsal;
- step 5 of `.github/instructions/brain.instructions.md`, which tells authors
  to write how to rehearse a shaper.

The rehearsal kit, the target adapters and the trace summarizer stay in the
repository as they are. Their future is a separate piece of work. The harness
reserves nothing for them.

## A turn

1. The person sends a request. The harness adds the brain as it stands
   (what `read_project` reports) to the request, so the model starts from the
   current document whatever the person did since the last turn. Each rule carries
   the number the editor shows for it and, when nested, the number of the rule it
   stands under.
2. The harness streams a model call. If it asks for tools, they run in order
   against the open brain and the results go back in the next call.
3. The first model call that asks for no tool ends the turn. Its text is the
   final message.

The system prompt holds the instructions and the target's tile catalog. It and
the tool list stay the same for a whole conversation, and messages are only added
at the end: the brain as it stands, its own tiles, and any change to the target's
tiles go in the newest request. A provider can then reuse its cache, and accept
back its own reasoning, which some models refuse once anything before it changed.

Every request carries these, so they are kept short: a tool says what a caller has to
know and leaves out what its schema or a refusal says.

### Limits

A turn is bounded by a maximum number of model calls. Within it the harness
recovers once from a tool call cut off mid-write and once from a call that
produced nothing, and ends a turn whose identical failing call keeps
repeating. A model call that goes silent is abandoned after a set
time and ends the turn as `unreachable`, as does an answer that breaks off.

One answer may hold at most 24 tool calls; a sound one holds a few. An answer that begins
another is stopped there, none of its calls run and nothing of it is kept, and it counts as
one that produced nothing.

### When the person edits during a turn

The person's edit wins. Before each tool call the harness checks the count of
changes the person has made to this brain (`PersonActivity.mutations`). If it
has moved since the turn began, the call does not run and the turn ends with
`person-took-over`. Edits already landed stay. The person's next request
starts from the brain as they left it.

A turn belongs to the open working copy. Closing the brain editor stops it, and
what it has done by then stays, a proposal still being applied included.

An app whose edits reach what it runs as they are made follows
`Assistant.isTurnRunning` and `Assistant.subscribe`, so that a turn's edits
reach it together at the turn's end. ecosim's rule is in
`docs/specs/live-brain-editor.md`, "The assistant".

### Turn events

The harness reports a turn as events, and the panel draws from nothing else.

```ts
type TurnEvent =
  | { readonly kind: "started" }
  /** What the turn is at now, sent when it changes. */
  | { readonly kind: "activity"; readonly activity: TurnActivity }
  /** One accepted proposal: the editor commands it ran, in order. */
  | { readonly kind: "landed"; readonly edits: readonly LandedCommand[] }
  | { readonly kind: "offered"; readonly coordinates: readonly string[] }
  | { readonly kind: "ended"; readonly ending: TurnEnding };

type TurnActivity =
  | "thinking"
  | "reading"
  | "editing"
  | "checking"
  /** Holding before the one retry of a rate-limited or overloaded call. */
  | "waiting-to-retry";

/** One editor command of an accepted proposal, with what it left behind. */
interface LandedCommand {
  readonly command: ProposeEditInput;
  readonly outcome: EditOutcome;
}

type TurnEnding =
  | { readonly kind: "finished"; readonly message: string }
  | { readonly kind: "stopped" }
  | { readonly kind: "person-took-over" }
  /** The turn ran out of model calls, kept repeating a failing call, or kept producing nothing usable. */
  | { readonly kind: "gave-up" }
  | { readonly kind: "failed"; readonly error: ProviderErrorCode | "tool-failed" };
```

`started` is emitted as the request is sent, before any model call, and every
turn that starts emits exactly one `ended`. An activity comes from what the
harness is doing, never from what the model wrote: a tool sets it by name, from
the moment the model begins writing the call until its result goes back, and
`thinking` covers everything between.

An `EditOutcome` does not say which command produced it, so `landed` pairs the
two. A proposal is a list of commands, and `commands[i]` pairs with `results[i]`,
since `BatchAccepted.results` holds one outcome per command in command order.
Both sides read a proposal through the tool's schema. The list is the only form a
model is offered; the schema also takes a command sent on its own, as a list of one.

`landed` is emitted from the return value of an accepted proposal, after its
commands are in the document. That is why the change list cannot name an edit
that did not happen. It is a record of the turn, not a live view: an edit the
person undoes afterwards stays listed.

### What it is tuned for

Small asks: a change of up to about four rules, such as adding a behavior,
adjusting one, or fixing one that misbehaves. The prompt, the effort and the
limits are chosen for these, and they are what a model is first judged on.

It can also write a whole brain. A larger ask is carried out in the same turn,
without a plan to approve and without being cut down to size. The four rules
describe where the assistant is at its best; they are not a limit it enforces or
mentions.

It makes the change that was asked for and leaves the rest of the brain alone. It
builds the fewest rules that do it, and nothing for a case the person did not bring up.
A rule that has to stand elsewhere is moved, not deleted and built again, so it keeps
its id, its links and a short undo.

A question about something going wrong is a request to fix it: "why does it never eat the
plants" gets the fix, with a word on what was wrong, in whatever language it is asked.
Anything else that is plainly wrong is mentioned and left alone. Any other question gets an
answer and no edit.

### The final message

Usually one to three sentences. It takes one of these forms:

- what changed;
- a question, when the assistant cannot choose without the person;
- what cannot be built with the tiles at hand, and the nearest thing that can;
- an answer, when the person asked about the brain.

Asked what a brain does, the assistant says what the thing does and when, grouped
by behavior and not recited rule by rule: one sentence for a simple brain, at most
four for a large one. It leaves out what the brain does not do, blank rules, and
details that do not matter to the behavior. It goes into a single rule when asked
about that rule. It does not warn about cases the person did not ask about, unless one
keeps the change from doing what was asked. Answers come from the rules as written, never from a claim about
what happened in a run.

**Voice.** Clear, plainly worded and direct, written for an adult who may be new
to this. No jargon where a common word serves, and no praise, exclamation, cute
phrasing or talking down.

| Asked | Reads like this | Not like this |
| --- | --- | --- |
| "make it run from carnivores" | "I added a rule: when it sees a carnivore, it moves away quickly." | "Yay! Now your little herbivore can zoom away from scary meat-eaters!" |
| "what does this do?" | "It wanders until it sees a plant, then moves to it and eats it. If a carnivore comes close, it flees instead." | "This brain contains four rules. Rule 1 has a WHEN side with a See sensor..." |

The message may point at tiles, rules and pages with the reference form the
panel draws as chips. Because the harness knows a call is the last one only
when it ends, the message appears whole and does not stream.

### When someone may be in danger

The assistant is not a listener, and it must not seem to be one. When a person's
own words suggest that they are in danger, are being hurt, or may hurt
themselves, the app answers, not the model.

- **The model only recognizes it.** It calls a tool that takes no input and
  writes no text. The harness ends the turn there, with an ending of its own.
- **The app shows a fixed message.** It says that this sounds serious and
  matters, that the assistant only works on brains and is not the right help,
  that the person should talk now to someone they trust, and that they should
  call their local emergency number if they are in danger, with a crisis line
  where the app has one for the person's country. It asks nothing and does not
  repeat what was written. It is written in advance and translated, never
  generated.
- **It does not become a conversation.** More of the same brings the same
  message.
- **The person is not shut out.** The request box stays open, and a request about
  the brain is carried out as usual.
- **It is not reported.** No usage event says that it happened.

A story about the thing being built, such as a creature that dies, is an ordinary
request. The model will miss some cases and misread others, so the requests a
model is judged on include some of each.

Until the app has the message, the system prompt tells the model to say the same
things itself.

### The conversation

The app keeps one conversation for each brain of each project, in memory, for the life of
the page, and drops a person's conversations when they sign out. It holds requests,
tool calls with their results, final messages, and the text the model wrote
beside tool calls. That last kind is never drawn; the panel's diagnostic export
includes it, so an odd turn can be studied. Some models, the current Claude ones
among them, send that text as reasoning, which arrives empty unless a transport
asks for summaries. A credential is never part of the
record, because the harness never holds one.

## Providers

### The contract

The contract has two halves. The harness defines what it calls, `ModelTransport`
and `ProviderErrorCode`, and works with nothing else. `assistant-providers`
defines what the panel and the app work with, beside the providers themselves:

```ts
/** One way to reach a model. */
interface ModelProvider {
  readonly id: string;
  readonly displayName: string;
  readonly guide: ProviderGuide;
  readonly access: KeyAccess | SessionAccess | ServerAccess;
  /** Longest silence of a model call before it is given up, where the harness's own limit is too short. */
  readonly silenceMs?: number;
  /** Make one small real request. Rejects with a ProviderError. */
  check(connection: ProviderConnection, signal: AbortSignal): Promise<void>;
  /** A transport for one conversation. It holds the reasoning of the turns it wrote. */
  createTransport(connection: ProviderConnection): ModelTransport;
}

/** The person pastes a key. */
interface KeyAccess {
  readonly kind: "key";
  /** Catches an obvious mis-paste before any request is made. */
  looksValid(key: string): boolean;
}

/** Access comes from a sign-in the app holds and shares. */
interface SessionAccess {
  readonly kind: "session";
  /** Whether the sign-in can serve the assistant now, and what is missing if not. */
  state(): "ready" | "signed-out" | "expired" | "needs-permission";
  /** Sign in, or ask for the missing permission. Call it directly from a click. `signal` ends the wait. */
  request(signal: AbortSignal): Promise<SignInResult>;
  /** Whether to show a sign-in as under way, as `IdentityProvider` has it. */
  isWaiting(): boolean;
  /** The "stay signed in" setting; absent where the person is not offered it. */
  readonly staySignedIn?: StaySignedIn;
  subscribe(listener: () => void): () => void;
}

/** The person runs the model, on this computer or on another of their network. */
interface ServerAccess {
  readonly kind: "server";
  /** Addresses to offer, for example LM Studio's and Ollama's on this computer. */
  readonly suggestedAddresses: readonly { readonly name: string; readonly address: string }[];
  /** What the server has. Rejects with a ProviderError when it cannot be asked. */
  models(address: string, token: string | undefined, signal: AbortSignal): Promise<readonly ServedModel[]>;
}

/** One model of the person's server. */
interface ServedModel {
  readonly id: string;
  /** Whether it can call tools; absent where the server does not say. */
  readonly callsTools?: boolean;
  /** Tokens of context it is loaded with; absent where the server does not say. */
  readonly contextLength?: number;
  /** Most tokens of context it can be loaded with; absent where the server does not say. */
  readonly maxContextLength?: number;
}

/** An `unreachable` failure of a server whose cause is known. */
class ServerError extends ProviderError {
  readonly fault: "not-an-address" | "permission-denied" | "not-a-model-server" | "model-missing" | "model-failed";
}

/** What a transport reaches its model with. The harness never receives one. */
type ProviderConnection =
  | { readonly kind: "key"; readonly key: string }
  | { readonly kind: "session" }
  | { readonly kind: "server"; readonly address: string; readonly model: string; readonly token?: string };

/** How a person gets access, written by the provider and drawn by the app. */
interface ProviderGuide {
  /** Markdown, keyed by locale. */
  readonly body: Readonly<Record<string, string>>;
  /** What to check when the provider cannot be reached, where that is the person's to fix. Markdown, keyed by locale. */
  readonly unreachable?: Readonly<Record<string, string>>;
  readonly links: readonly {
    readonly purpose: "get-access" | "billing" | "revoke";
    readonly url: string;
  }[];
}
```

Each provider uses one model, which we choose and tune the assistant to. The
person picks a provider and never a model. The one exception is a server of their
own, where the model is whichever they have installed.

`ModelTransport` is the seam the loop calls: one streamed model turn per call,
given a system prompt, tool definitions, messages and an effort level, and
yielding text, tool calls, and one end event with a stop reason and token
counts. Everything a vendor does its own way -- cache markers, replaying a
model's reasoning, effort names, stop reasons -- stays inside the transport.

The harness is given a transport, not a connection. That is what keeps a key
out of prompts, records and exports: the code that builds them cannot reach
it.

A session provider's transport asks its session for a token at the start of each
model call. The session renews one that is about to expire, so a long turn carries on.

### The first providers

| Provider | Access | Transport | Set by the app |
| --- | --- | --- | --- |
| Anthropic | key | Anthropic Messages | -- |
| OpenAI | key | OpenAI Responses | -- |
| Hugging Face | session (`HuggingFaceSession` of `identity`) | Chat Completions, `https://router.huggingface.co/v1` | the session |
| Local model | server | Anthropic Messages, as LM Studio and Ollama serve it | -- |

Anthropic's model is Claude Sonnet. The prompt, the effort and the limits are
tuned on it. OpenAI's is GPT-6.2 Sol, at the same effort. In the runs described in "Order
of work" it did about as well as Claude Sonnet, at about two thirds of the cost and
slightly faster. GPT-6.1 Terra costs a little over half as much and is right on small edits, but
asks or declines where Sol acts. GPT-6 Luna costs about a seventh, and too often leaves a
brain that does not do what was asked.

Hugging Face's is Kimi-K3.1-Pro, at the effort it calls high. In such runs every turn
finished, nearly every edit was accepted, and its messages were short and plain. It costs
about what Claude Sonnet does and takes a little longer. GLM-5.4 also gets most
requests right, but has more edits refused and writes longer messages with tile ids in them.
DeepSeek-V4.1-Flash costs a tenth as much and is right on small edits, but not on harder
ones.

Each is its own entry of `assistant-providers`. Hosted joins them later, as
"Hosted, in outline" describes; until then it has no row.

Hugging Face's model list marks which models support tools (`supports_tools`
per serving provider); its model has to be one of those.

### OpenAI

The transport uses OpenAI's Responses interface, since its chat completions take no
tools on current models that reason. It is stateless: OpenAI is asked to store nothing,
and each call sends the whole conversation, with the model's reasoning sealed as OpenAI
returned it.

- The system prompt is the first message of the input. OpenAI places its
  `instructions` field after the input, where it is never cached.
- Tool schemas are sent as not strict, or OpenAI would make their optional fields
  required.
- What the model says of its work while it works comes marked as commentary. It is
  kept for the conversation and never shown, unless the turn says nothing else.
- OpenAI documents no sign of life while a model reasons, so the provider sets a longer
  `silenceMs` than the harness's own.
- A page cannot read how long OpenAI asks it to wait, so the harness's own wait holds.

OpenAI's advice on key safety is to keep keys out of browsers, and it makes no exception
for a person's own. The guide therefore asks for a key made for this alone, with an
expiry date and a monthly hard limit.

### Hugging Face as a provider

Hugging Face sends a request on to one of the companies that serve the model, and bills the
person's Hugging Face account. It is reached through its router, with the token of the
person's sign-in, asked for at the start of each model call.

- **Who serves it.** Companies we name, in order: Fireworks, Baseten, Parasail, DeepInfra.
  Each was tried with the model, and says that it does not keep what it is sent. Left to
  choose, the router may pick any company, a request cannot narrow its choice, and the same
  model does much worse at some of them. A call names one company, as a suffix of the model's id.
- **When a company cannot serve.** The router does not replace a company that is named, so the
  transport tries the next one, within the call. It does so for a failure of the company's own,
  such as being overloaded, and only while the model has written nothing yet. A conversation
  stays with the company that last answered, whose cache holds it.
- **What is replayed.** The model's reasoning goes back as the router returned it, for the
  length of the conversation, as models that reason between tool calls need.
- **The effort** is given in the names the chosen model knows.
- **Failures.** No credit is `out-of-credit`. A sign-in that cannot be renewed, or a token
  that is refused, is `credential-rejected`. A failure can also arrive inside an answer that
  began well.
- **Credit.** A free account has none included, and its owner has to buy some first; a PRO
  account has a small amount each month. The guide says so before the person signs in.

### A local model

For people who run a model themselves, and for clubs with a machine of their own. The
server is LM Studio or Ollama, on this computer or on another of the network.
Nothing is paid, and requests go nowhere else, so a model that Ollama passes on to its
cloud is not offered.

**What the person sets:** the address, a token where the server requires one, and
the model. The models are read from the server. One that is known not to call tools
is not offered, and one loaded with too little context is offered with what to change.

**What they set in their server,** which the guide explains for LM Studio and for
Ollama: that this app's address may call it (Enable CORS, `OLLAMA_ORIGINS`), a context
of at least 48,000 tokens, and for another computer that it serves the network, with
a token. No request of ours can set the context.

**What the browser adds.** Chrome asks the person for permission before a page
reaches this computer or the network, and answers what was decided under the
permission names `loopback-network` and `local-network`. A refusal there is said as
such. Safari is reported to block the request from an https page. Otherwise a page
cannot tell a server that is not running from one that does not allow it, so
`unreachable` shows the provider's own list of things to check.

**What we say of quality.** It depends on the model, and small ones make mistakes or
do not finish. The setup says so before the person connects. The prompt is not tuned
to a local model.

A machine at home is silent while it reads a long prompt, so the provider sets a
longer `silenceMs` than the harness's own.

### Failures

A transport maps every vendor failure to one of these codes. The panel words
them; the vendor's own text goes to the diagnostic export only.

| Code | What the harness does | What the person can do |
| --- | --- | --- |
| `credential-rejected` | ends the turn | reconnect |
| `model-unavailable`: the account may not use the model, by its plan, its region or a missing verification, or the model is gone | ends the turn | check the account at the provider, or use another provider |
| `out-of-credit` | ends the turn | follow the guide's billing link |
| `rate-limited`, `overloaded` | reports `waiting-to-retry`, waits and retries once, then ends the turn | try again |
| `unreachable` | ends the turn | try again |
| `context-full` | drops the older half of the turns, and the reasoning kept for the rest, and tries once more, then ends the turn | start a new conversation |
| `refused` | ends the turn | reword the request |

A failed turn puts the request back in the box, so nothing is typed twice, and
leaves landed edits in place. When the person has typed something else by then,
the box is theirs, and the turn's line offers to ask again instead, unless asking
the same thing again cannot go better, as with `refused` and `context-full`.

### Where a key is kept

- A pasted key is kept in the browser's storage for the app's origin until the
  person removes it. A visible "Remember on this device" switch, on by default,
  turns that off; the key then lasts until the tab closes.
- Keys live under a storage entry of their own, apart from `AppSettings`, so
  code that reads or resets app settings never handles one.
- A key goes only to its provider's own address. It is never logged, sent as a
  usage event, or exported.
- Removing a key deletes this device's copy, and every open tab of the app forgets
  it at once: running turns stop, with what landed kept, and the panel offers
  the choice of a provider. That holds for a key a tab kept only for itself too. The screen links to
  the provider's page for revoking the key itself.
- A remembered key given or replaced in one tab serves the others, without a
  reload, from their next turn. A tab that holds a key only for itself keeps
  using its own.

#### Whose a key is

- A key given while someone is signed in is **theirs**. It is used only while they are the
  app's identity, goes out of use when they sign out, and is there again when they sign in.
  An expired sign-in is not a sign-out.
- A key given while nobody is signed in is **shared**: it belongs to the browser and serves
  everyone who uses the app there, signed in or not. Signing in neither moves nor clears it,
  since nobody can tell whose it was.
- Where a person has a key of their own for a provider, it is used in place of the shared
  one, which stays as it is.
- A signed-in person sees which are shared: the list and the provider's view say so.
  Removing a shared key removes it for everyone, and the view says that too. Pasting a key
  over a shared one gives the person their own and leaves the shared one.
- Removing their own key leaves the shared one ready, but not in use, since it is someone's
  money.
- With nobody signed in, in an app that has a sign-in, the setup says that anyone who uses
  this browser can use the key, and that signing in first keeps it to them.
- A person's key is kept under an entry that carries their provider id and user id. That
  keeps people out of each other's way; it does not protect a key from someone who opens the
  browser's own tools.

The same holds for the connection to a server of the person's own. Which provider is in use
is kept in the same way: each person has their own choice, and the browser has one for when
nobody is signed in. Until a person first chooses, the browser's choice counts for them. A
provider reached with a sign-in that is chosen where the browser never had a choice becomes
the browser's too, so that signed out it is still there, asking for the sign-in.

Any script that runs in the page can read a stored key. Library code is not
such a script: it runs as Wendoo bytecode in the VM. Markdown from libraries is
drawn in the page, so its renderer must not pass raw HTML through.

### Testing and running without a page

| Piece | Where it comes from | What it is for |
| --- | --- | --- |
| Scripted transport | `assistant-harness/testing` | plays written model turns, so a turn runs against a real brain with no model |
| Fake provider | `assistant-providers/testing` | puts the panel in any state: ready, signed out, needs permission, out of credit, slow |
| Fake identity | `identity/testing` | signed in, signed out, expired, cancelled, or a different person |
| `fetch`, clock and timer | passed in to each real transport | feeds a transport prepared responses, and runs waits and retries without waiting |

The harness needs a workspace, a transport and a request, so it runs in Node as
it does in a page. There, a key provider needs a key, and Hugging Face a token
from a session object the caller supplies. The identity code takes its popup,
storage, clock, `fetch` and cross-tab channel from outside, so its logic runs in
Node too. A real sign-in needs a person and a browser.

The workspace comes from the bridge's `createAuthoringWorkspace`, which builds an
environment, a brain and a command history with no page. It takes the modules and
tile docs of a target's `TargetFacts`, and an optional brain to open.

## Identity

The sign-in belongs to the app. The assistant is one of the things that use it.
All of it is in the package `identity`.

```ts
/** One way to sign in to the app. */
interface IdentityProvider {
  /** Stable id, for example "huggingface". */
  readonly id: string;
  readonly displayName: string;
  /** The address of the provider's own site, where a browser can still be signed in after `signOut`. */
  readonly website: string;
  /** Who is signed in here. Stays through an expired credential, until sign-out. */
  profile(): Profile | undefined;
  /** Sign in with a popup. Call it directly from a click. `signal` ends the wait for its answer. */
  signIn(signal: AbortSignal): Promise<SignInResult>;
  /**
   * Whether to show a sign-in as under way. False once the person seems to have left its
   * popup, though it can still be finished there.
   */
  isWaiting(): boolean;
  signOut(): Promise<void>;
  /** Called when anything this provider reports changes. */
  subscribe(listener: () => void): () => void;
}

interface Profile {
  /** The id of the provider that signed the person in. */
  readonly providerId: string;
  /** The provider's permanent id for the person. Names can change; this does not. */
  readonly userId: string;
  readonly name: string;
  readonly pictureUrl?: string;
}

/** `cancelled` when the person refused, ended the wait, or began another sign-in. */
type SignInResult = "signed-in" | "cancelled" | "failed";

/** Who the app shows as signed in: one person, or nobody. */
interface CurrentIdentity {
  profile(): Profile | undefined;
  /** Sign in with `provider` and make it the identity. */
  signInWith(provider: IdentityProvider, signal: AbortSignal): Promise<SignInResult>;
  /** Sign out of every provider. */
  signOut(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

interface StaySignedIn {
  isOn(): boolean;
  set(on: boolean): void;
}
```

### The current identity

The app builds one `CurrentIdentity` over its identity providers. The profile
chip and the person's projects follow it, and nothing else sets it. Two rules
decide it:

- When nobody is the identity and a provider gains a profile, that provider
  becomes the identity.
- When the identity's provider loses its profile, nobody is.

| Where the person signs in | Identity before | Identity after |
| --- | --- | --- |
| the chip | none | the provider chosen there |
| the panel | none | the provider signed in there |
| the panel | another provider | unchanged; the sign-in serves the assistant only |

So the panel asks its provider for access and need not know about identity.
Which provider is the identity is remembered where that provider keeps its
profile.

**Signing out** from the chip signs out of every provider, a Hugging Face sign-in
used only for the assistant included. Otherwise the next person at the computer
would spend its credit.

**Other tabs.** A provider that signs out posts its id and the person's id on a
broadcast channel. The same provider in another tab, holding the same person,
drops its profile, and the second rule does the rest.

**A different person.** Signing in again after an expiry can bring back someone
else. The identity's profile then changes from one person to another, and the app
treats that as the first signing out and the second signing in.

### Hugging Face

`identity/hugging-face` signs in directly from the browser.

```ts
interface HuggingFaceSession extends IdentityProvider {
  /** Whether a token can be had without the person. */
  state(): "signed-out" | "signed-in" | "expired";
  /** Scopes the sign-in was granted. */
  scopes(): readonly string[];
  /**
   * A token that is good for a while yet, renewed first when it is not. Undefined
   * when signed out or expired. Rejects when Hugging Face cannot be reached.
   */
  token(): Promise<HuggingFaceToken | undefined>;
  /** Ask for scopes the current sign-in lacks, or sign in with them. Call it directly from a click. */
  request(scopes: readonly string[], signal: AbortSignal): Promise<SignInResult>;
  readonly staySignedIn: StaySignedIn;
}

interface HuggingFaceToken {
  readonly accessToken: string;
  /** Milliseconds since the Unix epoch. */
  readonly expiresAt: number;
  readonly scopes: readonly string[];
}
```

The app creates one session and passes the same object to its `CurrentIdentity`
and to `huggingFaceProvider({ session })`, so the chip and the assistant cannot
disagree. An app whose own sign-in is Hugging Face gets a ready assistant with no
second sign-in, provided its sign-in asked for the scope below.

- **No server.** The app is registered with Hugging Face as a public app and uses the
  authorization-code flow with PKCE. The client id is not a secret and ships in the page.
- **Always a popup.** Sign-in can happen while a brain is open, and a full-page
  redirect would discard unsaved work. The popup opens directly from the click,
  since browsers may block it otherwise.
- **The answer comes over a broadcast channel.** Hugging Face's pages cut the popup off
  from the page that opened it: the popup has no `window.opener`, and `popup.closed`
  reads true at once. It returns to a small page of the app's own, `sign-in.html`, which
  posts the answer and closes. The answer is taken only with the `state` of the sign-in
  that waits, and the id token's `nonce` has to match.
- **A closed popup cannot be seen.** While a sign-in waits, what started it says so and
  offers Cancel. When the page gets the focus back and no answer follows within a moment,
  the popup was most likely closed, so the waiting is no longer shown. The attempt still
  counts: finishing in a popup that is open after all signs the person in. Starting again
  replaces the attempt before. Nothing else in the app is held up.
- **One set of scopes.** The app creates the session with `openid`, `profile` and
  `inference-api`, and `signIn` asks for all of them, so signing in from the chip
  leaves the assistant ready.
- **Renewing.** A token lasts eight hours and comes with a refresh token, which works from
  the page without a secret and is replaced each time it is used. The session renews when
  a token is asked for and little time is left, so nothing runs on a timer. Tabs that share
  a remembered sign-in renew one at a time, and a tab that finds it already renewed takes
  that.
- **Expiry.** A sign-in has expired when Hugging Face refuses to renew it: `state()` says so
  and `profile()` stays. A turn that meets it ends as `credential-rejected`, with landed
  edits kept and the request returned to the box. The person's projects stay open, and only
  the assistant asks for a new sign-in. A network failure is not expiry.
- **Signing out** forgets the sign-in here and revokes it at Hugging Face, without waiting
  for the answer. The browser stays signed in at huggingface.co, and the app keeps its
  approval there. The app cannot end either, so the notice of a sign-out says that the browser
  is still signed in to Hugging Face, for whoever shares the computer, with a link there.
- **Whose account.** Left alone, Hugging Face would pass the next person straight through as
  the last one. So a sign-in asks it to show its approval screen (`prompt=consent`), however
  the last one ended: by signing out, or with a tab that was closed. The one exception is a
  sign-in that has expired here. The app still shows whose it was, and signing in again is
  the same person coming back.
- **Remembering.** With "stay signed in" off, the sign-in is kept in
  `sessionStorage` and lasts until the tab closes. On, it is kept in
  `localStorage` until the person signs out. Changing the setting while signed in moves
  the sign-in to the other store. An app may instead fix the setting and show no switch.

In ecosim a "Stay signed in on this device" switch stands beside the Hugging
Face sign-in in both the chip's menu and the providers dialog, off by default.
Both switches read and write the session's one setting, so they always agree.

Hugging Face is the only identity provider until hosted arrives. The rules for
more than one are here because the package and the panel are built to them.

## Identity and assistant access

These are two separate facts:

- the **identity** is who the app shows as signed in, its `CurrentIdentity`;
- the **assistant connection** is the provider the assistant uses,
  and so who pays.

Signing in is never required to use the app. The identity also decides which
projects the person sees; `docs/specs/profile-workspaces.md` is the design for
that.

| What happens | Identity | Assistant | Projects |
| --- | --- | --- | --- |
| Signs in with Hugging Face, no provider chosen before | Hugging Face | Hugging Face | theirs; an open project is duplicated into them |
| Signs in with Hugging Face while using a shared key | Hugging Face | unchanged, unless they chose another provider before, or signed in from the panel to use Hugging Face | theirs; an open project is duplicated into them |
| Hugging Face refuses to renew the sign-in | unchanged | asks for a new sign-in | unchanged |
| Signs out | none | a running turn stops; landed edits stay; conversations and what is typed go; their own keys go out of use, shared ones stay | the shared ones on this computer |
| Refuses in the popup, or cancels the wait | unchanged | unchanged; the request stays in the box | unchanged |

With Hugging Face in use, a request sent while signed out, or once the sign-in has
expired, is held. If the person signs in from the panel, the open project is duplicated into
their own projects, the brain editor stays open on theirs, and the request is sent. Anything else that ends
the wait puts it back in the box: signing in from the chip, which did not ask to spend
anything, cancelling, or choosing another provider. Signed out, Hugging Face stays the
provider in use until another is chosen or connected.

The first time the assistant uses a person's Hugging Face sign-in, the panel says once
that it spends their Hugging Face credit.

## The panel

The panel is a request box with results above it.

**The request box** is one rounded outline around the text and a round button at its end: an
arrow up that sends, or Stop in its place while a turn runs. It is one line high and grows with
what is typed to four lines, and then scrolls. Enter sends, and Shift+Enter makes a line.

| State | What stands in the panel |
| --- | --- |
| No provider in use | what is needed, and a button that opens the providers dialog |
| Ready | the box, and earlier requests with their results |
| Working | the request, the activity indicator, Stop |
| Finished | the final message, then the change list, folded |
| Ended otherwise | one line saying why, what the person can do, then the change list |

With a provider in use, the brain editor opens with the panel open, where the window has
room for it and the rules; where it has not, the editor opens on the rules. With no
provider in use it opens with the panel closed. Once the person has opened or closed the panel for a brain, it
stands as they left it whenever that brain is opened again while the app runs. An app that
turns the open editor from one brain to another leaves the panel as it is. This is
decided as the editor opens: choosing or removing a provider later neither opens nor
closes the panel. A panel that opens by itself leaves the keyboard with the editor.

### Where the panel stands

| Window | The open panel stands |
| --- | --- |
| at least 1024 px wide | beside the rules |
| narrower, at least 600 px high: a tablet and most phones held upright | below the rules, in the split |
| any other: a small phone, a phone held sideways, a low window | in the rules' place |

600 px is the height from which both parts serve: the rules keep one whole rule, and the
conversation a few lines above the request box. The window decides, or the area an app
gives the editor in its place. Neither the device nor the on-screen keyboard does.

An app can stand the panel outside the editor instead, as ecosim does in all but its small
windows ("In ecosim"), and the micro:bit app always ("In the micro:bit app"). In ecosim the panel
is open there while it is in sight. The rest of this section
holds for a panel in the editor.

**In the split** the panel's title row is a divider the person moves, and stands in place of the
panel's own header: it has the panel's name, the switcher, New conversation, Copy, and a button
that closes the panel. The dial and an on-screen keyboard take room from the split for as long as
they need it. All of it is described in `docs/specs/live-brain-editor.md`, "The split".

**In the rules' place** the editor shows either the assistant or the rules:

- The panel's button in the editor's header switches, and while the assistant is shown
  it is the way back to the rules, in its glyph and its name. Undo, Redo, the pages and
  the menu stay beside it.
- The rules keep their page, zoom and scroll position, out of reach of Tab, the keys and
  a screen reader. Showing the assistant closes the tile picker and lets a marked rule
  go, keeping its steps.
- Choosing a page shows the rules, and so does tapping a rule or a page the assistant
  names, which is then brought into view.
- A turn goes on whichever is shown. An edit does not switch to the rules by itself. It
  brings its rule into view out of sight, so the rules come back at the last one.

**A window that changes** while the editor is open, as a phone or a tablet is turned or a
window resized:

- Where it loses the room for both, the one the keyboard is in stays in sight, and the
  rules where it is in neither.
- Between windows without room for both, nothing changes. The split has room for both.
- Where it gains the room, both are in sight if the panel is open, by the person or by
  default.
- None of this counts as the person opening or closing the panel, so none of it is
  remembered.

**The keyboard.** What the person does in the panel or to open it may end with the keyboard
in the request box: opening it, a new conversation, taking a waiting request back, a
provider set up or its dialog closed. After a mouse or a key it goes to the box. After a
touch it goes to the panel, since only a tap on the box itself is to raise an on-screen
keyboard; a request taken back stands in the box, ready to be tapped. The press decides,
not the device. As the rules come back the keyboard stays on the button, or goes to the
page's selected cell.

**Typing in little room.** Where the panel stands in the rules' place and the editor is
low (`docs/specs/dial-picker.md`, "Low spaces"), its header and footer are put away while
the box holds the keyboard, and return when it is let go. In the split they are put away while
an on-screen keyboard is up for the box, whatever the height, and the panel has all that is left.
In a panel less than 240 px high,
wherever it stands, the box grows to no more than two lines, and the panel's own header
is put away with the editor's while the box holds the keyboard.

The conversation in ecosim's small windows, with the split at half, without an on-screen keyboard
and with one of the height given:

| Window | The panel stands | Conversation | Typing |
| --- | --- | --- | --- |
| 320 x 568 | in the rules' place | 354 px | |
| 320 x 640 | in the split | 165 px | 271 px (250 px) |
| 390 x 664 | in the split | 177 px | 245 px (300 px) |
| 390 x 844 | in the split | 261 px | |
| 844 x 390 | in the rules' place | 176 px | |

Each line typed after the first takes about 21 px of it.

### The activity indicator

An animated mark with a short label beside it. It appears on `started` and goes
on `ended`; `activity` events only change its label. It therefore stands before
the first model event, between tool calls and through a retry wait, and there
is no moment in a turn with nothing moving.

| Activity | Set by | Label |
| --- | --- | --- |
| `thinking` | the start of a turn; anything not below | thinking |
| `reading` | `read_project`, `read_catalog`, `read_libraries`, `suggest_tiles`, `offer_libraries` | reading |
| `editing` | `propose_edit` | editing |
| `checking` | `compile` | checking |
| `waiting-to-retry` | a rate-limited or overloaded call | the service is busy, trying again |

- The labels are the panel's own words. No text from the model reaches the
  indicator.
- It is the panel's existing three-dot presence mark, standing at the live edge
  of the running turn.
- The dots are hidden from assistive technology. The label is mirrored into one
  polite live region that stays mounted and is written only when the label
  differs from the last one it held, so a run of edits is announced once.
- A request held while the person signs in has not started a turn, so sign-in
  stands in the panel then, not the indicator.

### Results

- The change list is headed by how many rules were added, changed and removed. It
  has one row per rule, drawn as the turn left it, and one per page added or
  removed. It is worked out from the turn's `LandedCommand`s and shows their net
  effect: a rule the turn added and removed again is not in it. A blank rule counts
  as none, so filling one in adds a rule. Tapping a row brings a rule that still
  stands into view.
- As an edit lands, its rule is brought into view, and across to the tiles it
  placed or the gap it left, unless the person is working on the rules at that
  moment (`PersonActivity.isInteracting`). For a rule it removed, the rule next to
  that place is shown.
- A request sent during a turn waits for it to end. The person can take it
  back or have it sent at once, which stops the current turn.
- Libraries the assistant offers stand as cards after the final message. Adding
  one starts a turn that carries on with it.

### A new conversation

A control in the panel's header starts one for the brain that is open. It stops a
running turn, drops requests that wait, and clears what the panel shows. The brain
and what is typed in the box are not touched, and nothing is asked. The line of a turn that ended because the
conversation grew too long offers the same, with the request kept in the box.

### Providers: choosing, switching, setting up

Each provider keeps its own access, so several can stand ready at once. One of them
is in use. Access is deleted only by the person, for the provider they remove it from.

**The providers dialog** is the one place where access is given, changed and
removed. It is a modal of its own. It opens over the brain editor from the panel,
over Settings from its Assistant row, and over the home screen from the words "AI
assistant" in its text. Closing it returns to what stood under it,
as it was left. What is done in it takes effect at once.

Its list has three groups, each shown only when it holds something:

| Group | Holds | A row offers |
| --- | --- | --- |
| Ready to use | providers with access | selecting it, which puts it in use; Manage |
| Needs attention | a sign-in that has expired, a key that was refused, a server that did not answer when last asked | the way to fix it |
| Add another | the rest | Set up |

- Every row says who pays: the provider's account, the credit left, or no charge.
- A provider that is not built, or that this app does not offer, has no row.
- Opening the list contacts no provider: rows show what was last known. Asking a local
  server can make the browser ask the person for permission, which looking at a list
  must not do.
- Manage and Set up open the provider's own view in the dialog, with a way back.

| Access | Its view offers |
| --- | --- |
| key | replace or remove the key |
| server | change the address, token or model, test the connection, remove |
| session | stop using it for the assistant, which leaves the person signed in. Signing out stands apart, and says so when it is also the app's sign-in |

**The switcher** stands in the panel's header and names the provider in use. Its menu
lists the ready ones, and "Manage providers", which opens the dialog. With no other
one ready it opens the dialog directly.

**Switching.**

- A switch takes effect from the next turn. A running turn finishes where it began,
  and the conversation carries on: the messages go along, the reasoning of the
  provider before does not.
- The choice is kept on the device, for the person or for the browser, and the app's other
  open tabs of the same person follow it, except a tab without access to that provider.
- When someone signs in or out, the access and the choice become theirs or the browser's.
  A turn under way at sign-in finishes on the key it began with; sign-out stops it.
- A sign-in begun in the panel puts its provider in use for that person, whatever they had
  chosen before, since the request that waits is to run on it.
- When the access of the provider in use is removed, or it fails, no other takes its
  place by itself, since that could spend money the person did not mean to. The panel
  offers the choice.

**A sign-in as access.** The sign-in is ready whenever the person is signed in, from wherever
they did it. It comes into use by itself only at the moment of signing in, and only when no
provider is in use. After "stop using it" it stays in the list, ready, also when the person
signs in again: that they stopped is a choice of theirs. Only a sign-in begun in the panel to
use it brings it back.

**Setting up.** With no provider in use, the panel says what is needed in a line or
two, with a button that opens the dialog.

1. Choose a provider. Hugging Face is listed first, then the others; a local model
   is last.
2. Follow its guide: paste a key, sign in, or give the address of a server and choose
   its model.
3. Connect. `check` makes one small real request. A key is turned away only when the
   provider refuses it or cannot be reached, and why is shown beside the field. A good
   key is kept whatever else the account lacks, credit included: a person may add that
   later, and the first turn that needs it says so. A server of the person's own is
   kept once its model has answered.

The first provider connected is in use, and so is one set up from the switcher or
from a panel that has none. The dialog then closes when it was opened from the panel.

A key's setup shows "Remember on this device", and so does a server's that has a
token. Turned off, the whole connection to the server lasts until the tab closes.
A sign-in's setup shows "Stay signed in on this device" where its access carries
`staySignedIn`, as Hugging Face does in ecosim. A provider's code is loaded when the
panel, the dialog or Settings first needs it, not with the page.

An app keeps what a person set up through `createBrowserProviderStorage`, which it gives its
name and, where it has one, its sign-in. A key kept under another name is not found, so
the name stays the same.

## In ecosim

| Place | Change |
| --- | --- |
| `App.tsx` | builds the identity providers, the `CurrentIdentity` and the model provider list, and passes the manifest and tile docs of `ecosimTargetFacts` |
| `AssistantSidePanel` | mounts the panel once for each opening of the editor. It stands in the dashboard's Assistant tab, or in a window less than 640 px wide or 560 px high in the editor, as in "Where the panel stands", and moves between the two without being mounted anew |
| `LiveBrainEdits` | hands a turn's edits to the creatures once, when it ends |
| `SettingsDialog` | an Assistant row in place of "Assistant Service URL": the provider in use, and a button that opens the providers dialog |
| `HomeBand` | the home screen's text names the AI assistant, and those words are a button that opens the providers dialog |
| `AppSettings` | drops `assistantServiceUrl`. The provider in use is kept in a storage entry of its own, since these settings are written as a whole and a Save would undo a choice made elsewhere |
| `Sidebar` toolbar | the profile chip, at the left; about and documentation at the right. The home screen's header carries the same, with Settings. In a project, Settings is on the toolbar over the simulation, and in its menu while the sidebar is folded away |

The **profile chip** is the app's sign-in control, a component of `packages/ui`.
It takes the name, picture, sign-in choices and actions as props, so `ui` depends
on no identity code. Signed out, it opens a menu of the sign-in choices the app
offers, which is Hugging Face alone at first. Signed in, it shows the person's name or picture, and its menu offers
sign out. While a sign-in waits, the chip shows that, with a way to cancel. The menu says
that projects stay on this computer, once a profile has projects of its own, and is unavailable
while a brain editor is open. Where the sidebar is folded away, the chip is in it. The chip does not stand in folder mode.

**The Assistant tab** is described in `docs/specs/live-brain-editor.md`, "The panel tabs".
Choosing it hands the keyboard to the panel as opening the panel does, and moving to it with
the arrow keys does not. The panel stays mounted while World is shown, with its conversation
where it was scrolled to. As a window becomes small or stops being so, the panel moves between
the tab and the editor by the rules of "A window that changes", with the text typed, the
keyboard and the scroll position.

**Folder mode.** Inside VS Code, ecosim runs in a webview and hides Settings.
There the panel is the only way to the providers dialog. Popups are not assumed to work in a webview; folder mode
offers key providers only until sign-in there is designed. With no sign-in to
offer, the profile chip is hidden too, by a field of its own on `AppChrome`
beside `showSettings`. Projects in folder mode are files in the person's
workspace folder.

**Usage events.** Few, since each event sent is paid for, and each property it carries
counts as another. An event is sent once, in the tab where the person did what it reports.
Reloading, renewing a sign-in, and following another tab send nothing.

| Event | Sent when | Carries |
| --- | --- | --- |
| `account.sign-in` | someone has signed in to the app, from the chip or the assistant, after an expiry too | nothing |
| `account.sign-out` | someone has signed out of the app, from the chip or the providers dialog | nothing |
| `assistant.provider.select` | another provider comes into use by what the person did: choosing it, setting it up, or signing in | `provider` |
| `assistant.provider.fail` | access given in the assistant is not taken, or a sign-in begun there fails; not one that is cancelled | `provider`, `code` |
| `assistant.send` | a request of the person's goes to the provider; one held for a sign-in counts then, and one taken back does not | `provider`, the one in use |
| `assistant.turn.fail` | a turn fails | `provider`, `code` |

`account.sign-in` and `account.sign-out` are the app's; the others belong to
`assistant-panel`. A provider is named by its id and a failure by its code. No event carries
a key, an address, a model of the person's own, what anyone wrote, or who the person is.

## In the micro:bit app

The panel stands under the board of the micro:bit shown, beside the brain editor, whose brain it
works on. The view of all micro:bits has no assistant, and going there stops a running turn.

In an upright window it stands beside the board, over the editor, in two sizes, folded and open. On a
phone it is a view of its own, always open. The app's own spec has the layouts
(`docs/specs/microbit-project-screen.md` in wendoo-mcu).

Beside the editor the panel has three sizes:

| Size | What stands in the column |
| --- | --- |
| folded | the whole board, and the request box alone |
| open | the whole board, and the panel in the space between it and the box |
| full | a small live board without controls, with A and B to press beside it, and the panel in the rest |

- The app starts with the panel folded, whatever the provider. Sending a request opens a folded
  panel, and a full one stays full. Pressing the small board brings the whole one back.
- One arrow steps from folded to open, to full and to folded again. It stands in the box, before its
  button, while the panel is folded, and otherwise at the end of the header. It points down where
  the next step folds.
- The box stays in its place as the size changes.
- Folding ends nothing. A turn goes on, and what is typed, the caret and the scroll position stay. A
  dot on the arrow of the folded panel says that the assistant works or has answered, by the rule of
  ecosim's Assistant tab.
- The size is one for the whole app and lasts as long as it runs. Another micro:bit, brain or project
  and a new conversation leave it alone.
- With no provider in use, one button, "Set up the assistant", stands in place of the box and opens the
  providers dialog. There is no arrow, and the whole board is shown.
- The panel's header leaves out the brain's name, which stands above the board and in the editor.

## Hosted, in outline

Hosted is the Wendoo provider: a metered proxy in front of a model. The agent
runs in the page, as with every provider.

**Who can use it.** Invited partners, who use it themselves and demonstrate it
to others. Access is credit: a new account's wallet starts empty, an invite
adds credit, and a model request the wallet cannot fund is refused. There is no
second list to keep in step with the wallet. Removing the credit ends access at
the next model request.

**What exists.** No account service is available to apps.
`@wendoo/api-contract` holds a draft of the contract and client code for it.
Nothing depends on that contract yet, so it changes to fit this design.

**Signing in.** Google, Microsoft and GitHub, along with email links and
passkeys, are choices on the account site, not identity providers of the app, so
adding one there changes no app. The page receives no Google, Microsoft or
GitHub token.

**In the app.** `identity/wendoo-account` makes the account an
`IdentityProvider` over the contract's client. The app gives the same object to
its `CurrentIdentity` and to the hosted model provider. The contract's account
view supplies what a `Profile` needs: `principalId` is the permanent user id and
`displayName` the name.

| What happens | Identity | Assistant | Projects |
| --- | --- | --- | --- |
| Signs in with a Wendoo account from the chip | Wendoo account | hosted, if the account has credit and no provider was chosen before; otherwise unchanged | theirs; an open project is duplicated into them |
| Signed in with a Wendoo account, connects Hugging Face in the panel | unchanged | Hugging Face | unchanged |
| The account session ends | unchanged | hosted asks for a new sign-in | unchanged |

**Invites.**

- A link carries a credit amount and an expiry and is redeemed by one account.
- Opening it does nothing. Redeeming takes a button press after sign-in, so a
  link preview cannot use it up.
- It works for a new or an existing account. An unused link can be cancelled.
- After redeeming, a button opens ecosim with hosted selected.

**In the panel.** With credit, "Wendoo assistant" stands with the credit
remaining. Signed in without credit, it reads as invite only. Signed out, it
offers sign-in to those who have an invite.

**Inputs to the account contract and the service's specs.**

| Topic | What this design needs |
| --- | --- |
| Where the agent runs | the loop runs in the page; the service writes the system prompt, as below |
| Sign-in | a popup for an app on the service's own site as for any other, and a sign-in that survives a reload |
| Ended session | the client reports it as "sign in again", apart from "signed out", so the person's projects stay open |
| Startup | the app can tell who was signed in without waiting for the network |
| Request credential | a short-lived credential for the model proxy that covers a turn's separate requests |
| Credit | an empty wallet at sign-up, and a way to add credit after it, which invites use |
| Sign-in choices | Google, Microsoft and GitHub |

**What the service controls.** The page is not trusted: anyone can call the
service with their own request on a valid account. So a hosted request does not
carry a system prompt, a tool list, a model or an output limit. The service
supplies all four.

- The page sends the target, the harness version it runs, and the messages. The
  service builds the system prompt and tool list from the same harness package,
  which runs in Node, and refuses a version it does not hold.
- Tiles that do not come with the target, such as a library's or the person's
  own, arrive in the messages as data.
- The service checks the messages for shape and size, and limits the rate of
  requests for each account.

This stops the service from being used as a plain model API. It does not stop a
person from typing an unrelated question; the prompt tells the model to decline
those, and that is not certain. The account's credit is the limit that always
holds.

## Standing of this document

### Decided

- In hosted, the service supplies the system prompt, the tools, the model and the
  output limit. The page cannot.
- When someone may be in danger, the app shows a fixed message; the model
  recognizes the case and writes nothing.
- It is tuned for small asks of up to about four rules, can write a whole brain,
  and can briefly say what a brain does, in plain adult wording.
- The harness runs in the client, over pluggable providers; hosted becomes one.
- The new packages are `assistant-harness`, `assistant-providers` and
  `identity`, split as "Parts" describes. The harness defines the transport it
  calls; `assistant-providers` defines what a provider is and holds them all.
- ecosim is the first app. Its first key providers are Anthropic and OpenAI.
- People bring their own key; the provider documents how to get one.
- A pasted key is remembered on the device until removed, with a visible
  opt-out.
- A key pasted while signed in is that person's. One pasted while signed out is shared by
  everyone who uses the browser, stays so when someone signs in, and is labelled.
- An app has at most one current identity. Hugging Face is the first identity
  provider, and the only one until the Wendoo account joins it; Google, Microsoft and GitHub are choices on the account
  site. Connecting Hugging Face only for the assistant does not change the
  identity.
- Hugging Face uses its own sign-in, entirely in the browser, shared with the
  app where the app has one.
- Sign-in is optional, available from the panel and the profile chip, and always
  a popup. Every Hugging Face sign-in asks for `inference-api`.
- Signing in shows the person's own projects and duplicates an open project into them,
  without asking. Signing out returns to the home screen with the shared projects.
- The app sets behavior rather than asking about small choices.
- "Stay signed in" is off by default in ecosim, because on a shared computer the
  next person would spend the last one's credit.
- Someone who signs in with Hugging Face having chosen no provider gets it as
  the assistant's provider.
- A request held during sign-in is sent only when the sign-in began in the panel.
- Setup lists Hugging Face first. It happens in the providers dialog, not in the panel.
- Each provider uses one model, chosen by us and tuned to; the person is offered
  no choice of model. Anthropic's is Claude Sonnet. A local model is the exception.
- A local model, served by LM Studio or Ollama, is a provider we ship, in ecosim and
  and in microbit-sim. Improving how well small models do is not part of it.
- Several providers can stand ready. They are managed in a modal of their own, opened
  from the panel and from Settings, and the panel's header has a switcher. Nothing
  switches by itself.
- The profile chip stands at the left of the sidebar toolbar. Folder mode has no
  chip and offers key providers only.
- The assistant does not narrate its work. It shows activity while it works,
  under the labels in "The activity indicator", and reports at the end.
- The final message may be a question, a limit, or an answer about the brain.
- Text the model writes mid-turn is kept for the diagnostic export only.
- The brain as it stands is sent with each request.
- The assistant edits the person's canvas through editor commands and relies on
  the oracle. Undo stays per edit; there is no one-step undo of a whole turn.
- Library offers stay.
- Rehearsal is out of the loop and is handled separately.
- Google, Microsoft and GitHub sign-in serve hosted access for invited partners.
- An invite link serves one account and is redeemed by a button. Links are made
  with a command, with no admin page at first.

### Unverified

- How long a Hugging Face refresh token stays good unused.
- Whether Hugging Face shows its approval screen for `prompt=consent`, which its documentation
  does not mention, and whether that screen names the account and offers another.
- What Hugging Face answers a model call when the account has no credit.
- Hugging Face sign-in in Safari and Firefox. It was tried in Chrome.
- What the router answers when a company it was named is down, or is one the person has
  turned off in their Hugging Face settings.
- How well small local models follow the prompt and use the tools. A first try of a 9B
  model explained a brain but could not add a rule.
- Reaching a local server from the published page once the person allows it, and a
  server on another computer. LM Studio with CORS on answers a page's preflight for
  every header; requests from Node work.

## Order of work

1. **Harness and Anthropic.** Done. In this order:
   - The harness package: the loop, the prompt and the scripted transport.
     `simulate` is off the tool list, and the prompt and tile docs do not speak
     of rehearsal. `docs/specs/proposals/llm-brain-generation.md`, which
     describes a server route and whole-brain generation, is marked superseded
     by this spec. Done when a scripted transport completes turns against a real
     brain in Node.
   - The Anthropic provider, with the provider contract.
   - A runner that sends a fixed list of requests through the harness in Node and
     records the brains, the refused proposals and the cost. It is how the
     prompt, the model and the effort are chosen.
2. **The panel of this design.** Done. It draws from the harness's turn events: the
   activity indicator, the change list, setup and Settings. Then, in this order:
   - the providers dialog and the switcher, with the local model as the second provider;
   - target facts in place of the adapter;
   - OpenAI.
3. **Hugging Face.** Done. In this order:
   - `identity` with Hugging Face as its only provider, and the profile chip;
   - the model provider, with its model chosen by trial runs;
   - the profile's own projects, as `docs/specs/profile-workspaces.md` describes.
4. **Hosted for partners.** First the service: the account contract, sign-in,
   accounts, the wallet, invites, then the model proxy. Then the app's side:
   `identity/wendoo-account` and the hosted provider. Done when an invited
   partner redeems a link and has a brain edited on their credit.
5. **Other apps.** microbit-sim runs the assistant in the page, with Anthropic, OpenAI and
   a local model, and has requests of its own for the trial runner. It has no sign-in for
   now, so no Hugging Face. Then the Arcade editor.

Nothing in steps 1 to 3 needs a Wendoo account or a service of ours.

A model is chosen for a provider only after a fixed set of requests has been
run on it and judged on whether turns finish, how many proposals are refused,
whether the expected rules and tiles are present, a person's reading of the
result, and cost.

## Open questions

| Question | Recommendation |
| --- | --- |
| Should the page restrict where it may connect? | Yes: a content security policy naming the providers' addresses, added with step 2, since the page begins to hold keys there. A local server's address is the person's to give, so the policy has to leave room for one, which weakens it; settle with the local model. |
| What exactly does the message for someone in danger say? | The owner develops the wording for this platform from published best practice and other products' examples. |
| Does hosted access widen beyond partners? | Not in this design. A younger audience or school programs would first need the hosted service's terms revisited and legal advice. |
