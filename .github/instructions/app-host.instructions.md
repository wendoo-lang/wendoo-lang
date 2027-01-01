---
applyTo: "packages/app-host/**"
---

<!-- Last reviewed: 2026-04-20 -->

# app-host -- Rules & Patterns

Project management, project file storage, and persistence for Wendoo host
apps. Apps (e.g. `apps/ecosim`) depend on this package for named projects held
in project collections, in-memory project file systems, and IDB-backed
persistence. No dependency on `bridge-app`, `bridge-client`, or
`bridge-protocol`.

## Build & Scripts

```
npm run build      # tsc --build (outputs to dist/)
npm run typecheck   # tsc --noEmit
npm run check      # biome check --write
npm test           # tsx --test (node:test runner)
```

After changes, run all three: `npm run typecheck && npm run check && npm test`.
Then rebuild (`npm run build`) so downstream consumers see updated types.
Downstream packages (bridge-app, sim) use composite project references, so
`npx tsc --build` in app-host must succeed before they can typecheck.

## Source Layout

```
src/
  index.ts                        # barrel (all public exports)
  project-manager.ts              # ProjectManager class -- project lifecycle
  project-manager.spec.ts         # tests
  project-store.ts                # ProjectStore interface
  idb-project-store.ts            # IndexedDB implementation of ProjectStore
  project-collection.ts           # ProjectCollection type, the default id, and a person's id
  project-collection-broadcast.ts # messages to other tabs: a project deleted, a project list changed
  project-collection-following.ts # keeps the manager on the project collection an app wants
  project-manifest.ts             # ProjectManifest type
  project-name.ts                 # names for a new project and for a copy, free among those taken
  project-lock.ts                 # Web Locks API for multi-tab safety
  project-file-system.ts          # ProjectFileSystem interface
  project-file-snapshot.ts        # ProjectFileSnapshot, ProjectFileChange types
  in-memory-project-file-system.ts # InMemoryProjectFileSystem implementation
  wendoo-json.ts               # wendoo.json parse/serialize
  wendoo-json.spec.ts
  wendoo-json-sync.ts          # sync manifest <-> wendoo.json in project files
  wendoo-json-sync.spec.ts
  project-io.ts                   # `.wendoo` documents: export, read, create a project from one
```

## Key Exports

- `ProjectManager` -- manages project lifecycle: create, open, switch, close,
  delete, duplicate, copy to another collection, move there leaving a copy, and switch
  collection. Owns
  the active project's file system and coordinates debounced auto-save to the
  store on any project file change.
- `ProjectStore` -- interface for project collections by id and for CRUD on
  projects, project files, and app data. Implemented by `createIdbProjectStore`
  (IndexedDB).
- `ProjectFileSystem` -- interface for an in-memory filesystem: `exportSnapshot`,
  `applyRemoteChange`, `applyLocalChange`, `onLocalChange`, `onAnyChange`,
  `flush`. Implemented by `createInMemoryProjectFileSystem`.
- `ProjectFileChange` -- discriminated union (write, delete, rename, mkdir, rmdir,
  import) describing a single filesystem mutation.
- `ProjectManifest` -- id, collection, timestamps, and the fields kept in sync with
  `wendoo.json`: name, version, identity, description, thumbnail, extensions and targets.
- `followProjectCollection` -- keeps the manager on the collection an app names, which may
  change at any time, and says what became of the open project.
- `profileProjectCollectionId` -- the id of the collection of one signed-in person,
  from the ids the app hands it. This package knows nothing else of sign-in.
- `createWebLocksProjectLock` -- prevents the same project from being opened in
  multiple browser tabs.
- `nextProjectName` / `freeProjectName` -- the name for a new project, "Project" and a number, and the
  name for a copy, each free among the names already taken.
- `readProjectDocument` / `createProjectFromDocument` / `importProjectDocument` -- validate and
  extract a `.wendoo` document, create a project from its text (under a name the caller may
  give), and do so from a file a person chose. Each is built on the one before, so validation and
  extraction are in `readProjectDocument` alone. None opens the project.
- `syncManifestToWendooJson` / `diffWendooJsonToManifest` -- keep the
  `wendoo.json` file in sync with the project manifest.

## Architecture

### Project file lifecycle

`ProjectManager.openInternal` creates a fresh `ProjectFileSystem` and populates
it from the store's saved snapshot via an `import` change. On project close or
switch, `closeInternal` saves the current snapshot back to the store.

### Project collections

A project belongs to one `ProjectCollection`, a group of projects named by an
id. `getOrCreateProjectCollection` returns the collection with an id and creates
it if absent, in one transaction. The manager works in one collection at a
time: the one given to `init`, `DEFAULT_PROJECT_COLLECTION_ID` when none is, then
the one given to `switchProjectCollection` or `moveLeavingCopy`.
`watchProjectListForCollection` and `copyProjectToCollection` reach a collection
that is not the active one. Watched lists follow what other tabs create, rename, copy
and delete, by the `project-list-changed` and `project-tombstoned` broadcasts.

`moveLeavingCopy` takes the open project along to another collection and leaves a
copy where it was. It runs in the queue, but is no change of project: the handler's
`save` runs and neither `unload` nor `load`, and the id, file system object and lock
stay. The store does it in one transaction (`moveProjectLeavingCopy`): the copy gets the
new id and keeps the rest, timestamps included. Code that holds a manifest across an
await takes the collection id from `activeProject` afterwards, never from what it held.

