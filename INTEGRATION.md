# Integration Guide

This guide covers embedding Wendoo in a TypeScript host application: executing
brains, mounting the React brain editor and documentation sidebar, compiling
user-authored TypeScript tiles at runtime, and synchronizing those sources with
VS Code.

The running example is [apps/lamp](apps/lamp/), a minimal host application whose module
registers one host sensor (`button`) and one host actuator (`light up`). Code blocks
headed by a file path are excerpts from it. CI builds and tests the project, and
[Start from the sample](#start-from-the-sample) describes how to copy it into your own
repository. [apps/ecosim](apps/ecosim/) is the full-scale reference integration.

## 1. Installation

There are two mutually exclusive ways to install Wendoo. Use option B if the host
application embeds any Wendoo UI: the brain editor, the documentation sidebar, or both.
Otherwise, use option A.

| | [Option A: npm](#option-a-npm) | [Option B: git submodule](#option-b-git-submodule) |
| --- | --- | --- |
| **Use it when** | The host embeds no Wendoo UI. It can still run brains, compile tiles and connect to VS Code | The host embeds `@wendoo/ui`, `@wendoo/docs`, or both |
| **Source of `@wendoo/*`** | The npm registry | `file:` dependencies on the submodule |
| **Build configuration** | None | Vite, TypeScript and Tailwind CSS |

`@wendoo/ui` and `@wendoo/docs` are source-only and are not published to npm. They track
the `@wendoo/core` source in the same commit, which can be ahead of the latest npm
release. With option B, every `@wendoo/*` package therefore comes from the submodule,
including the ones that npm also distributes. Do not combine the two options.

The remaining sections apply to both, except for
[section 3](#3-editor-and-documentation-components), which requires option B.

| Package | Provides | Option A | Option B |
| --- | --- | --- | --- |
| `@wendoo/core` | Brain model, compiler and VM | yes | yes |
| `@wendoo/ts-compiler` | TypeScript tile compiler ([section 4](#4-compiling-typescript-tiles)) | yes | yes |
| `@wendoo/app-host` | Project storage ([section 5](#5-vs-code-bridge)) | yes | yes |
| `@wendoo/bridge-app` | Environment host and VS Code bridge client ([section 5](#5-vs-code-bridge)) | yes | yes |
| `@wendoo/ui` | Brain editor for React ([section 3](#3-editor-and-documentation-components)) | no | yes |
| `@wendoo/docs` | Documentation sidebar for React ([section 3](#3-editor-and-documentation-components)) | no | yes |

### Option A: npm

```bash
npm install @wendoo/core

# Only if the host compiles TypeScript tiles (section 4)
npm install @wendoo/ts-compiler

# Only if the host connects to VS Code (section 5)
npm install @wendoo/ts-compiler @wendoo/app-host @wendoo/bridge-app
```

No further configuration is required. Continue with
[section 2](#2-runtime-integration).

### Option B: git submodule

Prerequisites: the Node.js version in this repository's [.nvmrc](.nvmrc), React 19, Vite 6
or later, and Tailwind CSS 4.

Do not install any `@wendoo/*` package from npm. The application declares them as `file:`
dependencies, so its own `npm install` links them from the submodule.

#### Repository layout

Add this repository as a git submodule in a sibling directory of the application
package:

```
my-project/
  app/                    your app
  external/wendoo-lang/   this repository, as a git submodule
```

```bash
git submodule add https://github.com/wendoo-lang/wendoo-lang external/wendoo-lang
npm --prefix external/wendoo-lang run install:packages
```

`install:packages` runs `npm install` in each package directory. Do not nest the
submodule inside the application package. npm then treats the linked packages as
part of the application's own dependency tree, and each `npm install` prunes their
`node_modules`.

#### Start from the sample

`create-app` copies [apps/lamp](apps/lamp/) into a new directory and points its relative
paths at the submodule:

```bash
node external/wendoo-lang/scripts/create-app.js app
cd app
npm install
npm run dev
```

The dev server serves the lamp at `/`, its documentation at `/docs`, and the variant with
TypeScript tiles and the VS Code bridge at `/vscode.html`.

To add Wendoo to an existing application, port the configuration described below instead.

#### package.json

[package.json](apps/lamp/package.json) declares each `@wendoo/*` package as a `file:`
dependency, and builds them through a hook. In the created application:

```json
"scripts": {
  "build:deps": "node ../external/wendoo-lang/scripts/build-packages.js .",
  "predev": "npm run build:deps"
},
"dependencies": {
  "@wendoo/core": "file:../external/wendoo-lang/packages/core",
  "@wendoo/ui": "file:../external/wendoo-lang/packages/ui"
}
```

`build:deps` walks the graph of `file:` dependencies and builds each package that has a
build step, in topological order. Builds are incremental, keyed on a hash of each
package's inputs.

Re-run `install:packages` whenever the submodule's commit changes.

#### Vite

```typescript
// apps/lamp/vite.config.ts
export default defineConfig({
  plugins: [react(), uiPlugin()],
  resolve: {
    alias: {
      "@wendoo/docs": fromHere("../../packages/docs/src"),
      "@wendoo/ui": fromHere("../../packages/ui/src"),
    },
  },
  optimizeDeps: {
    exclude: ["@wendoo/core"],
  },
});
```

- `resolve.alias` maps the source-only packages to their `src` directories, so that
  both the barrel export and subpath imports resolve.
- `uiPlugin()` serves the package's bundled fonts (Roboto Mono and Latin Modern Math)
  in development, emits them as build assets, and rewrites the `url()` references in
  the CSS.
- `optimizeDeps.exclude` keeps `@wendoo/core` out of dependency pre-bundling.
- `@vitejs/plugin-react` sets `resolve.dedupe` for `react` and `react-dom`. This is
  required, because each linked package has its own React in `node_modules`. Set
  `resolve.dedupe` explicitly if you do not use the plugin.

#### TypeScript

[tsconfig.json](apps/lamp/tsconfig.json) uses `"moduleResolution": "bundler"` and
`"jsx": "react-jsx"`, and maps the source-only packages and React's type declarations:

```json
"paths": {
  "react": ["./node_modules/@types/react"],
  "react/*": ["./node_modules/@types/react/*"],
  "react-dom": ["./node_modules/@types/react-dom"],
  "react-dom/*": ["./node_modules/@types/react-dom/*"],
  "@wendoo/docs": ["../external/wendoo-lang/packages/docs/src/index.ts"],
  "@wendoo/docs/*": ["../external/wendoo-lang/packages/docs/src/*"],
  "@wendoo/ui": ["../external/wendoo-lang/packages/ui/src/index.ts"],
  "@wendoo/ui/*": ["../external/wendoo-lang/packages/ui/src/*"]
}
```

The `react` and `react-dom` mappings force a single set of React type declarations.
Without them, the linked packages resolve their own copies of `@types/react`, and
structurally identical types such as `Ref` fail to unify.

#### Tailwind CSS

```css
/* apps/lamp/src/globals.css */
@import "tailwindcss";
@import "../../../packages/ui/src/ui.css";
@source "../../../packages/ui/src";
@source "../../../packages/docs/src";
```

The `@source` directives register the package sources with Tailwind's class detection.
The components reference design tokens that the host must define as theme variables,
among them `--color-background` and `--color-brain-rule-from`. The `@theme` block in
[globals.css](apps/lamp/src/globals.css) defines the complete set; override its values to
match your application. PostCSS runs the `@tailwindcss/postcss` plugin.

#### Static assets

The packages load `question_mark.svg`, `page.svg` and `brain2.svg` from
`assets/brain/icons/`, resolved against Vite's `base`. The sample serves them from
[public](apps/lamp/public/assets/brain/icons/), with the icons of the core tiles.

---

## 2. Runtime integration

A `WendooModule` registers the host's types, sensors, actuators and operators.
`createWendooEnvironment` installs an ordered list of modules and returns the
`WendooEnvironment` that owns the type registry, the tile catalogs and every brain
created from it. `coreModule()` registers the core language and must be included.

```typescript
// apps/lamp/src/lamp.ts
/** Registers the lamp's sensor and actuator with an environment. */
export function lampModule(): WendooModule {
  return {
    id: "lamp",
    install(api) {
      api.registerHostSensor(
        createHostSensor({
          key: "lamp.button",
          actionId: TARGET_ACTION_ID_BASE,
          fnId: TARGET_FUNC_ID_BASE,
          callDef: noArguments,
          outputType: CoreTypeIds.Boolean,
          fn: { exec: (ctx) => (lampOf(ctx).isButtonPressed ? TRUE_VALUE : FALSE_VALUE) },
          metadata: { label: "button", iconUrl: "/icons/button.svg" },
        })
      );
      api.registerHostActuator(
        createHostActuator({
          key: "lamp.light",
          actionId: TARGET_ACTION_ID_BASE + 1,
          fnId: TARGET_FUNC_ID_BASE + 1,
          callDef: noArguments,
          fn: {
            exec: (ctx) => {
              lampOf(ctx).isLit = true;
              return VOID_VALUE;
            },
          },
          metadata: { label: "light up", iconUrl: "/icons/light.svg" },
        })
      );
    },
  };
}
```

An environment is then created once, and shared by every brain:

```typescript
// apps/lamp/src/main.tsx
const environment = createWendooEnvironment({ modules: [coreModule(), lampModule()] });
```

- `ctx.data` is the value passed as `context` to `createBrain`. It is untyped, so
  narrow or cast it at the boundary.
- `key` must be unique across the environment. The tile id is derived from it.
- `actionId` and `fnId` are part of the compiled program's ABI. Allocate them
  upward from `TARGET_ACTION_ID_BASE` and `TARGET_FUNC_ID_BASE`; ids below those
  bases are reserved for core. Once assigned, an id must never be changed or reused.
- `callDef` is the call spec: the grammar of arguments the action accepts. Compose
  it from `param`, `mod`, `optional`, `choice`, `bag` and the other builders.
- `exec` runs synchronously on the VM and returns a `Value`. For an asynchronous
  action, set `isAsync: true`; `exec` then receives an `AsyncHandle` to settle.
- `metadata` supplies the default `label` and `iconUrl` of the tile.

Import from `@wendoo/core/app`, the entry point that re-exports the
application-facing API.

### Brain lifecycle

```typescript
const brain = environment.createBrain(brainDef, { context: lamp });

brain.startup();
brain.think(now); // once per tick
brain.dispose();
```

- `brainDef` is a `BrainDef`, normally produced by the editor or deserialized from
  storage. `starterBrain` in [lamp.ts](apps/lamp/src/lamp.ts) constructs one in code.
- `createBrain` compiles and links the definition. It throws a `BrainBuildError`
  when the brain has error-severity diagnostics.
- `startup()` activates the first page.
- `think(currentTime)` executes one tick: it applies a pending page change, then
  evaluates the active page's rules. `currentTime` is in milliseconds and must be
  monotonically non-decreasing; `performance.now()` and the
  `requestAnimationFrame` timestamp both qualify.
- `dispose()` releases the brain's runtime state. Call it when the owning object is
  destroyed.

### Serialization

```typescript
// apps/lamp/src/main.tsx
function loadBrain(): BrainDef {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === null) return starterBrain(environment);
  return environment.deserializeBrainJsonFromPlain(JSON.parse(saved), PROJECT_ID) as BrainDef;
}

function saveBrain(brainDef: BrainDef): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(encodePersistedBrainJson(brainDef, PROJECT_ID)));
}
```

`encodePersistedBrainJson` stores identifiers relative to its second argument, the
namespace of the project that owns the brain. Pass the same namespace to
`deserializeBrainJsonFromPlain`, which runs each module's `migrateBrainJson` before
decoding.

---

## 3. Editor and documentation components

[LampApp.tsx](apps/lamp/src/LampApp.tsx) composes the providers, the editor dialog, the
documentation sidebar and the running lamp. The provider order is significant:

```
DocsSidebarProvider
  BrainEditorProvider      reads useDocsSidebar() to build its config
    host application
    BrainEditorDialog
  DocsSidebar
  Toaster                  required: the editor reports through toasts
```

The brain runs in an effect, one tick per animation frame:

```typescript
// apps/lamp/src/LampApp.tsx
brain.startup();
let frame = requestAnimationFrame(function tick(now) {
  beforeTick?.();
  lamp.current.isLit = false;
  brain.think(now);
  setIsLit(lamp.current.isLit);
  frame = requestAnimationFrame(tick);
});
return () => {
  cancelAnimationFrame(frame);
  brain.dispose();
};
```

`lamp.current` is a mutable object shared with the brain through `context`. The loop
clears `isLit`, calls `think`, and then copies the result into React state. Changing
`brainDef` disposes the running brain and creates another.

### BrainEditorConfig

`BrainEditorProvider` supplies a `BrainEditorConfig` through React context:

```typescript
// apps/lamp/src/LampApp.tsx
const { openDocsForTile, isOpen, toggle, close } = useDocsSidebar();
const config = useMemo<BrainEditorConfig>(
  () => ({
    ...tilePresentation,
    brainServices: environment.brainServices,
    tileCatalogs: environment.tileCatalogs(),
    customLiteralTypes: [],
    onTileDocs: openDocsForTile,
    docsIntegration: { isOpen, toggle, close },
  }),
  [environment, openDocsForTile, isOpen, toggle, close]
);
```

A working integration sets the following fields:

| Field | Type | Description |
| --- | --- | --- |
| `brainServices` | `BrainServices` | Typed as optional, but the dialog dereferences it when it opens without a `srcBrainDef` and when it loads a brain from a file |
| `tileCatalogs` | `readonly ITileCatalog[]` | The catalogs that the tile picker queries |
| `dataTypeNames` | `ReadonlyMap<string, string>` | Display name by type id |
| `dataTypeIcons` | `ReadonlyMap<string, string>` | Icon URL by type id |
| `customLiteralTypes` | `ReadonlyArray<CustomLiteralType>` | Formatting, parsing and input fields for literals of host-defined types; may be empty |
| `resolveTileVisual` | `(tile: IBrainTileDef) => TileVisual \| undefined` | Label, icon and WHEN/DO colors of a tile. When omitted, tiles render in the gray fallback style |

Keep the config referentially stable. Every change of its identity re-renders all
consumers of the context.

The label and color logic is shared with the documentation components, in
[tile-presentation.ts](apps/lamp/src/tile-presentation.ts). Core tiles carry no icons, so
the host maps their ids to icons of its own;
[core-tile-icons.ts](apps/lamp/src/core-tile-icons.ts) does so for the whole core
language. The optional fields are documented on the interface in
[BrainEditorContext.tsx](packages/ui/src/brain-editor/BrainEditorContext.tsx).

### BrainEditorDialog

The dialog is controlled through `isOpen` and `onOpenChange`. It edits a working copy
and never mutates `srcBrainDef`. It has two session modes:

- **Modal** (the default). Confirming calls `onSubmit` with a detached `BrainDef`. The
  dialog does not close itself on submit, so the handler must set `isOpen` to false.
  Cancelling calls `onOpenChange(false)`, after a confirmation if there are unsaved
  edits.
- **Continuous** (`continuous: true`). There is no submit step. Each edit is reported
  through `onChange`, or through a `BrainEditingState` that the host owns. Ecosim and
  the micro:bit editor use this mode.

The props are documented in
[BrainEditorDialog.tsx](packages/ui/src/brain-editor/BrainEditorDialog.tsx).

### Documentation registry

```typescript
// apps/lamp/src/docs.ts
const meta: readonly AppTileDocMeta[] = [
  { tileId: BUTTON_TILE_ID, tags: ["input"], category: "Sensors", contentKey: "button" },
  { tileId: LIGHT_TILE_ID, tags: ["output"], category: "Actuators", contentKey: "light" },
];

const content = {
  button: "# Button\n\nTrue while the button is held down.",
  light: "# Light Up\n\nLights the lamp for the current frame.",
};

export const docsRegistry = buildDocsRegistry({ appTiles: { meta, content } });
```

`buildDocsRegistry()` returns a `DocsRegistry` populated with the core language
documentation, merged with the entries passed as `appTiles` and `appPatterns`. Tile
entries are keyed by tile id, and `contentKey` indexes the `content` record. To source
the content from Markdown files, build that record with `import.meta.glob`, as
[docs-registry.ts](apps/ecosim/src/docs/docs-registry.ts) does in ecosim.

`DocsSidebarProvider` and `DocsPage` accept the same `tileCatalog`,
`resolveTileVisual` and type maps as the editor. Without a `tileCatalog`, entries are
listed by raw tile key.

`DocsPage` renders the registry as a standalone page, and synchronizes the current
entry with the URL under `/docs`. Mount it from your router, as
[main.tsx](apps/lamp/src/main.tsx) does by path.

---

## 4. Compiling TypeScript tiles

`@wendoo/ts-compiler` compiles sensors, actuators and shapers written in TypeScript
to Wendoo bytecode. The output is a `CompiledActionBundle`, which an environment
applies at runtime.

The sample wraps the compiler in one function:

```typescript
// apps/lamp/src/compile-tiles.ts
const compiler = createWorkspaceCompiler({
  environment,
  projectNamespace: projectId,
  mounts: [declarationMount([{ path: "wendoo.core.d.ts", content: coreDeclarations }])],
});
compiler.replaceWorkspace(
  new Map([...sources].map(([path, content]) => [path, { kind: "file", content, etag: path, isReadonly: false }]))
);

const result = compiler.compile();
if (result.bundle) {
  environment.replaceActionBundle(result.bundle);
}
return result;
```

- **Workspace.** `replaceWorkspace` takes a full snapshot, a map from path to file or
  directory entry. Use `applyWorkspaceChange` for incremental edits.
- **Mounts.** A declaration mount adds ambient `.d.ts` files to the program.
  `wendoo.core.d.ts`, published in `@wendoo/core/lib`, declares the `"wendoo"` module.
  Import it as a string with Vite's `?raw` suffix, or read it from disk. To expose
  host-defined types to tile authors, mount their declarations as well. Ecosim
  generates its own in
  [generate-ambient.ts](apps/ecosim/scripts/generate-ambient.ts).
- **Diagnostics.** `result.files` maps each path to its diagnostics. `result.bundle` is
  undefined only when no file produced a program.
- **Stable ids.** Each tile declaration needs a persistent `id`, which brains reference.
  The compiler mints one for any declaration that lacks it, and returns the updated
  source in `result.projectResult.sourceRewrites`. Persist those rewrites. Otherwise the
  next compile mints a different id, and existing brains lose the reference.
- **Invalidation.** `replaceActionBundle` returns the `changedActionKeys` and the
  `invalidatedBrains` whose linked actions changed. Invalidated brains are not rebuilt
  automatically. Call `environment.rebuildInvalidatedBrains()` between ticks.

[lamp.spec.ts](apps/lamp/src/lamp.spec.ts) exercises id minting, diagnostics and
rebuilding after a recompile.

---

## 5. VS Code bridge

The [VS Code extension](https://marketplace.visualstudio.com/items?itemName=wendoo.wendoo-vscode-extension)
lets users author tiles for a running host application from VS Code for the Web. Both
ends open a WebSocket to a relay server, which pairs them by join code and forwards
file changes in both directions. Compilation runs in the host application, which
publishes diagnostics back to the editor.

`AppEnvironmentHost` composes the `ProjectManager`, the environment, the workspace
compiler and the bridge connection. It persists minted tile ids and applies each
compiled bundle. It constructs its own `WendooEnvironment`, exposed as `host.env`; do not
create a second one.

The sample's second page, `/vscode.html`, runs the same `LampApp` on this host.

```typescript
// apps/lamp/src/vscode/host.ts
const mounts = [declarationMount([{ path: "wendoo.core.d.ts", content: coreDeclarations }])];

export async function createLampHost(): Promise<AppEnvironmentHost> {
  const store = await createIdbProjectStore(STORAGE_PREFIX);
  const host = new AppEnvironmentHost({
    projectManager: new ProjectManager(store, {
      filesystemOptions: { shouldExclude: (path) => isCompilerControlledPath(path, mounts) },
      lock: createWebLocksProjectLock(STORAGE_PREFIX),
    }),
    modules: [coreModule(), lampModule()],
    mounts,
    bridgeUrl: "localhost:6464",
    loadBindingToken: () => localStorage.getItem(BINDING_TOKEN_KEY) ?? undefined,
    saveBindingToken: (token) => localStorage.setItem(BINDING_TOKEN_KEY, token),
  });
  await host.initialize("Lamp");
  return host;
}
```

`shouldExclude` keeps compiler-controlled files, such as the mounted declarations and
the generated `tsconfig.json`, out of project storage. `createWebLocksProjectLock`
prevents two tabs from opening the same project.

Call `host.connectBridge()` to open the connection, and present the join code to the
user:

```tsx
// apps/lamp/src/vscode/BridgePanel.tsx
const status = useSyncExternalStore(host.subscribeToBridgeStatus, host.getBridgeStatusSnapshot);
const joinCode = useSyncExternalStore(host.subscribeToBridgeJoinCode, host.getBridgeJoinCodeSnapshot);
```

Each `subscribeTo*` method returns an unsubscribe function and pairs with a
`get*Snapshot` getter, following the contract of `useSyncExternalStore`.

The binding token re-establishes the pairing in a later session without a new join
code. Persist it through `saveBindingToken`, and return it from `loadBindingToken`.

After a compile, call `host.flushPendingBrainRebuilds()` between ticks to rebuild the
brains that it invalidated; the sample calls it from `LampApp`'s `beforeTick`.
`host.saveBrainForKey` and `host.loadBrainFromProject` persist brains in the active
project.

### Running the relay locally

The relay server is [apps/vscode-bridge](apps/vscode-bridge/), and runs from a checkout of
this repository. With option B, that is the submodule. With option A, clone the repository
and run `npm run install:packages` in it first.

```bash
cd external/wendoo-lang/apps/vscode-bridge   # or the same path in your clone
npm install
npm run build:deps
npm run build

cp .env.example .env
npm start
```

`.env.example` sets the port to 6464 and a development value for
`BRIDGE_BINDING_SECRET`, which signs binding tokens. Set a random secret in any deployed
instance.

`bridgeUrl` is a host with an optional port and no scheme: the client uses `ws://` for
loopback hosts and `wss://` for all others. Set the `wendoo.bridgeUrl` setting in VS Code
to the same value.

---

## Troubleshooting

These apply to option B.

**`build:deps` reports that a package "is not linked into node_modules"**
-- The package's dependencies are not installed. Run
`npm --prefix external/wendoo-lang run install:packages`. If the error returns after
each `npm install`, the submodule is nested inside the application package; see
[Repository layout](#repository-layout).

**TS2307: cannot find module `@wendoo/core/app`**
-- `@wendoo/core` has not been built. Run `npm run build:deps`.

**TS2322: "Two different types with this name exist, but they are unrelated"**
-- Multiple copies of `@types/react` are in the program. Add the `react` and
`react-dom` mappings to `compilerOptions.paths`.

**React throws "Invalid hook call"**
-- Multiple React instances are bundled. Use `@vitejs/plugin-react`, or set
`resolve.dedupe` to `["react", "react-dom"]`.

**Editor or documentation components render unstyled**
-- The `@source` directives or the `@theme` tokens are missing from `globals.css`.

**Tiles render gray with a question mark icon**
-- `BrainEditorConfig.resolveTileVisual` is not set, or returns no `colorDef` and
`iconUrl`.

**Tile labels render in a fallback font**
-- `uiPlugin()` is missing from the Vite configuration.

**"useBrainEditorConfig must be used within a BrainEditorProvider"**
-- An editor component is mounted outside `BrainEditorProvider`. When the config
depends on `useDocsSidebar()`, the provider must itself be a descendant of
`DocsSidebarProvider`.
