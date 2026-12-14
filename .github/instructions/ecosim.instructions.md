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
npm test            # build:deps + build:headless, then tsx --test over src/**/*.spec.ts
```

`build:deps` runs `scripts/build-packages.js`, which walks this app's `file:` dependencies and
builds each in dependency order. Changes to `packages/core` require rebuilding it; the `predev`
and `prebuild` scripts handle that.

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
     `outputType` and, when they feed the DO side, a `capabilities` bitset from
     `brain/tileids.ts`.
   - `export const modifiers: ModifierTileInput[]` and `export const parameters:
     ParameterTileInput[]` for the tiles the call spec references.
3. Add the tile id strings to `TileIds` in `brain/tileids.ts`.
4. Register in `brain/index.ts` `createEcosimModule`, keeping the existing order: types, engine
   context, brain context, `registerHostSensor` calls, `registerHostActuator` calls,
   `registerModifiers`, `registerParameters`, then `registerTiles`. Add the new action's
   `modifiers` / `parameters` arrays to the spread lists.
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
const other = getActor(ctx, otherActorId);
const target = getTargetActor(ctx);
```

## Key Architecture Notes

- Brain module: `brain/index.ts` exports `createEcosimModule()`, the single `WendooModule`
  holding this app's types, contexts, host actions, and tiles (module id `"wendoo.ecosim"`)
- Environment: `services/ecosim-environment-store.ts` builds it with
  `createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] })` and owns the
  `AppEnvironmentHost` from `@wendoo/bridge-app`
- Brain editor config: `brain/editor/config.tsx` `buildBrainEditorConfig()` returns the
  `BrainEditorConfig`, wrapped in `BrainEditorProvider` in `App.tsx`
- Brain persistence: brains live in the project document, managed by the `ProjectManager` from
  `@wendoo/app-host` over an IndexedDB store in the browser, or over the folder session's
  workspace-folder store in folder host mode (below); `localStorage` holds only app settings
  and UI preferences
- Phaser bridge: `PhaserGame.tsx` calls `StartGame()` from `game/main.ts`, passing the store
  through the Phaser registry and reporting scene brain state through a callback
- Physics: Matter.js, zero gravity, top-down 2D; actors use `Mover` from `brain/movement.ts`
  for steering
- Tile icons: SVGs in `public/assets/brain/icons/`, addressed through `ICON_BASE` from
  `brain/icon-base.ts`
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
- `initialize()` applies each host-observed change with `applyExternalProjectFileChange`. An
  external `wendoo.json` write also reconciles the brain cache, reloads the desired counts
  and obstacles, and notifies `onExternalProjectDataChange` listeners when a brain or the
  obstacles changed; the Playground scene swaps changed brains onto live actors
  (`Engine.reloadBrain`) and restarts when the obstacles changed.
- Each compile's diagnostics go to the host (`createFolderCompileDiagnosticsPublisher`), and the
  compiler-controlled files are published at startup and on every change.
- Printing routes to the host (`store.printTransport`), which opens the document in the system
  browser; the webview sandbox blocks `window.print()`.
- `store.chrome` (`appChromeForMode`) gates the chrome: folder mode hides the project and
  workspace menus, the Settings button and dialog, the Dev Panel (VS Code bridge and
  build-issues console), and the docs panel's links to standalone docs pages. The Libraries
  button, the project rename, and the simulation panels stay.

## Analytics Events

Usage events go through the environment's telemetry provider. `main.tsx` creates it once per page
with `createUmamiTelemetryProvider()` from `analytics.ts`, hands it to `trackFirstInteraction`, and
passes it to `EcosimEnvironmentStore.create({ telemetry })`, which forwards it as
`AppEnvironmentHost`'s `telemetry` option; the host forwards that to core's
`createWendooEnvironment` (`TelemetryProvider` from `@wendoo/core/telemetry`, a do-nothing provider
when omitted), which exposes it as `env.telemetry`. Call sites report with
`store.track(name, props?)` (the store from `useEcosimEnvironment()`), typed by the closed catalog
`EcosimEventProps`, so a name outside it does not compile.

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
ids, numbers, booleans -- never project or workspace names, brain contents, file paths, join codes,
or PINs. Events fire on success paths, never on a cancel or a failure.

| Event | Fires when | Properties |
| --- | --- | --- |
| `session.interact` | the first pointer press or key press on the page, once per page load | -- |
| `sim.play` / `sim.pause` | the Play/Pause switch turns the simulation on or off; the autoplay at load emits no `sim.play` | -- |
| `sim.speed` | the Time Scale slider settles on a value | `speed` |
| `actor.count.change` | an archetype's Population slider settles on a value | `archetype`, `count` |
| `debug.toggle` | the Debug Draw switch flips | `enabled` |
| `brain.edit` | Edit Brain opens the brain editor | `archetype` |
| `brain.submit` | a brain the editor saved is stored in the project | `archetype` |
| `assistant.open` | the person opens the assistant panel in the brain editor | -- |
| `assistant.send` | the person sends an ask: typed, asked again, or an answer to the assistant | -- |
| `project.select` | a project picked in the project picker opens | -- |
| `project.delete` | a project is deleted from the project picker | -- |
| `project.new` | a new project is created | -- |
| `project.import` | an imported project opens | -- |
| `project.export` | a project export downloads | -- |
| `workspace.new` | a new workspace is committed by opening or creating its first project; closing the picker instead discards it and emits nothing | -- |
| `workspace.unlock` | a workspace unlocks with its PIN, from the lock screen or the workspace menu | -- |
| `workspace.lock` | a workspace locks from the workspace menu | -- |