`followProjectCollection` is how an app with sign-in uses the two: from the default
collection, which everyone shares, the open project goes along; between any others it
closes. It takes one change at a time, each to the collection wanted when its turn
comes. A change that fails for want of a save is tried again once another project or
none is open.

### No project open

With the option `allowsNoProject` the manager opens a project only when asked to, or to
restore the tab's session. It creates none by itself, and it keeps no last-opened
record. A close, a switch of collection and the deletion of the open project end with
none open. A project whose handler fails to load it is let go of again. Without the
option, which is the default, a project is always open after `init`.

### Changes of project

Every change of the open project -- `init`, `open`, `create`, `close`,
`switchProjectCollection`, and leaving a deleted project -- and `moveLeavingCopy` run in
the manager's one queue (`enqueue`), each after the one before has settled. This
is the only place changes are ordered.

The app's environment takes part through the `ProjectTransitionHandler` given to
`init`: `save` and `unload` for the outgoing project, then `load` for the one just
opened, if any. `unload` and `load` are told the `ProjectChangeReason`. The next
change waits for `load`. Nothing a handler awaits may itself wait for a change of project.

Deleting a project tombstones it and tells the app's other tabs. A tab told of a
deletion, or whose write fails, queues a check of the project open when the check
runs. If it is gone it closes with the reason `deleted`, and another opens unless the
app allows no project open. The deleted one stays `activeProject` until then, so writes
to it are rejected by the store (`PROJECT_NOT_FOUND`) and never reach the next project.
A save that fails because its project was deleted does not stop the change under way.

Work that awaits between touching the open project's state runs in `whileOpen`,
which holds changes off and does not run the work for a project no longer open.

### Project restore

`ProjectManager.init` makes the collection it is given, or the default one, active.
With `allowsNoProject` it opens the project of the tab session, step 1 below, or none.
Otherwise it opens a project of the collection, taking the first of these that exists
and is not open in another tab:

1. the project of the tab session (`getProjectSession`, kept in
   `sessionStorage`), so a reload restores what that tab had open; a session
   that names another collection is ignored;
2. the collection's last opened project (`getLastOpenedProject`, kept in
   `localStorage` under a key that carries the collection id), which the manager
   writes on every project open;
3. any project of the collection.

When there is none, it creates one, and `switchProjectCollection` opens a project of
the target collection by the same order from step 2.

### Store transactions

A write in `idb-project-store` that depends on what is stored reads and writes
in one transaction, so concurrent writes, from any tab, neither lose a field nor
bring back a tombstoned project. The database is
`<keyPrefix>-project-store`, at version 1.

### Auto-save

`ProjectManager` subscribes to `filesystem.onAnyChange()` and debounces writes
to the store (default 2s). This ensures project file mutations (remote file changes
from the bridge, local edits) survive page reloads without requiring explicit
save. The debounce timer is cleared on project close to avoid stale writes.

`flushAutoSave` cancels the pending debounce and writes immediately, and
`dispose` starts one so every teardown path persists the debounce window.
Host apps flush when the page goes hidden (`visibilitychange` to hidden) and
dispose on `pagehide`, so a backgrounded or closed tab does not drop edits made
inside the debounce window. What the flush can promise is bounded by the store:
`idb-project-store` reads before it writes, so a flush issued as the page is
torn down is best-effort, while a flush in a still-running hidden page
completes normally.

`saveAppData` writes at once. It hands the write to the store before it returns,
for the project open at the call, so an app that delays an app-data write
flushes it when the project unloads and it lands in its own project. A caller
that awaited something since it chose what to write passes the project's id.
`loadAppData` and `deleteAppData` take a project's id too, and with it reach a
project that is not open. Deleting a project keeps its app data; an app that wants
a value gone removes it with `deleteAppData` after the deletion.

### wendoo.json filtering

`wendoo.json` is a generated file synthesized from the project manifest.
`idb-project-store` strips it from project file snapshots before persisting to
avoid storing derived data.

## Testing

Tests use `node:test` and `node:assert/strict`. Test files are colocated with
source (`*.spec.ts`) and excluded from the build tsconfig.

Current test files:
- `idb-project-store.spec.ts` -- IndexedDB ProjectStore behavior
- `project-manager.spec.ts` -- ProjectManager lifecycle, auto-save, events
- `project-collection-following.spec.ts` -- followProjectCollection over a real store
- `project-name.spec.ts` -- free names for new projects and copies
- `wendoo-json.spec.ts` -- parse/serialize round-trips
- `wendoo-json-sync.spec.ts` -- manifest <-> wendoo.json sync

## Rules

- Zero dependencies on bridge-protocol, bridge-client, or bridge-app. This
  package is a foundation layer that host apps and bridge-app build on.
- All exports go through `src/index.ts`. Consumers import from
  `@wendoo/app-host`.
- `ProjectFileSystem` is storage-agnostic. The in-memory implementation has no
  persistence logic; persistence is handled by `ProjectManager` + `ProjectStore`.
- Use `import type` for type-only imports.
- `InMemoryProjectFileSystem` fires `onAnyChange` listeners for both remote and local
  changes. `onLocalChange` fires only for `applyLocalChange`.
