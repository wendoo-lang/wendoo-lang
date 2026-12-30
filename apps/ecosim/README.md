[![Deploy wendoo-sim](https://github.com/wendoo-lang/wendoo-lang/actions/workflows/deploy-sim.yml/badge.svg)](https://github.com/wendoo-lang/wendoo-lang/actions/workflows/deploy-sim.yml)

# Ecosystem Sim

A demo application built with the [Wendoo language](../../README.md). Carnivores, herbivores, and plants survive in a 2D physics world -- each driven by a brain you can program.

**Live demo:** <https://ecosim.playwendoo.com> | **Language docs:** <https://ecosim.playwendoo.com/docs>

<div align="center">
  <img src="./assets/2026-03-07_15-11-12.png" alt="Sim Screenshot 1" width="80%" />
</div>

<div align="center">
  <img src="./assets/2026-03-11_15-25-31.png" alt="Sim Screenshot 2" width="80%" />
</div>

This app also serves as a reference integration for developers: it shows how to embed `@wendoo/core` and `@wendoo/ui` into a React application, and how to write custom sensors and actuators.

## Tech Stack

- **Vite** -- bundler
- **React 19** -- UI (sidebar, brain editor)
- **Phaser 3** -- game canvas with Matter.js physics
- **Tailwind CSS v4** -- styling
- **miniplex** -- ECS for actor management
- **@wendoo/core** -- Wendoo language runtime (local dependency)
- **@wendoo/ui** -- shared React UI components and brain editor (local dependency)
- **@wendoo/docs** -- documentation content and assets (local dependency)

## Getting Started

From the monorepo root:

```bash
npm install
```

Then start the dev server:

```bash
cd apps/ecosim
npm run dev
```

Opens at `http://localhost:8080`.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start Vite dev server (`--force` cache bypass) |
| `npm run build` | Build `packages/core` first, then Vite production build |
| `npm run generate:ambient` | Regenerate checked-in core and sim ambient declaration files, and the library's `lib/sounds.ts` |
| `npm run clean` | Remove `dist/` and Vite cache |
| `npm run lint` | Biome lint |
| `npm run format` | Biome format |
| `npm run check` | Biome check (lint + format) |

## Project Structure

```
src/
  main.tsx              React entry point
  App.tsx               The home screen or the open project, with the documentation panel
  HomeView.tsx          Home screen: what the app is over a live world, and the projects to choose from
  ProjectView.tsx       Open project: Phaser canvas + sidebar + brain editor
  PhaserGame.tsx        React <-> Phaser bridge
  bootstrap.ts          Startup: logger, services, brain registration
  brain-editor-config.tsx  BrainEditorConfig for @wendoo/ui provider
  globals.css           Tailwind, fonts, theme tokens

  brain/                Simulation engine + brain language integration
    actor.ts              Actor entity (brain, mover, vision, queues)
    archetypes.ts         Carnivore/herbivore/plant config
    barrier.ts            Obstacles and walls as brains sense and target them
    sight-side.ts         In front, left and right: the three parts of sight
    engine.ts             ECS world, tick loop, spawning, collisions
    think-turn.ts         When a creature's turn to think comes
    score.ts              Score tracker + snapshot types
    movement.ts           Mover + steering helpers (Matter.js)
    vision.ts             Cone-based, obstacle-occluded sight queries
    type-system.ts        App-specific types (ActorRef, Vector2)
    tileids.ts            Tile ID string constants
    fns/                  Host function implementations
      sensors/              Bump, See
      actuators/            Move, Eat, Say, Turn, Shoot
    tiles/                Tile definitions + visual config

  game/                 Phaser game layer
    main.ts               Phaser Game config + StartGame factory
    creature-drawing.ts   Draws the creatures, in the simulation and on the home screen
    home/                 The live world of the home screen, and how its creatures drift
    ground.ts             The drifting ground of the world
    obstacle-block.ts     Draws an obstacle as a solid block
    energy-gauge.ts       The gauge that shows a hungry creature's energy
    game-picture.ts       Takes the picture of a project's world that its card shows
    scenes/               Boot -> Playground

  components/           React UI
    home/                   The band at the top of the home screen
    Sidebar.tsx             Dashboard (playback, Edit Brains, Liveliness, Populations, Dev Panel)
    CreatureTabs.tsx        The brain editor's tabs, one for each creature
    dashboard/              The sections of the Dashboard, and the chart's history

  services/             Platform services
    project-io.ts           The sim's part of a `.wendoo` document
    starter-project.ts      The project a new project is a copy of
    shipped-examples.ts     The examples the home screen offers
    population-persistence.ts  localStorage save/load for desired population counts

  lib/                  Sim-specific utilities
    color.ts              heatColor() for Phaser rendering
```

## The Starter Project and the Examples

`projects/starter.wendoo` is the project a new project is a copy of: its brains, population
counts and obstacles. It is a document in the format the app exports. To change it, import it,
edit the project, export it, and replace the file.

The home screen's examples are documents of the same kind beside it, each with a picture.
`src/services/shipped-examples.ts` lists them.

## Project Pictures

The card of a project shows its world as it last looked. The picture is taken from the game
canvas when the project closes, when the page is hidden and when a sign-in moves the project,
and is stored in the browser with
the project. Exports do not contain it.

## Brain Editor Integration

The brain editor UI lives in `@wendoo/ui`. The sim provides app-specific configuration via `BrainEditorProvider`:

- `brain-editor-config.tsx` builds a `BrainEditorConfig` with data type icons, tile visuals, a Vector2 custom literal type, and a `getDefaultBrain` that gives the starter project's brain for the archetype
- `ProjectView.tsx` wraps the `BrainEditorDialog` in a `<BrainEditorProvider>` with this config

UI primitives (Button, Slider, etc.) are also imported from `@wendoo/ui` rather than local shadcn/ui copies.

## Ambient Type Declarations

The sim contributes a checked-in ambient declaration file at `lib/wendoo.ecosim.d.ts`.
It augments the core `"wendoo"` module with the sim-specific user-code surface:
`ActorRef`, `Vector2`, sim entries in `WendooTypeMap`, `Context.self`, and sim
methods on `BrainContext` and `EngineContext`.

Generate it from `apps/ecosim/`:

```bash
npm run generate:ambient
```

This command first runs core's ambient generator, then writes the sim augmentation. The
core file remains owned by `@wendoo/core`. Each file is part of the library of its layer,
and `src/services/ecosim-embedded-extensions.ts` holds both libraries as the app bundles
them. A project sees the files read-only under `.libraries/`, as `wendoo.core.d.ts` and
`wendoo.ecosim.d.ts`.

Regenerate the sim ambient file whenever the sim changes anything visible to user-authored
Wendoo TypeScript: registered sim types, context fields, sensors, actuators, host
method signatures, or argument grammar metadata that affects callable types. The generated
files should be checked in. The drift test in `src/services/ecosim-ambient-declarations.spec.ts`
regenerates core and sim declarations and fails if the checked-in files differ.

## Language Component Registration

The sim registers app-specific brain components in three layers:

1. **Types** (`brain/type-system.ts`) -- custom `ActorRef` and `Vector2` struct types
2. **Host functions** (`brain/fns/`) -- sensor and actuator implementations that read/write actor state
3. **Tiles** (`brain/tiles/`) -- tile definitions with visual metadata (labels, icons, colors) for the editor

Registration happens in `bootstrap.ts` at startup. The core library's `registerCoreBrainComponents()` runs first, then the sim's `registerBrainComponents()`.

### Adding a Sensor or Actuator

1. Create the host function in `brain/fns/sensors/` or `brain/fns/actuators/`
2. Register it in the corresponding `index.ts`
3. Add the tile definition in `brain/tiles/sensors.ts` or `brain/tiles/actuators.ts`
4. Add tile ID constants to `brain/tileids.ts`

Each sensor/actuator exports an `ActionDef` containing the tile ID, argument grammar (`callDef`), host function, return type, and visual metadata.
