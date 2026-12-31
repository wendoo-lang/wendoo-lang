---
applyTo: "apps/ecosim/**"
---

<!-- Last reviewed: 2026-09-26 -->

# Sim App -- Rules & Patterns

The sim app (`apps/ecosim/`) is a **Vite + React + Phaser 3** web application. It renders an
ecosystem simulation where actors (carnivores, herbivores, plants) are each driven by a
user-editable brain program from `packages/core`.

`apps/ecosim-rbx` mirrors this app's brain module for Roblox; when an ABI value here changes,
see `ecosim-rbx.instructions.md` for the mirroring rules.

## Tech Stack

Vite, React 19, Phaser 3 (Matter.js physics), Tailwind CSS v4, miniplex (ECS),
`@wendoo/ui` (source-only), `@wendoo/docs` (source-only), Biome.

## Path Aliases

- `@/*` -> `./src/*` -- prefer over deep relative paths across directory boundaries
- `@wendoo/ui` -> `../../packages/ui/src` (source-only, no build step)
- `@wendoo/docs` -> `../../packages/docs/src` (source-only, no build step)

`@wendoo/core` is not aliased: it resolves through the `file:` dependency to the
package's built output, so core changes require a rebuild.

## Build & Scripts

```
npm run dev         # build:deps, then Vite dev server
npm run build       # build:deps (prebuild), Vite production build, then build:headless (postbuild)
npm run build:deps  # builds the file: package dependencies in dependency order
npm run check       # Biome check (lint + format), autofix
npm run check:only  # Biome, read-only -- must print only the summary line
npm run typecheck   # tsc --noEmit over the app and its sibling tsconfigs
npm test            # build:deps + build:headless, then tsx --test over src and scripts/assistant-runs
npm run assistant:runs  # sends the requests written in scripts/assistant-runs through the assistant, over packages/assistant-trials; dry unless --live, see -- --help
npm run assistant:key-page  # serves the page that holds an Anthropic key, an OpenAI key or a Hugging Face token in the browser for live runs there
```

`build:deps` runs `scripts/build-packages.js`, which walks this app's `file:` dependencies and
builds each in dependency order. Changes to `packages/core` require rebuilding it; the `predev`
and `prebuild` scripts handle that.

`npm run release` dispatches the "Release ecosim" workflow on the current branch as pushed to
GitHub, and stops before dispatch when HEAD is detached or the branch on GitHub is missing or at
a different commit than the local HEAD. Passing `--ref <ref>` (`npm run release -- --ref main`)
releases that ref instead, without those checks.

## Adding New Sensors/Actuators

1. Add the action's stable ids to `brain/abi-ids.ts`: a member of `EcosimFuncId` and a record in
   `EcosimHostActions`. Ids are permanent -- append at the next free value, never renumber.
2. Create `brain/actions/<name>.ts`. It default-exports the action definition and named-exports
   its tile inputs:
   - Build `callDef` with `mkCallDef()` and resolve slot ids with `getSlotId()` at module scope.
   - Implement `exec` (and `onInitialized` when the call site needs state), reaching the actor
     through `getSelf(ctx)`.
   - `export default { ...EcosimHostActions.<Name>, callDef, fn, isAsync, metadata, ... }
     satisfies CreateHostSensorOptions` (or `CreateHostActuatorOptions`). Sensors also declare
     `outputType`, `headOnly: true` when the sensor stands only at the head of a WHEN side (as
     `see` and `bump` do, which write the rule variables other tiles read), and, when they provide
     something another tile needs (such as the target actor that `it` reads), a `capabilities`
     bitset from `brain/tileids.ts`. A tile sees such a provider by the provider order of
     `brain.instructions.md` ("Provider Order"): before it on its own side, on its rule's WHEN
     side from the DO side, or in a rule around it.
   - `export const modifiers: ModifierTileInput[]` and `export const parameters:
     ParameterTileInput[]` for the tiles the call spec references.
3. Add the tile id strings to `TileIds` in `brain/tileids.ts`.
4. Register in `brain/index.ts` `createEcosimModule`, keeping the existing order: types, engine
   context, brain context, `registerHostSensor` calls, `registerHostActuator` calls,
   `registerModifiers`, `registerParameters`, then `registerTiles`. Add the new action's
   `modifiers` / `parameters` arrays to the spread lists. An action with named `outputs`, as `shoot`
   and `hear` have, also exports `outputTiles`; register each with `registerTile` right after the action.
5. Mirror the change in `apps/ecosim-rbx` in the same slice and re-run its parity test.

### Modifier vs Parameter Tiles

