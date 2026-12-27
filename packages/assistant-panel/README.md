# @wendoo/assistant-panel

Everything a person sees of the Wendoo assistant in a web application: the choice
and setup of the provider it runs on, the conversation about each brain, and what
the assistant changed. The app that imports it owns which providers there are, where
the panel and the settings row are shown, and where a person's access is kept.

## What's Included

- **Assistant** (`createAssistant`) -- runs `@wendoo/assistant-harness`
  conversations in the page, one per brain, on the provider in use; holds the
  requests that wait, the libraries they add, and the box they type in
- **Panel** (`AssistantPanel`) -- the conversation about the brain that is open,
  or the way to a provider while none is in use, with a switcher in its header and
  the providers dialog
- **Introduction** (`AssistantIntroduction`) -- what an app's home screen says of the
  assistant, with the way to the providers dialog while no provider is in use
- **Settings** (`AssistantSettings`) -- the assistant's row of an app's settings,
  which opens the providers dialog without a brain open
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

Build the assistant once, over the app's editor, its storage and its `TargetFacts`
from `@wendoo/assistant-bridge` (`target` below), and mount its panel in the
editor's side region:

```tsx
import {
  AssistantPanel,
  brainPlacesOf,
  brainSurfaceOf,
  createAssistant,
  createBrowserProviderStorage,
  createEditedBrainWorkspaces,
  createPersonActivity,
} from "@wendoo/assistant-panel";

const activity = createPersonActivity();
const workspaces = createEditedBrainWorkspaces({ environment, tileDocs: target.tileDocs(), activity });
const assistant = createAssistant({
  providers: [
    {
      id: "anthropic",
      displayName: "Anthropic",
      cost: "own-account",
      load: async () => {
        const { anthropicProvider } = await import("@wendoo/assistant-providers/anthropic");
        return anthropicProvider();
      },
    },
  ],
  storage: createBrowserProviderStorage({ appName }),
  manifest: target.manifest(),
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

- `createBrowserProviderStorage` is the `ProviderStorage` of a web page: it keeps access and
  choice in the browser under names opened with `appName`, and tells the app's other tabs. An
  app with a sign-in gives it a `signIn`. An app that keeps them elsewhere writes its own.
- Import a provider's entry inside its `load`. It is called when the panel is first
  mounted with that provider in use, or when its view in the dialog is opened, so the
  vendor's code is not part of the page's load.
- `renderGuide` draws a provider's guide: trusted markdown with links and nested lists.
- `AssistantPanelStanding` and its functions say when the panel stands open in the brain
  editor: by default while a provider is in use, and as the person left it for a brain they
  opened or closed it for. The app holds the value for as long as it runs.
- Call `assistant.stopAll()` when the editor closes. It stops the running turns
  and drops what waits behind them. A request held for a sign-in goes back in the box.
- Call `assistant.forgetConversations()` when the person signed in to the app signs
  out, or somebody else signs in.
- Conversations live in memory, one per brain, for as long as the page does. An app in
  which two brains can share an id, as those of a document and of its copy do, gives
  `createAssistant` a `scope`: the name of what the open brain belongs to. Brains of
  different scopes have conversations of their own.

What a turn did is read from the harness's `TurnEvent`s, and the panel shows
neither the tool calls nor a proposal the editor refused. The copy control in the
header writes all of it out for diagnosis.

#### Providers

The app lists the providers it offers, each with what a person is told before its
code is loaded: a name, what a request costs them, and a `load` that imports the
provider's entry. `assistant.providers` holds the rest: the access the person gave
to each, what was wrong when it was last used, and which one is in use. The panel,
the dialog and the settings row all draw from it.

- A key is checked before it is kept, and turned down only when the provider refused
  it or could not be reached. A key whose account has no credit yet is kept, and the
  first turn that needs the credit says so. A server is kept only when its model runs.
- Several providers can stand ready. Trying one leaves the access to the others.
- The person switches in the panel's header. A switch takes effect from the next
  turn; a running turn finishes on the provider it began on, and the conversation
  goes along.
- When the access of the one in use is removed, or it fails, no other takes its
  place until the person chooses.
- Where no choice was ever stored, the first listed provider with access is in use.

#### Whose access is

In an app with a sign-in, access and choice belong to whoever is signed in as they are
given. What is given while nobody is belongs to everyone who uses the browser: it is
shared. The app's `ProviderStorage` decides whose entry is read and written. The panel
learns from it only whether access is shared (`isShared`), whether what is saved now
will be (`savesShared`), who is signed in as a name it compares (`person`), and whether they
stopped using the provider they had (`hasStopped`).

- A person's own access is used in place of shared access to the same provider, and
  their own choice in place of the browser's.
- When the person changes, all access and the choice are read anew. A turn under way as
  someone signs in finishes on the key it began with.
- Removing one's own access leaves the shared one ready, and not in use. Removing
  shared access removes it for everyone.
- An app without a sign-in answers `undefined` for `person` and `false` for the other
  three, and the setup says nothing of whose a key is.

`person` has to answer anew by the time a listener of the app's sign-in is called. It
does when the storage reads a `CurrentIdentity`, which is subscribed to the sign-in from
its creation.

#### A provider reached with a sign-in

List such a provider with a `session`: the `SessionAccess` of the app's own sign-in,
and what signs the person out. Both are read before the provider's code is loaded.

- It is ready while the person is signed in, wherever they did that. The app's
  `ProviderStorage` is handed nothing of the sign-in but the choice of the provider.
- It comes into use by itself only at the moment of a sign-in, and only when no
  provider is in use and the person has not stopped using theirs (`hasStopped`). "Stop using it" leaves the person signed in and the row in the
  list.
- Signed out, it stays the provider in use, so the panel can ask for the sign-in.
  Signing out stops a turn that runs on it. Expiring does not: the turn finds no
  token and fails.
- "Sign out" stands in its view of the providers dialog. While the app cannot let the
  person sign out, give `AssistantPanel` a `signOutHindrance`: the button is then
  unavailable, and that text says why.
- A sign-in begun in the panel puts it in use for that person, whatever they had chosen
  before, unless another provider was chosen while it waited.
- It is the browser's choice as well once it is chosen where the browser never had one.
- A person's first turn on it on a device says that it spends their credit.

A request sent while the provider in use needs a sign-in is held, and the panel
shows the way to sign in under it.

| What happens | The held request |
| --- | --- |
| a sign-in begun in the panel or its dialog succeeds | is sent |
| it is refused or cancelled | goes back in the box |
| it fails, or the person seems to have left its window | stays held, with the way to sign in again |
| the person signs in elsewhere, or uses another provider | goes back in the box |

A library added from an offer is held too, and dropped where a request would go back
in the box. With another provider in use nothing is held.

The providers dialog, where access is given, changed and removed, is a modal of its
own. The panel opens it over the editor, `AssistantSettings`, one row of the app's
settings, over those, and `AssistantIntroduction` over the home screen. Showing its list contacts no provider.

```tsx
<AssistantSettings
  assistant={assistant}
  renderGuide={(markdown) => <DocMarkdown>{markdown}</DocMarkdown>}
