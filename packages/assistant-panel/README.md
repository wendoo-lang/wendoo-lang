# @wendoo/assistant-panel

Everything a person sees of the Wendoo assistant in a web application: the setup
their key goes in, the conversation about each brain, and what the assistant
changed. The app that imports it owns where the panel and the settings section are
shown and where a key is kept.

## What's Included

- **Assistant** (`createAssistant`) -- runs `@wendoo/assistant-harness`
  conversations in the page, one per brain, on the person's own key; holds the
  requests that wait, the libraries they add, and the box they type in
- **Panel** (`AssistantPanel`) -- the conversation about the brain that is open,
  or the setup while there is no key
- **Settings** (`AssistantSettings`) -- the assistant's section of an app's
  settings, where a key is given, replaced and removed without a brain open
- **Edited brain** (`createEditedBrainWorkspaces`, `createPersonActivity`,
  `brainSurfaceOf`, `brainPlacesOf`) -- what connects either way of running the
  assistant to the app's brain editor
- **A session with a service** (`AssistantProvider`, `AssistantSurface`,
  `createWebSocketConnect`) -- a conversation a remote service answers over the
  `@wendoo/assistant-relay` messages, with a surface of its own

An app that does not import this package has no assistant in its tree at all.

## Usage

This is a **source-only package** -- there is no build step. Consuming apps
resolve the source directly via Vite aliases and tsconfig path mappings.

### Vite config

```js
resolve: {
  alias: {
    "@wendoo/assistant-panel": path.resolve(__dirname, "../../packages/assistant-panel/src"),
  },
},
```

### tsconfig.json

```json
{
  "compilerOptions": {
    "paths": {
      "@wendoo/assistant-panel": ["../../packages/assistant-panel/src/index.ts"],
      "@wendoo/assistant-panel/*": ["../../packages/assistant-panel/src/*"]
    }
  }
}
```

## Integration

An app runs the assistant in its own page, or connects to a service.

### In the page

Build the assistant once, over the app's editor and wherever it keeps keys, and
mount its panel in the editor's side region:

```tsx
import {
  AssistantPanel,
  brainPlacesOf,
  brainSurfaceOf,
  createAssistant,
  createEditedBrainWorkspaces,
  createPersonActivity,
} from "@wendoo/assistant-panel";

const activity = createPersonActivity();
const workspaces = createEditedBrainWorkspaces({ environment, adapter, activity });
const assistant = createAssistant({
  loadProvider: async () => {
    const { anthropicProvider } = await import("@wendoo/assistant-providers/anthropic");
    return anthropicProvider();
  },
  keyStorage, // the app's own KeyStorage
  manifest: adapter.manifest(),
  workspace: workspaces.workspaceFor,
  activity,
  telemetry,
});

<AssistantPanel
  assistant={assistant}
  brainId={edited?.brainDef.id()}
  name={edited?.brainDef.name() ?? fallbackName}
  renderGuide={(markdown) => <DocMarkdown>{markdown}</DocMarkdown>}
  brainSurface={brainSurfaceOf(editorConfig, edited?.brainDef.catalog())}
  brainPlaces={brainPlacesOf(edited, workspaces)}
  libraryOffers={workspaces.libraryOffers}
/>;
```

- Import the provider's entry inside `loadProvider`. It is called when the panel
  or the settings section is first mounted, so the vendor's code is not part of the page's load.
- The panel shows the provider's guide and a field for the key until there is
  one, then the conversation. `renderGuide` draws trusted markdown with links and
  nested lists.
- Call `assistant.stopAll()` when the editor closes. It stops the running turns
  and drops what waits behind them.
- Conversations live in memory, one per brain, for as long as the page does.

What a turn did is read from the harness's `TurnEvent`s, and the panel shows
neither the tool calls nor a proposal the editor refused. The copy control in the
header writes all of it out for diagnosis.

#### The settings section

`AssistantSettings` says which provider the assistant runs on and how long the
person's key is kept. Giving or replacing a key opens the panel's own setup in its
place, so the app holds whether that is open: it hides its other settings
meanwhile, and closes the setup on Escape.

```tsx
<DialogContent
  className="flex max-h-dvh flex-col"
  onEscapeKeyDown={(event) => {
    if (!isSettingUp) return;
    event.preventDefault();
    setIsSettingUp(false);
  }}
>
  <AssistantSettings
    assistant={assistant}
    renderGuide={(markdown) => <DocMarkdown>{markdown}</DocMarkdown>}
    isSettingUp={isSettingUp}
    onSettingUpChange={setIsSettingUp}
  />
  <div className={isSettingUp ? "hidden" : ""}>{/* the app's own settings */}</div>
</DialogContent>
```

What is done in it takes effect at once, whatever the app's Save does.

#### A key and the app's open tabs

`KeyStorage.subscribe` is how one tab hears what another did to a key. The news
names the provider and whether its key was `saved` or `cleared`, never the key; the
tab that hears it reads its own storage.

| In another tab | Here |
| --- | --- |
| a key is removed | the key is gone, one this tab kept for itself included |
| a remembered key is given or replaced | it is used from the next turn, unless this tab keeps one for itself |
| the remembered key is replaced by one that tab keeps for itself | a tab that used the remembered one has none |

