# Lamp

The minimal Wendoo host application, and the sample of the
[Integration Guide](../../INTEGRATION.md). A brain reads a button and lights a lamp.

```bash
npm install
npm run dev
```

| Page | Demonstrates |
| --- | --- |
| `/` | A host module, a running brain, the brain editor and the documentation sidebar |
| `/docs` | The standalone documentation page |
| `/vscode.html` | Project storage, tiles compiled from TypeScript, and the VS Code bridge |

`/vscode.html` connects to a relay on `localhost:6464`; see
[Running the relay locally](../../INTEGRATION.md#running-the-relay-locally).

## Source

| File | Contents |
| --- | --- |
| [src/lamp.ts](src/lamp.ts) | The `Lamp` context object, its module, and the starter brain |
| [src/LampApp.tsx](src/LampApp.tsx) | Providers, tick loop, editor dialog and documentation sidebar |
| [src/tile-presentation.ts](src/tile-presentation.ts) | Labels, icons and colors, shared by the editor and the documentation |
| [src/core-tile-icons.ts](src/core-tile-icons.ts) | Icons of the core language's tiles and types |
| [src/docs.ts](src/docs.ts) | The documentation registry, with pages for the lamp's tiles |
| [src/main.tsx](src/main.tsx) | Entry of `/` and `/docs`; stores the brain in `localStorage` |
| [src/compile-tiles.ts](src/compile-tiles.ts) | Compiles TypeScript tiles without a project host |
| [src/vscode/](src/vscode/) | Entry of `/vscode.html`, built on `AppEnvironmentHost` |
| [src/lamp.spec.ts](src/lamp.spec.ts) | Tests, run by `npm test` |

To start an application of your own from this sample, run
[scripts/create-app.js](../../scripts/create-app.js); see
[Start from the sample](../../INTEGRATION.md#start-from-the-sample).

Keep this project minimal. Write its references to the repository as `../../packages/` and
`../../scripts/` paths, and only in `package.json`, `tsconfig.json`, `vite.config.ts` and
`src/globals.css`: `create-app` rewrites those. The Integration Guide excerpts the source
files.