/>
```

What is done in it takes effect at once, whatever the app's Save does.

#### Access and the app's open tabs

The app keeps the access and the choice in its own `ProviderStorage`. `subscribe`
is how one tab hears what another did. The news names the provider and says whether
its access was `saved` or `cleared`, or the provider `chosen` or `stopped`, and never
holds a credential; the tab that hears it reads its own storage. A tab is told only of
what changes its own answers: of the person's who is signed in there, and of what is
shared where they have none of their own. The change `person` says that somebody signed
in or out.

| In another tab | Here |
| --- | --- |
| access is removed | it is gone, access this tab kept for itself included |
| remembered access is given or replaced | it is used from the next turn, unless this tab keeps some for itself |
| remembered access is replaced by some that tab keeps for itself | a tab that used the remembered one has none |
| a provider is chosen | it is in use from the next turn, where this tab has access to it |
| a provider is no longer used, its access left | it is no longer in use here either |

Access that is gone stops the turns that run on it, wherever it was removed, and
no turn on another provider. What waits is dropped when no provider is left in use.
The conversations stay, and carry on once one is. An app whose storage cannot carry
news returns an unsubscribe function and never calls the listener.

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
When the manifest declares `simulate`, also pass the `adapter` those calls rehearse
in; without one they are answered with an error.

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
    AssistantPanel.tsx              The conversation or what stands in its place, and the dialog over it
    ConversationPanel.tsx           The turns, what waits, and the box
    NoConversation.tsx              That a provider is needed, or that its code did not load
    ProviderSwitcher.tsx            The provider in use, and the menu of the ready ones
    TurnView.tsx                    One turn: its request, then its activity or its result
    ActivityIndicator.tsx           That a turn is running, and what it is at
    ChangeListView.tsx              The change list, folded under its counts
    ending-words.ts                 Why a turn was cut short, and what the person can do
    panel-standing.ts               Whether the panel stands open, by brain and by what the person did
    surface-change.ts               What the panel does as another surface comes to stand
  introduction/
    AssistantIntroduction.tsx       What an app's home screen says of the assistant
  settings/
    AssistantSettings.tsx           The assistant's row of an app's settings
  setup/
    providers.ts                    The providers, the access to each and the one in use, followed across tabs
    provider-storage.ts             What an app's storage of access and choice is
    browser-provider-storage.ts     That storage in a browser, followed across tabs
    ProvidersDialog.tsx             The dialog: the list, or the view of one provider
    ProviderList.tsx                The providers by what the person can do with them
    KeyView.tsx                     The view of a provider reached with a key
    ServerView.tsx                  The view of a server of the person's own
    provider-view.ts                What each view is given
    served-models.ts                Which models of a server are offered, and what to say of their context
    fields.tsx                      The fields and notes the views share
    LoadAgain.tsx                   What to do about a provider that did not load
    words.ts                        What the setup and the settings say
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