- **Modifiers** are boolean flags. Use `mod()` from `@wendoo/core/app`.
- **Parameters** accept a typed value. Use `param()` from `@wendoo/core/app`.
- Do not mix them up -- the wrong helper causes slot lookup failures at startup.

### Call Spec Example

```typescript
import { bag, choice, getSlotId, mkCallDef, mod, optional, param } from "@wendoo/core/app";
import { TileIds } from "@/brain/tileids";

const Forward = mod(TileIds.Modifier.MovementForward);
const Toward = mod(TileIds.Modifier.MovementToward);
const Priority = param(TileIds.Parameter.Priority);
const callDef = mkCallDef(bag(optional(choice(Forward, Toward)), optional(Priority)));
const kForwardSlotId = getSlotId(callDef, Forward);
```

### ExecutionContext -> Actor Access

```typescript
const self = getSelf(ctx); // from brain/execution-context-types.ts
const other = getReferent(ctx, id); // an actor, or a barrier when the id is negative
const target = getRuleTarget(ctx);
```

## Key Architecture Notes

- Brain module: `brain/index.ts` exports `createEcosimModule()`, the single `WendooModule`
  holding this app's types, contexts, host actions, and tiles (module id `"wendoo.ecosim"`)
- Environment: `services/ecosim-environment-store.ts` builds it with
  `createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] })` and owns the
  `AppEnvironmentHost` from `@wendoo/bridge-app`
- Brain editor config: `brain/editor/config.tsx` `buildBrainEditorConfig()` returns the
  `BrainEditorConfig`, wrapped in `BrainEditorProvider` in `ProjectView.tsx`
- Brain persistence: brains live in the project document, managed by the `ProjectManager` from
  `@wendoo/app-host` over an IndexedDB store in the browser, or over the folder session's
  workspace-folder store in folder host mode (below); `localStorage` holds only app settings,
  UI preferences, and the bridge's, the assistant's and the sign-in's credentials, each under an entry of its own