A key that is gone stops the running turns and drops what waits, wherever it was
removed. The conversations stay, and carry on once a key is given. An app whose
storage cannot carry news returns an unsubscribe function and never calls the
listener.

#### The change list

`changeList` works out what a turn did to the brain from the commands it landed
and the brain it found: which rules it added, changed and removed, and which
pages. It is the net effect. A blank rule, with no trigger, tiles or rules under
it, counts as no rule.

| The turn | The list |
| --- | --- |
| changed a rule several times | one row, the rule as it was left |
| changed a rule and changed it back | nothing |
| added a rule, then edited it | one added row |
| added a rule, then removed it | nothing |
| changed a rule, then removed it | one removed row, the rule as it stood before the turn |
| removed a rule with others under it | a removed row for each |
| removed a rule and built the same one again | a removed row and an added one: the new rule has another id and place |
| filled in a blank rule | one added row |
| deleted a blank rule, or left one blank | nothing |
| emptied a rule that still stands | one changed row |
| added a page | a row for the page |
| removed a page | one row, saying how many rules went with it, blank ones left out |

### With a service

Wrap the app mount in `AssistantProvider`, supplying the channel factory, the
tool manifest the handshake declares, and the workspace a brain's tool calls run
against. Nothing connects until a brain's session is opened or its first `send`.

```tsx
import { AssistantProvider, AssistantSurface, createWebSocketConnect } from "@wendoo/assistant-panel";

<AssistantProvider
  connect={createWebSocketConnect(serviceUrl)}
  manifest={manifest}
  workspace={workspaceFor}
>
  <App />
</AssistantProvider>;
```

Mount the surface anywhere under the provider, naming the entity whose brain is
open:

```tsx
<AssistantSurface name={editedBrain.name()} />
```

```tsx
const { status, record, send, stop, setActiveBrain, openSession } = useAssistant();
```

## Package Layout

```
src/
  index.ts                          Barrel export
  assistant-events.ts               The usage events the panel reports
  SurfaceFrame.tsx                  The desk, header and header buttons everything stands in
  app/
    edited-brain-workspaces.ts      The workspaces a turn's tool calls run against
    person-activity.ts              What the person has been doing to a brain's rules
  assistant/
    assistant.ts                    createAssistant: the provider access and one conversation per brain
    brain-conversation.ts           One conversation: its turns, what waits, and the box
    change-list.ts                  What a turn changed, from the commands it landed
    diagnostic-transcript.ts        What the copy control writes
    seen-names.ts                   How tiles, pages and rules have read, for those since deleted
  panel/
    AssistantPanel.tsx              The conversation, or the setup standing in its place
    ConversationPanel.tsx           The turns, what waits, and the box
    TurnView.tsx                    One turn: its request, then its activity or its result
    ActivityIndicator.tsx           That a turn is running, and what it is at
    ChangeListView.tsx              The change list, folded under its counts
    ending-words.ts                 Why a turn was cut short, and what the person can do
  settings/
    AssistantSettings.tsx           The assistant's section of an app's settings
  setup/
    SetupSurface.tsx                What stands in the panel while the conversation does not
    KeySetup.tsx                    The provider's guide and the form its key goes in
    LoadAgain.tsx                   What to do about a provider that did not load
    access-change.ts                What a surface does as a key comes or goes
    provider-access.ts              The provider's code and the person's key to it, followed across tabs
    words.ts                        What the setup and the settings say of a key
  conversation/                     Drawing shared by both ways, and the relay record
    brain-places.tsx                Where the rules and pages of the open brain stand
    tile-visuals.tsx                How the brain's tiles look
    TileChip.tsx                    A tile, rule or page drawn as the chip that names it
    drawn-rule.ts, RuleCard.tsx     A rule drawn with its tiles
    references.tsx                  Tiles, rules and pages named in the assistant's words
    library-offers.tsx, LibraryCard.tsx  An offered library and the card it is added from
    RequestBox.tsx                  The box a request is typed in, with Send or Stop
    WaitingAskView.tsx              A request that waits for the running turn
    CopyControl.tsx, Fold.tsx, bubbles.tsx, following-scroll.ts
```

Only a session with a service uses these, and they go together when no app
connects to one:

```
src/
  AssistantProvider.tsx, AssistantSurface.tsx, ConversationView.tsx, assistant-context.ts
  app/service-url.ts
  conversation/                     activity, blocks, call-identity, edit-story, export, run,
                                    standing, store, tool-payloads
  session/
  testing/
```

## Dependencies

- **@wendoo/assistant-harness** -- the conversations the assistant runs in the page
- **@wendoo/assistant-relay** -- the messages and conversation record of a session with a service
- **@wendoo/assistant-providers** -- what a model provider is; its root entry only
- **@wendoo/assistant-bridge** -- the tools a turn's calls are served with
- **React 19** (peer dependency)

## Development

```bash
npm run check:only   # Biome lint + format check
npm run check        # Auto-fix
npm run typecheck    # TypeScript
npm test             # Specs
```
