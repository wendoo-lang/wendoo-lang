<div align="center">
  <a href="https://wendoo.com"><img src="./branding/wendoo-banner.png" alt="Wendoo" width="100%"></a>
</div>

# Wendoo

Wendoo is a tile-based programming language for robots, game characters and
anything else that reacts. A program is called a **brain**, and it is made of
rules: WHEN this happens, DO that.

This brain makes a [Cutebot](https://github.com/wendoo-lang/lib-elecfreaks-cutebot)
follow a line:

<div align="center">
  <img src="./assets/line-follower.png" alt="Rule 1: when the left and right line sensors see the line, drive slowly. Rule 2: else, when the left sensor sees it, turn left slowly. Rule 3: else, when the right sensor sees it, turn right slowly." width="80%">
</div>

- **Tiles** are the words of the language. Sensors read the world, actuators act
  on it, and others fill in the details: which way, how fast, how near. The
  editor offers only the tiles that fit at each place in a rule.
- **Rules** are checked from top to bottom, many times a second. Every rule whose
  WHEN side holds does its DO side. An ELSE rule runs only when the rules it
  follows did not, and a THEN rule waits for the rule above it to finish.
- **Pages** group the rules of a brain. One page runs at a time, and a rule can
  switch to another.

The [language docs](https://ecosim.playwendoo.com/docs/concepts/rule-evaluation)
cover the rest.

## Try it

Both run in the browser:

- **[micro:bit editor](https://microbit.playwendoo.com)** -- build a brain, run it
  on a simulated BBC micro:bit, then send it to a real one over USB. Libraries add
  tiles for robots and other hardware. Its source is in
  [wendoo-mcu](https://github.com/wendoo-lang/wendoo-mcu).
- **[Ecosystem Simulator](https://ecosim.playwendoo.com)** -- program the
  carnivores, herbivores and plants of a small world. Its source is in
  [apps/ecosim](apps/ecosim/).

In either one you can also tell the assistant what should happen, and it builds
the rules with you in the same editor.

## Authoring tiles in TypeScript

Sensors, actuators and shapers can be written in TypeScript. `@wendoo/ts-compiler`
compiles them at runtime to the bytecode that brains link against, and they are
distributed as libraries: projects that other projects declare as dependencies. This
is a reduced version of the Ecosystem Simulator's
[`teleport`](apps/ecosim/extensions/lib-ecosim-teleport/teleport.ts) actuator:

```typescript
import { Actuator, param } from "wendoo";

export default Actuator({
  name: "teleport",
  args: [param("destActor", { type: "ActorRef", anonymous: true })],
  onExecute(ctx, args) {
    if (args.destActor) {
      ctx.self.position = args.destActor.position;
    }
  },
});
```

`args` declares the call spec, from which the compiler infers the type of `args` in
`onExecute`. Every argument may be `undefined`.

The [VS Code extension](https://marketplace.visualstudio.com/items?itemName=wendoo.wendoo-vscode-extension)
provides type checking and diagnostics. In VS Code for the Web it pairs with a
running host application; on the desktop it works on a project folder. See
[how to write tiles](https://microbit.playwendoo.com/docs/concepts/vscode).

## Embedding Wendoo

[`@wendoo/core`](packages/core/) contains the brain model, type system, compiler and
VM. It targets browsers (ESM), Node.js (CommonJS) and Roblox (Luau). A host application
that does not embed the brain editor installs it from npm:

```bash
npm install @wendoo/core
```

The host application registers its types, sensors and actuators in a `WendooModule`,
and executes brains against its own context objects:

```typescript
import { coreModule, createWendooEnvironment } from "@wendoo/core/app";

const environment = createWendooEnvironment({
  modules: [coreModule(), robotModule()],
});

const definition = environment.deserializeBrainJsonFromPlain(savedBrain, projectId);
const brain = environment.createBrain(definition, { context: robot });

brain.startup();
brain.think(now); // once per tick, in milliseconds
```

The brain editor ([`@wendoo/ui`](packages/ui/)) and the documentation sidebar
([`@wendoo/docs`](packages/docs/)) are source-only React packages and are not published
to npm. A host that uses them installs no Wendoo package from npm. It resolves all of
them, `@wendoo/core` included, from this repository, added as a git submodule.
[wendoo-mcu](https://github.com/wendoo-lang/wendoo-mcu) is set up this way.

The [Integration Guide](INTEGRATION.md) covers runtime integration, build
configuration, the editor components, runtime compilation and the VS Code bridge.
[apps/lamp](apps/lamp/) is the minimal sample that it follows, and
[apps/ecosim](apps/ecosim/) is the full-scale reference integration.

## Virtual machines

The compiler emits a single, target-independent bytecode. Its semantics are specified
by the [VM contract](docs/specs/contracts/vm-contract.md) and verified against the
golden traces in the [conformance corpus](packages/conformance/).

| VM | Runs in | Source |
| --- | --- | --- |
| TypeScript (reference implementation) | Browsers, Node.js | [packages/core](packages/core/src/runtime/) |
| TypeScript, compiled to Luau | Roblox | [packages/core](packages/core/src/runtime/) |
| C++ | BBC micro:bit v2 | [wendoo-mcu](https://github.com/wendoo-lang/wendoo-mcu) |

## Repository layout

### Apps

| App | Description |
| --- | --- |
| [ecosim](apps/ecosim/) | The Ecosystem Simulator, and the reference host application |
| [lamp](apps/lamp/) | Minimal host application, the sample of the [Integration Guide](INTEGRATION.md) |
| [ecosim-rbx](apps/ecosim-rbx/) | Roblox port of ecosim that executes the same brains unmodified |
| [vscode-extension](apps/vscode-extension/) | Tile authoring in VS Code, for web and desktop |
| [vscode-bridge](apps/vscode-bridge/) | WebSocket relay that pairs VS Code for the Web with a running host application |

### Packages

Packages are scoped to `@wendoo/`, except for the `wendoo` CLI. Those marked **npm** are
published; the rest are consumed from source.

| Package | npm | Description |
| --- | --- | --- |
| **Language** | | |
| [core](packages/core/) | npm | Brain model, type system, compiler and reference VM |
| [ts-compiler](packages/ts-compiler/) | npm | TypeScript-to-bytecode compiler for user-authored tiles |
| [conformance](packages/conformance/) | | Cross-VM conformance corpus: host profile, trace grammar and golden traces |
| **Host application** | | |
| [ui](packages/ui/) | | Brain editor and shared React components |
| [docs](packages/docs/) | | Documentation sidebar, standalone page and Markdown renderer |
| [app-host](packages/app-host/) | npm | Project management and storage, with an IndexedDB store |
| [identity](packages/identity/) | npm | Identity provider contract and Hugging Face sign-in |
| **Assistant** | | |
| [assistant-panel](packages/assistant-panel/) | | React conversation panel and provider setup |
| [assistant-harness](packages/assistant-harness/) | npm | Agent loop, system prompt, turn events and transport contract |
| [assistant-bridge](packages/assistant-bridge/) | npm | Tool contract, catalog digest and target adapter interface |
| [assistant-providers](packages/assistant-providers/) | npm | Model provider contract and implementations, one entry point each |
| [assistant-trials](packages/assistant-trials/) | | Evaluation runner for an app's assistant requests, with a spending limit |
| **VS Code bridge** | | |
| [bridge-app](packages/bridge-app/) | npm | Environment host and app-side bridge client |
| [bridge-client](packages/bridge-client/) | npm | WebSocket client shared by both endpoints |
| [bridge-protocol](packages/bridge-protocol/) | npm | Wire protocol types and schemas |
| [bridge-session](packages/bridge-session/) | | Relay session engine: pairing, binding tokens and liveness |
| [join-codes](packages/join-codes/) | | Three-word join code generator |
| **Tools and services** | | |
| [wendoo](packages/cli/) | npm | CLI for publishing and versioning projects |
| [service-api](packages/service-api/) | npm | Request and response schemas and serialization formats for backend services |
| [api-contract](packages/api-contract/) | npm | Contract of the Wendoo API service: sessions, connection tickets and handoff |

## Development

Requires the Node.js version in [.nvmrc](.nvmrc). `npm install` at the root installs
every package and app:

```bash
git clone https://github.com/wendoo-lang/wendoo-lang.git
cd wendoo-lang
npm install

cd apps/ecosim
npm run dev
```

The dev server listens on <http://localhost:8080>. Its `predev` hook builds the
local package dependencies in topological order and skips those whose inputs are
unchanged; see [The Build System](docs/devs/build-system.md).

This is not an npm workspaces monorepo. Each package and app has its own
`node_modules`, lockfile and scripts, and cross-package dependencies use `file:`
specifiers. Run `npm test`, `npm run check` and `npm run typecheck` from the package's
directory. After editing a dependency list, run `npm run lockfiles:sync` from the
root; CI rejects lockfiles that are out of sync.

- [docs/specs](docs/specs/) -- language, VM and tooling specifications
- [docs/devs](docs/devs/) -- contributor documentation, including
  [publishing](docs/devs/PUBLISHING.md)

Report bugs and request features in
[GitHub issues](https://github.com/wendoo-lang/wendoo-lang/issues).

## Inspiration

Wendoo draws on [Kodu Game Lab](https://www.kodugamelab.com/),
[Project Spark](https://en.wikipedia.org/wiki/Project_Spark)
([how its brains work](https://projectspark.fandom.com/wiki/How_the_brains_work))
and [MicroCode](https://microbit-apps.org/microcode-classic/docs/language).

## License

[MIT](LICENSE)