- Starter project: `projects/starter.wendoo` is the project a new project is a copy of: brains, population
  counts and obstacles, in the format Export writes. It is authored source, bundled with `?raw` by
  `services/starter-project.ts`. To change a shipped project, import its file, edit the project, export it and
  replace the file; then copy changed brains to `apps/ecosim-rbx` (`ecosim-rbx.instructions.md`, "Brain
  Assets"). `store.createProject()` creates from it with app-host's `createProjectFromDocument`, as import
  does, so a project holds everything before it opens and nothing is filled in later: absent obstacles mean
  none, as an empty list does, and a kind with no stored brain runs an empty one. A spec that imports the store in Node imports `services/test-only-vite-modules.ts` first
- Examples: `services/shipped-examples.ts` lists the projects the home screen offers under "Examples", each an
  id, its document and its picture, in the order shown. Name and description are those of the document;
  a card has room for a description of about 60 characters. To add one, put `<id>.wendoo` and `<id>.webp` in `projects/`, add its entry, and add its file to
  the fixed lists of `services/shipped-projects.spec.ts`. `store.openCopyOfExample()` makes a new project on
  each call, by the way `createProject()` does; the shipped one is never stored. A picture is a shot of the
  game canvas as the example plays, scaled down and neither drawn nor retouched
- Project pictures: the card of a project shows a shot of the game canvas, a data URL kept in the project's app
  data under `PICTURE_KEY` (`services/project-io.ts`). `store.saveProjectPicture()` takes and stores it. The
  Playground scene calls it as the project unloads, in the listener that then shuts the engine down, so a
  picture always comes before the end of its world; `main.tsx` calls it when the page goes hidden, and the store
  just before a sign-in moves the open project and leaves a copy. The scene
  hands the store the way to take one (`setPictureSource`) and gives none before its brains have loaded and a
  tick has run; the stored picture then stays. `game/game-picture.ts` renders the scenes once more without
  updating them, since a WebGL canvas can be read only in the task that rendered it. Every copy made inside the
  app has the picture; delete a project with `store.deleteProject()`, which removes it. It is not the
  manifest's `thumbnailUrl`, which is an author's field. No export, no `wendoo.json` and no bridge message
  carries it, and folder mode takes none
- Population counts: `services/desired-counts.ts` holds the open project's counts and saves a change
  after a short delay. It saves a pending change to the project it was made in when that project is
  about to close (`onProjectUnloading`), and at `store.flushPendingSaves()`, which `main.tsx` calls
  when the page goes hidden, and at `store.dispose()`
- Live brain edits: `store.brainEdits` is the one way an edited brain reaches the
  project and the creatures; the rules are in `docs/specs/live-brain-editor.md`, "Live edits". It is a `LiveBrainEdits`
  of `@wendoo/ui` (`ui.instructions.md`, "Live edits"), which `services/live-brain-edits.ts` ties to the host's project. It keeps a
  `BrainEditingState` for each creature from the first opening of its brain until the project closes, and follows the
  assistant's turns through `followTurns`. Get the state to edit from `store.showBrain(archetype)`, as the editor opens
  and as it turns to another creature, never from the engine's def. It also notes the creature Edit Brains opens on next.
  The Playground scene gives it the creatures (`setRunner`) once their brains have loaded, and
  `Engine.updateBrainDef` passes over a creature that already runs the same program (`brain/same-program.ts`). As a
  compile changes tiles, the scene has the engine's own defs take them (`Engine.resolveTiles`), since those can be copies
  of the project's. Before
  reading the stored project, as an export does, await `store.brainEdits.flush()`; it answers whether every edit is stored
- Two views: `App.tsx` shows `HomeView.tsx` or `ProjectView.tsx` by the store's `getView()`, and holds
  what serves both, or outlasts a project's view: the assistant and where its panel stands, the
  documentation, the project actions and the notices. The view is
  `project` from when a project and its app data have loaded until none is open, so home stands while a
  project opens, and the project view stays while another takes its place. The simulation, the dashboard
  and the brain editor are mounted only in the project view, and the Phaser game is created and destroyed
  with it: whatever a scene subscribes to is let go of on both `shutdown` and `destroy`. The focus goes to
  the element at `arrivalRef` when the view changes.
- Home, from the top: `components/home/HomeBand.tsx`, what the app is over the live world; and `ProjectGroups` of
  `@wendoo/ui`, with the person's projects, the examples and the shared projects. The band's rule is
  `docs/introduction-rule.ts`, drawn as the documentation draws rules, with its DO side under its WHEN side
  on a narrow screen (`standalone`). In a low window, such as a phone held sideways, the band leaves the rule out and
  stands its text beside the creatures: the `low:` variant of `globals.css`, the one place with that condition. Its text names the AI assistant, by an `AssistantProvidersButton` of
  `@wendoo/assistant-panel` that opens the providers dialog. The band stays mounted while the projects load
  anew, since a sign-in can come from that dialog
- Live world of home: `components/home/LiveWorld.tsx` mounts it and holds its pause button, `game/home/home-world.ts`
  is its game and `game/home/home-drift.ts` the motion, which knows nothing of Phaser. It runs no `Engine`, brain or
  physics and reads no project. It shares `Ground`, `game/creature-drawing.ts` and `game/world-look.ts` with the
  Playground scene, so draw creatures there and nowhere else. Its loop sleeps while it is paused or scrolled out of
  view; end any game with `destroyGame` (`game/destroy-game.ts`), which a sleeping loop needs to go at all
- `ProjectHeader.tsx` stands over the simulation: one toolbar with Home, Settings and the project
  menu, which has Libraries and Export, and beside it the project's name. Where the dashboard is folded
  away, Home and Settings are items of the menu. It holds the Libraries and Settings
  dialogs; one chosen in the menu opens once the menu has closed, and closing it returns the keyboard to the
  button it was opened from. A project is created, imported, opened and deleted on the home screen alone
- Creature tabs: `components/CreatureTabs.tsx` is the editor's `topRow`. The brain has no name of its own to the person:
  pass the creature's (`ARCHETYPE_LABELS`) wherever the editor or the assistant's panel takes one
- What the window has room for: `useWindowRoom` (`hooks/use-editor-place.ts`) is the one source: `beside`, `folded` or
  `tight`. The side panel is folded away in all but `beside`; read `isPanelFolded` from it, never a breakpoint of CSS
- The folded side panel: one `Sidebar` stands in its place or as an overlay, and is never mounted anew.
  `components/dashboard/panel-overlay.ts` decides whether an overlay dims and what a resize makes of it, and
  `hooks/use-panel-overlay.ts` moves the keyboard. The editor is told by `surfaceOver`, and the scene by `setCovered`
- Where the brain editor stands: over the world, in every window. `ProjectView.tsx` hands
  `BrainEditorDialog` the `<main>` as its `area`
  (`ui.instructions.md`, "In an area of the page"). Tell the scene by `setBrainEditorOpen`: it lets nothing be dragged while an editor is open, since Phaser hears presses anywhere in
  the page. The editor's zoom, the share of the assistant in the split and the turns the person has seen are held in `App.tsx`, above both views
- Panel tabs: `components/dashboard/PanelTabs.tsx` holds World and Assistant, which take the box of Edit Brains.
  While the panel is folded away, `WorldButton` stands in the editor's `topRow`, and the button for Assistant is the
  editor's own, given by `sidePanel` with an `outsideId`. In a `tight` window there are no tabs, and `sidePanel`
  has the assistant as its `content`. `useAssistantNews` of `assistant-panel` gives the dot. `components/MovableAssistant.tsx` renders the one
  `AssistantSidePanel` for as long as the editor is open, and moves its element between the tab and the editor
- Dashboard: `components/Sidebar.tsx` reads the store and holds what is folded; the sections are in
  `components/dashboard/` and keep no state, so `dashboard.spec.ts` calls them as functions. What a press has to
  remember is a ref the sidebar hands them. The populations' scale is in `population-scale.ts`. The chart draws
  `population-chart.ts`, a history the panel builds from the score snapshots it is given; nothing else polls the
  engine for it. The Dev Panel stands wherever World's cards are shown, and stays mounted behind the assistant; its VS Code bridge part follows
  `chrome.showBridgePanel` and the setting. Text is 13px at least, with sizes and widths in rem
- What a person does with projects is in `hooks/use-project-actions.ts`, used once in `App.tsx`: one change
  of project at a time, and a request made meanwhile does nothing. `hooks/use-project-notices.ts` tells of
  the changes they did not ask for by name
- Change of project: `services/live-brain-edits.ts` hands waiting edits over as the host is about to save (`onProjectSaving`). On
  `onProjectUnloading` it stops the assistant and drops its states, and `ProjectView.tsx` closes the brain editor. The store drops what it holds of a project there, and turns the bridge
  preference off for every project opened after the page has loaded
- The documentation page (`/docs`) does not call `store.initialize()`: it opens no project and leaves the
  tab's session as it is
- Assistant: `App.tsx` builds it with `createAssistant` from `@wendoo/assistant-panel`, which
  runs it in the page on the provider the person chose. `services/assistant-providers.ts` lists the
  providers, Hugging Face first where the build has a sign-in; folder mode lists only those reached with a
  key. Hugging Face is listed with a `session` over the page's one sign-in, read without the provider's
  code through `@wendoo/assistant-providers/hugging-face/access`. `App.tsx` drops every conversation when the
  person who is the identity leaves (`watchForLeaving`). A copied project holds brains with the ids of the
  original's, so what is kept by brain is kept by project too: the conversations, by the `scope` handed to
  `createAssistant`, and where the panel stands, by `brainKeyOf`. `AssistantSidePanel` mounts its
  `AssistantPanel`, and `SettingsDialog` its `AssistantSettings`, a row whose button opens the
  providers dialog over Settings; changes made there take effect at once and do not wait for Save.
  The panel stands only while a brain editor is open, so it gives a `signOutHindrance`. `ProjectView.tsx` hands
  the workspaces the open brain (`setEditedBrain`), whether or not the panel is mounted.
  Each provider's entry is imported dynamically inside its `load`, so the vendor SDK is a chunk of
  its own; import nothing from `@wendoo/assistant-providers/anthropic`, `/openai`,
  `/hugging-face` or `/local` statically. A
  pasted key is kept unless the provider refused it or could not be reached; whether its account can
  pay is found out by the first turn. The access to each provider is kept by
  `createBrowserProviderStorage` of `assistant-panel`, given the page's `CurrentIdentity` through
  `storageSignIn` (`services/identity.ts`): in `localStorage`, or in `sessionStorage` when the person asks not to be
  remembered. The provider in use is an entry of its own there, never a field of `AppSettings`, and is
  the one thing kept there of Hugging Face beside a mark that the person was told it spends their
  credit. Each entry is a person's, named with their provider id and user id, or shared, named with
  neither: what is given while nobody is signed in is shared by everyone who uses the browser, and a
  person's own stands over it. Folder mode has no sign-in, so its storage is given no identity. The
  app's other tabs are told of access saved or cleared and of a provider chosen through a
  `localStorage` entry that names the provider and whose entry it is, and never holds a credential. Never read a key or a token anywhere else, and never put one
  in `AppSettings`, a log, an export, or a usage event
- Identity: `services/page-identity.ts` creates the page's one Hugging Face session and its
  `CurrentIdentity` (`@wendoo/identity`); take both from there and create no other. The session it gives
  is wrapped by `watchAccountActs` (`services/account-acts.ts`), which tells of what is done through it
  (`onAccountAct`): that is how a person's own sign-in or sign-out is told from one the tab follows.
  `services/hugging-face-app.ts` holds the public client id. Without one the app offers no sign-in
  and shows no profile chip. `components/ProfileMenu.tsx` puts the identity on `ProfileChip` from
  `@wendoo/ui`, in `components/AppControls.tsx`, which home's header and the sidebar toolbar share; its
  menu is unavailable while a brain editor is open. `sign-in.html`, the second page of the build, is where a sign-in window comes back to; it
  loads `sign-in-page.ts` alone. The assistant runs on the same sign-in. The sign-in is kept under one storage entry the session reads and
  writes. Tokens go nowhere else: not in `AppSettings`, a log, an export or a usage event.
  `hooks/use-sign-out-notice.ts` follows the identity, not the projects, so it tells of every sign-out:
  that the browser is still signed in at the provider, with a way there
- Projects of a person: `main.tsx` hands the store the page's `CurrentIdentity`. The store starts in the
  collection of whoever is signed in (`projectCollectionIdOf`, `services/identity-projects.ts`), and
  app-host's `followProjectCollection` keeps to it from then on: at sign-in the open project goes along and
  leaves a copy among the shared ones, and any other change of person closes it. The store's
  `onProjectCollectionChange` reports each. The design is `docs/specs/profile-workspaces.md`
- Target facts: `services/ecosim-target-facts.ts` holds what an assistant is told of this app: the
  manifest, the module and the tile docs. The page, the rehearsal adapter and
  `scripts/assistant-runs` all take them from `ecosimTargetFacts(content)`. The page hands it
  `appTileDocContent` from `docs/docs-registry.ts`; code that runs in Node hands it
  `sourceTileDocContent()` from `docs/source-tile-docs.ts`
- Rehearsal: `src/rehearsal/` runs the world headlessly, with the starter project's brains, behind a
  `TargetAdapter`, for its specs and for the artifact `npm run build:headless` builds. Only `vite/config.headless.mjs` defines the
  content it is built with. The page loads none of it: `biome.json` refuses an import of it, or of
  `docs/source-tile-docs.ts`, from any other file under `src/` that is not a spec
- Phaser bridge: `PhaserGame.tsx` calls `StartGame()` from `game/main.ts`, passing the store
  through the Phaser registry and reporting scene brain state through a callback
- World and canvas: the world is `WORLD_WIDTH` by `WORLD_HEIGHT` (`brain/world-definition.ts`) in its own pixels.
  The canvas has the pixels of its place on the screen, set by `game/canvas-fit.ts`, and the Playground camera
  zooms from one to the other. Never read the world's size from `scene.scale` or the canvas, and take a pointer's
  place in the world from the camera. A sprite with a dense texture and a body comes from `addCircleSprite`:
  `setScale` on a Matter sprite scales the body too
- Drawing cost: a Phaser `Graphics` works out its triangles again on every frame. Draw a shape that stays
  the same from a texture, as `game/creature-drawing.ts` and `game/bubble-textures.ts` do, or as a `Polygon`,
  which keeps its triangles until its points change
- Slow machines: `game/drawing-steps.ts` decides from the frame times how fine the canvas is and whether the world is
  drawn 30 times a second; the rules are in `docs/specs/apps/ecosystem-sim.md` ("Drawing on Slow Machines"). Work done
  once a drawing goes by the time passed, never by the number of drawings, and may see two physics steps at a time. Tell
  the steps of a new kind of load through `Playground.drawingLoad`. To try them out, start Chrome with
  `--use-angle=swiftshader --enable-unsafe-swiftshader` and watch the console for `[drawing]`
- Ground: `game/ground-field.ts` states where the blobs are, and `game/ground-blobs.ts` draws them. The bounds by which
  `groundSquaresIn` sorts the squares have to hold for any change of the blobs' motion or fields; `ground-field.spec.ts`
  compares the two
- The home screen's WebGL context has no antialiasing: draw nothing there whose edge is a polygon's
- Physics: Matter.js, zero gravity, top-down 2D; actors use `Mover` from `brain/movement.ts`
  for steering. An actor steers only as its rules say; `move wander` alone keeps clear of obstacles
  and walls by itself
- Stepping: the scene runs one `Engine.tick` on the Matter world's `beforeupdate`, so exactly one before each
  physics step of 1/60 second, with the step's `delta` (the time scale included). Phaser's Matter runner takes
  zero, one or more steps on a screen refresh, so nothing that moves the simulation goes in the scene's
  `update`, which only draws. `game/scenes/playground-stepping.spec.ts` runs the real game in Node over
  `game/test-only-headless-game.ts`, at several refresh rates
- Thinking: a brain thinks 10 times in a second of simulation time, each creature at its own turns
  (`brain/think-turn.ts`), while energy, steering, bubbles and spawning run on every tick. The rules are in
  `docs/specs/apps/ecosystem-sim.md` ("Thinking"). An action must not count on being called on every tick: time a wait by
  `ctx.time`, tell an unbroken run of calls by `ctx.currentTick`, and give steering that aims somewhere a
  `turnFrom`. What a sensor reads of an event has to be kept until the creature's next think
- Obstacles and walls: `brain/barrier.ts` holds them as `Barrier`s, which `see` and `bump` sense and an
  `ActorRef` value or a rule's target can stand for. Code that reads a target handles both an `Actor`
  and a `Barrier` (`Referent`), and takes the point to act on from `aimPoint`
- Sides of sight: `brain/sight-side.ts` alone says where in front, left and right begin and end. An actor
  lies on one side; a barrier on every side its shape reaches. `nearestPointOn` in `brain/barrier.ts` asks it
  for user code
- Sounds: `brain/sounds.ts` is the one place a sound's notes and length are stated; add a sound at its end, run
  `npm run generate:ambient`, give it an icon `sound_<name>.svg`, and never rename or remove one. The drawing is centered in its view box, which is
  square or wider than high, and fits a circle about as wide as that box, since the sound bubble shows it in one.
  `Engine.playSound` and `Engine.audibleVoices` keep who is making which in simulation time, and nothing a brain does
  depends on whether a sound is audible
- Audible sounds: `game/sound-player.ts` follows the engine's sounds once a frame and plays them on a `SoundOutput`,
  whose one real implementation is `openSpeakers` (`game/sound-output.ts`). `StartGame` puts it in the game's registry;
  a game without one is silent, as the headless game and the home screen's world are. Play no audio past it, and
  test over `game/test-only-sound-output.ts`. Whether the browser blocks the sounds is known to the speakers alone;
  the UI reads it through `store.getSoundBlock`, and it is never written to the mute choice. The behavior is in `docs/specs/apps/ecosystem-sim.md` ("Audible Sounds")
- Nearby and far away: `brain/actions/distance.ts` holds the call-spec part, the limits and the choice of the nearest
  that `see` and `hear` share. The Detect library states the same limits for itself
- Actions that take time: `brain/actions/timing.ts` defines `until done` and `immediately` for any asynchronous action,
  and `brain/index.ts` registers their tiles. An action lists the ones it takes in its call spec and reads their slots; a comment or a docs page
  of either states the general meaning, and the action's own page says what it cuts off and what it does not. `play sound`
  cuts off a sound started without `immediately`, never one started with it
- Library API: what user TypeScript reaches is registered in `brain/type-system.ts`, `engine-context.ts` and
  `brain-context.ts`; run `npm run generate:ambient` after changing it, and describe it in `docs/specs/apps/ecosystem-sim.md`
  ("Library API"). The same command writes `lib/sounds.ts`, the `sounds` of the app's library, from `brain/sounds.ts`; never edit it by hand.
  A sensor sets its target through `setRuleTarget` / `clearRuleTarget`, and a library through
  `ctx.brain.setTargetActor`, never by writing the rule variables. Specs run compiled library code in a brain over
  `brain/test-only-library-stage.ts`
- Tile icons: SVGs in `public/assets/brain/icons/`, addressed through `ICON_BASE` from
  `brain/icon-base.ts`. Every tile the editor can show has an icon file there:
  `brain/editor/tile-visuals.spec.ts` walks them all and fails on a tile or data type without
  one, and on a file in the folder that nothing draws and its exact unused list omits
- All brain edits go through the Command Pattern with undo/redo (`BrainCommandHistory` in core)

## Folder Host Mode

Hosted by the VS Code extension's desktop folder mode, the app runs in a webview tab and the
project lives in a workspace folder. `services/folder-host-mode.ts` holds the app end; the
session contract is in `bridge-app.instructions.md` and the host end in
`vscode-extension.instructions.md`.

- `EcosimEnvironmentStore.create()` checks `isFolderHostMode()` (the `wendooHostMode=folder`
  URL parameter or the host-injected global) and, when set, opens the session with
  `connectEcosimFolderSession()` before anything else. A refused handshake rejects `create()`
  with `FolderSessionError` carrying the host's code (`PROTOCOL_VERSION_NEWER` when this build
  is newer than the extension).
- In folder mode the `ProjectManager` runs over the session's store with no Web Lock, and the
  host is created without a bridge URL, so there is no VS Code bridge. The browser path keeps
  IndexedDB, the lock, and the bridge.
- App data reaches `wendoo.json` through `ecosimFolderAppDataCodec`: brains as the manifest's
  `brains` key, and the desired counts (`DESIRED_COUNTS_KEY`) and obstacles (`OBSTACLES_KEY`)
  as the sim's chunk under `app["@wendoo/ecosim"]`, in the same shape a `.wendoo` export
  carries (`buildEcosimAppChunk` / `translateEcosimAppChunk` in `services/project-io.ts`).
- A folder project that stores no brains, no counts and no obstacles, as a fresh `wendoo.json` skeleton does,
  is given the starter project's three before it opens (`seedFolderProject` in `services/starter-project.ts`).
  One that stores any of them is given nothing.
- `initialize()` applies each host-observed change with `applyExternalProjectFileChange`. An
  external `wendoo.json` write also reconciles the brain cache, reloads the desired counts
  and obstacles, and notifies `onExternalProjectDataChange` listeners when a brain or the
  obstacles changed; the Playground scene swaps changed brains onto live actors
  (`Engine.reloadBrain`), which keep their variables and their page, and restarts when the obstacles changed.
  A brain that has an editing state takes the change as one step of its history
  (`LiveBrainEdits.replaceFromOutside`).
- Each compile's diagnostics go to the host (`createFolderCompileDiagnosticsPublisher`), and the
  compiler-controlled files are published at startup and on every change.
- Printing routes to the host (`store.printTransport`), which opens the document in the system
  browser; the webview sandbox blocks `window.print()`.
- There is no home screen: the project manager is created without `allowsNoProject`, so the folder's
  project is always open.
- `store.chrome` (`appChromeForMode`) gates the chrome: folder mode hides the Home and Settings
  buttons, Export in the project menu, the profile chip, the VS Code bridge and
  build-issues console of the Dev Panel, and the docs panel's links to standalone docs pages. The project
  menu with Libraries, the project rename, and the simulation panels stay.

## Analytics Events

Usage events go through the environment's telemetry provider. `main.tsx` creates it once per page
with `createUmamiTelemetryProvider()` from `analytics.ts`, hands it to `trackFirstInteraction` and `trackAccountActs`, and
passes it to `EcosimEnvironmentStore.create({ telemetry })`, which forwards it as
`AppEnvironmentHost`'s `telemetry` option; the host forwards that to core's
`createWendooEnvironment` (`TelemetryProvider` from `@wendoo/core/telemetry`, a do-nothing provider
when omitted), which exposes it as `env.telemetry`.

Each package owns the catalog of the events it reports and reports them through the provider the app
hands it. A catalog is an interface mapping each event name to its properties (`undefined` for
none), and the package reports through a tracker that core's `createTelemetryTracker<Catalog>()`
builds, so a name outside the catalog, or properties that do not match the event, do not compile.
The app's own catalog is `EcosimEventProps` in `analytics.ts`; its call sites report with
`store.track(name, props?)` (the store from `useEcosimEnvironment()`). The assistant panel's catalog is
`AssistantEventProps` in `@wendoo/assistant-panel`'s `src/assistant-events.ts`; `App.tsx` hands the
panel `env.telemetry` as the `telemetry` option of `createAssistant`. `@wendoo/bridge-app`'s catalog is
`HostEventProps` in its `src/host-events.ts`; `AppEnvironmentHost` reports it through `env.telemetry`
(see "Usage Events" in `bridge-app.instructions.md`). `@wendoo/ui`'s catalog is `BrainEditorEventProps` in its
`src/brain-editor/brain-editor-events.ts`; `buildBrainEditorConfig` hands the brain editor `env.telemetry` as the
config's `telemetry` (see "Usage Events" in `ui.instructions.md`).

On every host except a local one -- localhost, a name ending in `.localhost`, 127.0.0.1, [::1],
0.0.0.0, and an empty host -- the Umami provider injects the Umami Cloud script and reports each
event with exactly the properties it was given; on those local hosts it injects nothing and reports
nothing. It also injects nothing and reports nothing when the host set the `TELEMETRY_DISABLED_GLOBAL`
global (from `@wendoo/bridge-app`) to `true`, as the VS Code extension does when the person has
turned VS Code telemetry off. It never throws. While the Umami tracker is absent it holds up to 50
events (later ones are dropped) and delivers them in order when the script's `load` event fires or
at the next event that finds the tracker present; a blocked script never loads, so the held events
stay held. While events are held, a new event joins the end of the queue, and a held event leaves
it only once the tracker accepts it, so a tracker that throws keeps the unsent events held. An
event sent with nothing held that the tracker throws on is dropped. Properties hold machine values only -- archetype
ids, extension coordinates, numbers, booleans, stable codes -- never project names, brain contents, what the
person or the assistant said, file paths, or join codes. Events fire on success paths, never on
a cancel or a failure, except `assistant.provider.fail`, `assistant.turn.fail` and `bridge.fail`, which report a failure.

| Event | Owner | Fires when | Properties |
| --- | --- | --- | --- |
| `session.interact` | ecosim | the first pointer press or key press on the page, once per page load | -- |
| `account.sign-in` | ecosim | someone has signed in to the app in this tab, from the chip or the assistant, after an expiry too; adding a permission, a renewal and a reload send nothing | -- |
| `account.sign-out` | ecosim | someone has signed out of the app in this tab, from the chip or the providers dialog; an expiry, another person signing in, and a sign-out in another tab send nothing | -- |
| `sim.play` / `sim.pause` | ecosim | the round button of the dashboard pauses or resumes the simulation; the autoplay at load emits no `sim.play` | -- |
| `debug.toggle` | ecosim | the Debug Draw switch flips | `enabled` |
| `brain.edit` | ecosim | the brain editor shows a creature's brain, by Edit Brains or a tab, once for each creature and opening | `archetype` |
| `brain.submit` | ecosim | the first edit made since the editor opened on a creature's brain is stored in the project, once for each creature and opening; going to another tab and back is the same opening | `archetype` |
| `brain.edits` | ui | a burst of edits in the open brain editor ends: 60 seconds pass with no counted change, the page is hidden, or the editor closes; a burst counting nothing emits nothing | `userEdits` (history entries the user added, a batch once), `toolEdits` (entries the assistant's tool calls added), `undos` (entries either took back); redos, clears, and the editor's own changes count nothing |
| `assistant.open` | ecosim | the person opens the assistant panel, by its tab or in the brain editor | -- |
| `assistant.provider.select` | assistant-panel | another provider comes into use by what the person did in this tab: choosing it, setting it up, or signing in; a reload, another tab's choice, and a choice a change of person brings back send nothing | `provider`: its id |
| `assistant.provider.fail` | assistant-panel | access given in the assistant is not taken, looking for the models of a server included, or a sign-in begun there fails; one the person leaves or cancels, and a key or an address without the form of one, send nothing | `provider`; `code`: the `AccessFailure`, the panel's `AccessProblem` or `sign-in-failed` |
| `assistant.send` | assistant-panel | a request the person sent, or asked again, goes to the provider, once per request; one held for a sign-in counts when it is sent, and one taken back does not | `provider`: the id of the one in use |
| `assistant.turn.fail` | assistant-panel | a turn of the assistant fails, once per turn | `provider`: the id of the provider it ran on; `code`: the `ProviderErrorCode` it failed with, or `tool-failed` when the brain could not be reached |
| `project.select` | ecosim | a project chosen on the home screen opens, a copy of a shared one included | -- |
| `project.delete` | ecosim | a project is deleted from the home screen | -- |
| `project.new` | ecosim | a new project is created | -- |
| `project.example` | ecosim | the copy of an example chosen on the home screen has opened; `project.select` is not sent | `example`: its id |
| `project.import` | ecosim | an imported project opens | -- |
| `project.export` | ecosim | a project export downloads | -- |
| `vscode-bridge.enabled` | ecosim | the person turns the VS Code bridge switch on | -- |
| `vscode-bridge.disabled` | ecosim | the person turns the VS Code bridge switch off, or saves Settings with the bridge panel hidden while the bridge is on; a project switch that resets the preference emits nothing | -- |
| `bridge.paired` | bridge-app | the bridge is paired with VS Code for the first time, once per page load | -- |
| `bridge.fail` | bridge-app | a failure comes to hold the bridge down, once per failure | `code`: the failure's stable bridge session code |
| `extension.install` | bridge-app | a committed change adds an entry to the project's extensions map, by the person (`trigger` `user`) or by a `wendoo.json` edit from outside the app (`sync`); a dependency it pulls in emits nothing | `id` (coordinate), `source` (`embedded`, `catalog`, or `reference`), `trigger` |
| `extension.uninstall` | bridge-app | a committed change removes an entry from the project's extensions map | `id`, `source`, `trigger` |
| `extension.update` | bridge-app | a committed change gives an entry of the project's extensions map a different reference | `id`, `source`, `trigger` |
