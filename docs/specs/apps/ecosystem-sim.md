# Ecosystem Sim -- Implementation Spec

## Status

Draft

## Overview

The Ecosystem Sim is a browser-based 2D ecosystem simulation built with Vite, React 19, Phaser 3, and Matter.js physics. It serves as the flagship demo for the Wendoo brain programming language (implemented in `packages/core`). Users observe and control a top-down world populated by three actor archetypes -- carnivores, herbivores, and plants -- each driven by a user-editable visual brain program. A React sidebar provides live statistics, population controls, and a time-scale slider. A modal brain editor (from `@wendoo/ui`) lets users visually program each archetype's behavior by placing tiles together forming rules. An integrated docs sidebar provides contextual help for tiles and programming patterns.

The app lives at `apps/ecosim/` within the `wendoo-lang` monorepo.

## Product Goals

- Demonstrate that the Wendoo brain language can drive per-entity AI in a live simulation.
- Let users program predator/prey/plant behaviors through a visual brain editor and immediately see results.
- Provide a legible ecosystem with scoring that rewards balanced predator-prey dynamics.
- Keep the rendering simple (procedural circles, no sprite assets) so the codebase focus stays on wendoo integration.

## Non-Goals

- No networking or multiplayer.
- No procedural terrain or tile maps.
- No inventory, progression, or save-game systems beyond brain persistence.
- No pathfinding algorithm -- actors use steering behaviors only.

---

## Tech Stack

| Dependency                    | Version                 | Role                                                   |
| ----------------------------- | ----------------------- | ------------------------------------------------------ |
| Vite                          | ^6.3                    | Bundler, dev server, HMR                               |
| React                         | ^19.0                   | UI layer (sidebar, dialogs, brain editor)              |
| React DOM                     | ^19.0                   | DOM rendering                                          |
| Phaser                        | ^3.90                   | Game canvas, scene management, texture generation      |
| Matter.js                     | (bundled with Phaser)   | 2D physics (forces, collisions, bodies)                |
| miniplex                      | ^2.0                    | Lightweight ECS (entity-component-system)              |
| Tailwind CSS                  | ^4.1                    | Utility-first styling                                  |
| @tailwindcss/postcss          | ^4.1                    | PostCSS integration for Tailwind                       |
| @radix-ui/react-dialog        | ^1.1                    | Accessible modal dialog primitive                      |
| @radix-ui/react-dropdown-menu | ^2.1                    | Dropdown menu primitive                                |
| @radix-ui/react-slider        | ^1.3                    | Range slider primitive                                 |
| @radix-ui/react-slot          | ^1.2                    | Composition primitive                                  |
| class-variance-authority      | ^0.7                    | CSS variant composition                                |
| clsx                          | ^2.1                    | Conditional class names                                |
| tailwind-merge                | ^3.4                    | Tailwind class deduplication                           |
| lucide-react                  | ^0.561                  | SVG icon library                                       |
| sonner                        | ^2.0                    | Toast notifications                                    |
| @wendoo/core          | workspace               | Brain language compiler, runtime, and tile definitions |
| @wendoo/ui            | workspace (source-only) | Brain editor UI components, shadcn primitives          |
| @wendoo/docs          | workspace (source-only) | Documentation framework and markdown renderer          |
| @wendoo/app-host      | workspace               | Project, import/export, and persistence APIs |
| @wendoo/bridge-app    | workspace               | App-side bridge, compiler, and user tile integration   |
| @wendoo/ts-compiler   | workspace               | TypeScript compiler and ambient declaration support    |
| Biome                         | 2.3 (dev)               | Linter and formatter                                   |
| TypeScript                    | ~5.9                    | Type checking                                          |
| terser                        | ^5.28 (dev)             | Production minification                                |

## Build and Dev Scripts

```bash
npm run dev          # Vite dev server (port 8080, --force)
npm run build        # Builds packages/core first (prebuild), then Vite prod build
npm run clean        # rm -rf dist && rm -rf node_modules/.vite
npm run check        # Biome lint + format (auto-fix)
```

The dev server watches `packages/core` ESM output for live reload. The prod build splits Phaser into a separate chunk and minifies with Terser (2-pass, mangle enabled).

---

## Architecture

### Directory Layout

```
apps/ecosim/
  index.html                     # SPA entry point
  biome.json                     # Biome config (120 char, 2-space indent)
  postcss.config.js              # Tailwind PostCSS plugin
  vite/
    config.dev.mjs               # Dev server config (port 8080, aliases, HMR)
    config.prod.mjs              # Prod build config (Terser, manual chunks, dedup)
  projects/
    starter.wendoo               # The project a new project is a copy of
    <example>.wendoo, .webp      # Each example of the home screen, and a shot of it playing
  public/
    assets/
      brain/
        icons/                   # Tile icons (SVG)
      fonts/
        lexend/                  # The interface font, Lexend, and its license
      favicon.png
  src/
    main.tsx                     # React entry; routes /docs -> DocsPage, else -> App
    App.tsx                      # Root layout: game canvas + sidebar + editor dialog
    PhaserGame.tsx               # React <-> Phaser bridge (refs, lifecycle, callbacks)
    bootstrap.ts                 # Side-effect: logger, brain registration, tile visuals
    brain-editor-config.tsx      # BrainEditorConfig factory + Vector2 custom literal
    DocsPage.tsx                 # Standalone /docs page wrapper
    globals.css                  # Tailwind imports, OKLch theme tokens, scrollbar styles
    vite-env.d.ts                # Vite client types

    brain/                       # Simulation engine layer
      index.ts                   # Barrel: registerBrainComponents()
      actor.ts                   # Actor class (entity with brain, mover, vision, queues)
      archetypes.ts              # Static config for carnivore/herbivore/plant
      barrier.ts                 # Obstacles and walls as things a brain senses and targets
      engine.ts                  # Engine class (ECS world, tick loop, spawning, collisions)
      execution-context-types.ts # Type guards for Actor in ExecutionContext
      movement.ts                # Mover class + steering behaviors (Matter.js locomotion)
      vision.ts                  # Cone-based vision queries with LOS checks
      sight-side.ts              # In front, left and right: the three parts of sight
      spatial-grid.ts            # Uniform grid for O(K) proximity queries
      score.ts                   # ScoreTracker class + ScoreSnapshot type
      blip.ts                    # Pooled projectile system
      think-turn.ts              # When a creature's turn to think comes
      sounds.ts                  # The sounds a creature can make, with their notes and lengths
      library-sounds.ts          # Source of the library's `sounds`, written to lib/sounds.ts
      voices.ts                  # Which creature is making which sound, and until when
      tileids.ts                 # Centralized tile ID string constants
      type-system.ts             # App-specific types: ActorRef, Vector2
      fns/                       # Host function implementations
        index.ts                 # Barrel: registerFns()
        utils.ts                 # Target resolution helpers
        action-def.ts            # ActionDef type (shared by actuators/sensors)
        actuators/
          move.ts                # Steering: forward, toward, away, avoid, wander
          eat.ts                 # Energy transfer with cooldown and diet rules
          say.ts                 # Chat bubble display
          turn.ts                # Rotation: toward, away, compass, spin
          shoot.ts               # Blip projectile with recoil and energy cost
          play-sound.ts          # A sound that others can hear
        sensors/
          bump.ts                # Collision with an actor, or touch of an obstacle or wall
          see.ts                 # Vision query with distance and archetype/obstacle/wall filters
          hear.ts                # Sounds of others, with sound, distance and archetype filters
          distance.ts            # The nearby and far away filter see and hear share
        timing.ts                # until done and immediately, for any action that takes time
      tiles/                     # Tile definitions and visual config
        index.ts                 # Barrel: registerTiles()
        types.ts                 # TileVisual, TileColorDef types
        actuators.ts             # Actuator tile registration
        sensors.ts               # Sensor tile registration
        modifiers.ts             # Modifier tile registration (18 tiles)
        parameters.ts            # Parameter tile registration (5 tiles)
        accessors.ts             # Accessor tile registration (5 tiles)
        literals.ts              # Literal tile registration ("me", "it", the sounds)
        variables.ts             # Variable factory tile registration (Vector2, ActorRef, Sound)
        tile-colors.ts           # Tile kind -> color mapping
        tile-visuals.ts          # Tile ID -> visual (label, icon) mapping
        visual-provider.ts       # genVisualForTile() assembler
        data-type-icons.ts       # Type ID -> SVG icon + display name maps

    game/                        # Phaser game layer
      main.ts                    # Phaser Game config factory (Matter, scenes, scaling)
      canvas-fit.ts              # Keeps the canvas at the size and pixel density of its place on the screen
      drawing-steps.ts           # Decides from the frame times with how much effort the world is drawn
      drawing-pace.ts            # Draws the game with that effort
      world-look.ts              # The background and rendering settings every game of the app shares
      bubble-textures.ts         # The textures the bubbles beside creatures share
      chat-bubble.ts             # The words a creature says, in a balloon above it
      creature-drawing.ts        # Draws the creatures, for the Playground and the home screen
      destroy-game.ts            # Ends a game and gives its WebGL context back
      home/
        home-world.ts            # The live world of the home screen, a game of its own
        home-drift.ts            # The calm motion of its creatures
      scenes/
        Boot.ts                  # Loads the pictures of the sounds -> starts Playground
        Playground.ts            # Main scene: spawning, rendering, collisions, input
      game-picture.ts            # Takes a picture of the game canvas
      ground.ts                  # The ground of the world: drifting blobs and dots
      ground-field.ts            # Where the blobs are, and the squares of the world their outlines pass through
      ground-blobs.ts            # Draws the blobs with WebGL
      obstacle-block.ts          # Draws an obstacle as a solid block
      energy-gauge.ts            # The gauge that shows a hungry creature's energy
      sound-bubble.ts            # The picture beside a creature that makes a sound
      sound-synthesis.ts         # Makes the samples of a sound from its notes
      sound-player.ts            # Has the person hear the sounds the creatures make
      sound-output.ts            # The computer's speakers, through Web Audio

    services/
      ecosim-environment-store.ts # The page's projects, environment and settings
      project-io.ts              # The sim's part of a .wendoo document
      starter-project.ts         # The starter project, and seeding a folder project from it
      shipped-examples.ts        # The list of examples

    lib/
      color.ts                   # heatColor(), color space helpers

    components/
      home/                      # The band at the top of the home screen, and the live world in it
      ProjectHeader.tsx          # Project menu, project name and rename
      Sidebar.tsx                # Dashboard: playback, Edit Brains, Liveliness, Populations, Dev Panel
      CreatureTabs.tsx           # The brain editor's tabs, one for each archetype
      dashboard/                 # The sections of the dashboard, and the history its chart draws

    docs/
      docs-registry.ts           # Builds docs registry from manifest + globbed markdown
      manifest.ts                # Metadata for all tile/pattern docs
      content/en/
        tiles/                   # Per-tile markdown docs (see.md, move.md, etc.)
        patterns/                # Pattern docs (flee-predator.md, hunt-and-eat.md, etc.)
```

### Path Aliases

- `@/*` -> `./src/*` (tsconfig + Vite alias)
- `@wendoo/ui` -> `../../packages/ui/src` (source-only, no build step)
- `@wendoo/docs` -> `../../packages/docs/src` (source-only, no build step)

### Module Dependency Flow

```
main.tsx
  |-- bootstrap.ts (side-effect: registers core + app brain components)
  |-- App.tsx
  |     |-- PhaserGame.tsx -> game/main.ts -> scenes/Boot -> Playground
  |     |-- components/ProjectHeader.tsx -> @wendoo/app-host project APIs
  |     |-- components/Sidebar.tsx
  |     |-- brain-editor-config.tsx -> @wendoo/ui (BrainEditorDialog)
  |     |-- docs integration -> @wendoo/docs (DocsSidebar)
  |-- DocsPage.tsx (alternate route: /docs/*)
```

### Project Model

A person has one set of projects. In app-host code a project belongs to a
`ProjectCollection`, a group of projects named by an id; the app uses the default one.
`docs/specs/profile-workspaces.md` gives each signed-in profile a collection of its own.

At startup, `ecosim-environment-store.ts` creates an IndexedDB-backed `ProjectStore`
with the app package name as `keyPrefix`, creates an app-scoped Web Locks project lock
with the same prefix, and builds one `ProjectManager`. `ProjectManager` owns the active
project, the tab's session, project locking, and creating, opening, copying and deleting
projects.

The tab opens the project it had open, else the home screen. The home screen creates,
imports, opens and deletes projects; the project header exports the open one and shows its
name, which can be edited there.

A new project is a copy of `projects/starter.wendoo`, a document in the export format that
is bundled into the app, under the next free "Project N" name. It is created by the same
function as an imported project (`createProjectFromDocument` of `@wendoo/app-host`), so it
stores its brains, population counts and obstacles before it opens, and a change of the
starter file reaches no project that exists. In folder mode, a folder project that stores no
brains, counts or obstacles is given the starter's three when it opens; one that stores any
of them is left as it is.

The home screen has, from the top: a band with the live world, over which stand what the app is, one
rule as a picture, New Project, and links to the documentation and to Wendoo on a micro:bit; the person's
projects; the examples; and, when signed in, the projects "On this computer". The band's text says that the
AI assistant can write the rules, and those words open the assistant's providers dialog, with a provider in
use or without. The header stays in view.

The home screen shows the examples (Meadow, Fish School, Pinball, Freeze Tag) under the
person's own projects and above "On this computer", signed in or not. A card shows the
example's picture with its name and description under it. The cards of all lists stand in
one grid, with pictures of one size. Choosing one creates a project from its document in the
active collection, as New Project does from the starter, named as the example or "Name 2",
"Name 3" when that is taken, and opens it. Each choice makes another project; the shipped
document is never stored or changed.

The card of any other project shows a picture of its world: the game canvas as it was
rendered in one frame, with speech bubbles, energy gauges and debug markings, scaled down to
480x360. It is taken when the project closes, by whatever route, when the page is hidden,
and just before a sign-in moves the open project and leaves a copy, so that both have it.
Closing or reloading the tab hides the page too, but the browser may end the page
before the picture is stored, and the one before it then stays. No picture is taken while
the world has not appeared, and none that cannot be taken or stored holds anything up. A
project without a picture has a block of color in its place.

The picture is stored in the browser with the project's app data, as a JPEG data URL under
the key `picture`. A copy made inside the app has it too, and deleting the project deletes
it. It is not part of the project a person exports: neither a `.wendoo` file nor
`wendoo.json` holds it, the VS Code bridge does not send it, and folder mode takes none.

### The Live World of the Home Screen

A few creatures drift slowly over the ground of the simulation, as decoration: five herbivores, eight
plants and a carnivore; three, five and one where there is little room; or one, four and one where there is
hardly any. Nothing hunts, eats, speaks,
hungers or dies, and there are no gauges or obstacles. A herbivore glides off when the carnivore comes
near, plants sway where they stand, and no two bodies touch.

- `game/home/home-world.ts` is a small Phaser game of its own, without `Engine`, brains, physics or input. It
  draws with the `Ground` and the creature drawing (`game/creature-drawing.ts`) of the Playground scene.
  `game/home/home-drift.ts` moves the creatures. Their places follow from a fixed seed, so every visit
  begins alike
- The camera covers the band at 1.5 to 2 CSS pixels to a world pixel, by the room the creatures have. A band
  wider than the whole world comes to at that scale is shown larger. The canvas has one pixel for each pixel
  of the screen, up to the limit of the simulation's canvas (`MAX_CANVAS_WIDTH`). It is drawn with textures and
  the ground alone, whose edges are smooth of themselves, so its WebGL context has no antialiasing
- On a wide screen the world fills the band, the creatures keep to the right of the text, and a shade lies
  under the text. On a narrow one the world stands above the text
- In a low window with room for two columns, such as a phone held sideways, the band has the arrangement of the
  wide screen with a narrower column of smaller text, and has neither the rule nor the sentence that leads to
  it. New Project and the links stand on one line, which may run past the column. The band and the start of the
  projects then fit in one screen of 667x375. The condition is the Tailwind variant `low` in `globals.css`
- It drifts slowly. A button in its corner pauses it, and the browser
  remembers that, in `localStorage`
- It starts once the projects have loaded and been painted. Its loop sleeps while it is paused or scrolled out
  of view, and the browser gives a hidden page no frames. It is destroyed when the home screen goes
- Without WebGL, or when it fails to start, the band is plain navy and has no pause button
- Screen readers get one image description. It takes no pointer and no keyboard focus

### React <-> Phaser Bridge

The `PhaserGame` component creates the Phaser game instance in a `useLayoutEffect` and registers a `SCENE_READY_KEY` callback in Phaser's registry. When the Playground scene initializes, it invokes this callback, passing a reference to itself back to React. App.tsx then holds this scene reference in state and uses it to:

- Call `scene.setTimeSpeed(speed)` when the time slider changes
- Call `scene.setDesiredCount(archetype, count)` for population sliders
- Call `scene.toggleDebugMode()` for debug visualization
- Call `scene.setBrainEditorPlace(place)` as the brain editor opens, closes, or turns between standing over the world and a dialog. While it is open no creature or obstacle can be dragged, and a drag under way ends where it has got to
- Poll `scene.getScoreSnapshot()` every 250ms with dedup logic

Communication is unidirectional: React calls methods on the Playground scene. The scene never pushes state to React.

Edited brains do not go through React. Once its brains are loaded, the scene gives the store's `LiveBrainEdits` the way to hand it a brain, `Engine.updateBrainDef(archetype, def)`. Each live actor of the archetype whose program the edit changes keeps its variables and enters the page it was on afresh, or the first page where the new brain does not have it. The others run on undisturbed. An actor that spawns runs the newest brain from its first page.

---

## Core Package Integration

The sim app depends on `@wendoo/core` for the brain language runtime. This section describes the integration surface.

### Initialization

At app startup, `bootstrap.ts` runs:

1. `registerCoreBrainComponents()` -- registers core types (Number, String, Boolean), operators (+, -, \*, /, comparisons), core sensors (OnPageEntered, Timeout), core actuators (SwitchPage), and core tile definitions.
2. `registerBrainComponents()` -- registers the sim app's custom types (Vector2, ActorRef, Page, Sound), host functions (Move, Eat, Say, Turn, Shoot, Play Sound, Bump, See, Hear), and tile definitions (modifiers, parameters, accessors, literals, variable factories).
3. Registers `genVisualForTile()` as the tile visual provider for the brain editor UI.

### Brain Lifecycle

Each actor owns a compiled `IBrain` instance:

1. **Compile**: `BrainDef.compile()` produces an `IBrain` from the tile-based program definition.
2. **Initialize**: `brain.initialize(actor)` attaches the actor as `ctx.data` so host functions can access the entity.
3. **Startup**: `brain.startup()` activates the first page.
4. **Think**: `brain.think(time)` is called 10 times in a second of simulation time (see Thinking). The brain VM evaluates rules on the active page. When a sensor condition (When-side) is true, the corresponding actuators (Do-side) execute, queuing steering commands or triggering effects.
5. **Shutdown**: `brain.shutdown()` on actor death.

### Host Function Contract

Host functions receive `(ctx: ExecutionContext, args: MapValue) -> Value`:

- `ctx.data` is the executing `Actor` instance.
- `args` is a map of slot IDs to argument values, populated from parameter and modifier tiles attached to the action tile.
- Functions can access per-call-site persistent state via `getCallSiteState(ctx)` / `setCallSiteState(ctx, state)` for cooldowns, wander targets, and memory.
- Rule-scoped variables (e.g., `targetActor`, `targetPos`, `targetPositions`) are set by sensors and consumed by downstream actuators within the same rule.

### BrainEditorConfig

The brain editor UI (`@wendoo/ui`) is decoupled from app-specific data via a config object built by `brain-editor-config.tsx`:

- `dataTypeIcons`: maps type IDs to SVG icon paths (Boolean, Number, String, Vector2, ActorRef, Sound)
- `dataTypeNames`: maps type IDs to display names ("boolean", "number", "text", "vec2", "actor", "sound")
- `isAppVariableFactoryTileId`: predicate identifying app-specific variable factory tiles
- `customLiteralTypes`: array containing the Vector2 custom literal type (X/Y number inputs, validation, parsing)
- `resolveTileVisual`: each tile's label, icon and colors. It has a Sound literal, and an output with one of the app's own icons, drawn as their own picture with the type's icon in the corner, where other values stand in a frame, and leaves the clock badge of asynchronous actions off Play Sound
- `getDefaultBrain()`: a copy of the starter project's brain for the archetype

---

## Simulation Spec

### World

- World: 1024x768 world pixels. Physics, brains, stored obstacles and every size in this spec are in them, whatever the size of the canvas
- Canvas: as large as fits its place at 4 to 3, centered, dark blue background (#2d3561). It has one pixel for each pixel of the screen, up to 3072x2304, three to a world pixel; shown larger, it is stretched. A machine that cannot keep up has fewer (see Drawing on Slow Machines)
- `game/canvas-fit.ts` looks at the size of the place and at `devicePixelRatio` before each step of the game, and sizes the canvas anew when they change. The scale manager's size and the place of a pointer are in canvas pixels. The Playground camera zooms by the canvas width over the world width, and turns a pointer's place into one in the world
- Ground (`game/ground.ts`): under everything else in the scene, over the background color, lie five lighter and three darker blobs at 13% and 15% opacity and 40 faint dots, 1 to 2.1px in radius. The blobs wander a few pixels a second about fixed places and slowly change shape. Those of one tint flow into each other where they meet and part again, as oil does on water, and none reaches the edge of the world. Each dot rides with the blobs around it. The ground takes no part in physics, dragging or vision
- Every place in the ground is a sum of slow sines of the time it has moved for, with fixed numbers, so it is the same in every project and draws nothing from a random source. That time starts at zero with the scene, stops while the simulation is paused, and grows on each frame by the real time of the frame, at most 0.1 seconds, times the time scale
- The blobs are drawn anew in every frame, sharp at every size of the canvas (`game/ground-blobs.ts`). A fragment shader adds up a field for each blob and fills where the sum passes a threshold. It runs only in the squares of 8 world pixels that an outline may pass through, a quarter of the world. Larger squares all in a tint are filled with its color, and the rest is not drawn, so the picture is the one the shader would give everywhere. `game/ground-field.ts` finds the squares by bounds on the fields. They hold for half a second of the ground's time to come, and are found again a little earlier, one row of 64 world pixels in a frame. Without WebGL the ground has the dots alone
- Physics: Matter.js with zero gravity (top-down 2D)
- World bounds: 32px wall margin on all 4 sides (static boundary bodies)
- Rectangular obstacles as the project stores them; a project may have none. The starter project has four
- An obstacle is drawn as a solid block (`game/obstacle-block.ts`) of two parts: a blue-gray top face (0x8f9abb) and a darker side (0x4e5878). The top face carries the physics body, a sharp rectangle, and stands exactly over it, with corners rounded by at most 3px. The side is the area the top covers as it slides 8px straight down the screen. Only the top turns with the obstacle: the scene puts the side where the top stands on every frame, after the physics steps, and works out its outline again when the top has turned
- Layers, from the bottom: ground, sides of obstacles, their tops, energy gauges, creatures and blips, sound bubbles, chat bubbles

### Collision Categories

Three bitmask categories control what collides with what:

| Category | Value  | Collides With     |
| -------- | ------ | ----------------- |
| WALL     | 0x0001 | ACTOR, BLIP       |
| ACTOR    | 0x0002 | WALL, ACTOR, BLIP |
| BLIP     | 0x0004 | WALL, ACTOR       |

### Entity-Component-System

The simulation uses miniplex as a lightweight ECS. The `Actor` class itself is the entity. Each actor has:

- `archetype`: "carnivore" | "herbivore" | "plant"
- `brain`: compiled IBrain instance
- `mover`: Mover instance for locomotion
- `sprite`: Phaser.Physics.Matter.Sprite (circular physics body)
- `energy` / `maxEnergy` / `bornAt`
- `hasVision` / `visionRange` / `visionFOV`
- `bumpQueue`: Set of actor IDs collided with since the last think
- `sightQueue`: array of SightResult (visible actors at the last think)
- `animalComp` (carnivore/herbivore) or `plantComp` (plant)

The engine creates typed queries for each archetype: `world.where(a => a.archetype === "carnivore")` etc.

### Archetypes

#### Carnivore (color: 0xe63946, red)

| Property             | Value                                               |
| -------------------- | --------------------------------------------------- |
| Physics radius       | 15px, scale 0.95                                    |
| Mass                 | 1                                                   |
| Friction air         | 0.08                                                |
| Restitution          | 0.3                                                 |
| Max turn rate        | 7.0 rad/sec                                         |
| Thrust force         | 0.002                                               |
| Max speed            | 2 px/sec                                            |
| Forward-when-turning | 0.25 (heavy penalty)                                |
| Smoothing Hz         | 12                                                  |
| Lateral damping      | 0.92                                                |
| Weight exponent      | 2                                                   |
| Max energy           | 100                                                 |
| Initial energy       | 80                                                  |
| Regen rate           | 0 (must hunt)                                       |
| Decay rate           | 4 energy/sec                                        |
| Movement cost        | 500 per force unit (~1 energy/sec at full throttle) |
| Prey                 | ["herbivore"]                                       |
| Vision range         | 600px                                               |
| Vision half-FOV      | pi \* 0.65 (~234 deg total)                         |
| Initial spawn count  | 2                                                   |
| Respawn delay        | 8000ms                                              |

#### Herbivore (color: 0xf4a261, orange)

| Property             | Value                               |
| -------------------- | ----------------------------------- |
| Physics radius       | 15px, scale 1.0                     |
| Mass                 | 5 (heavier)                         |
| Friction air         | 0.1                                 |
| Restitution          | 0.2                                 |
| Max turn rate        | 5.0 rad/sec                         |
| Thrust force         | 0.01 (5x carnivore)                 |
| Max speed            | 5 px/sec (2.5x carnivore)           |
| Forward-when-turning | 0.45 (less penalty)                 |
| Smoothing Hz         | 12                                  |
| Lateral damping      | 0.92                                |
| Max energy           | 100                                 |
| Initial energy       | 80                                  |
| Regen rate           | 0                                   |
| Decay rate           | 1 energy/sec (4x slower starvation) |
| Movement cost        | 250 per force unit                  |
| Prey                 | ["plant"]                           |
| Vision range         | 600px                               |
| Vision half-FOV      | pi \* 0.65                          |
| Initial spawn count  | 5                                   |
| Respawn delay        | 6000ms                              |

#### Plant (color: 0x52b788, green)

| Property            | Value                                       |
| ------------------- | ------------------------------------------- |
| Physics radius      | 15px, scale 0.5 (half size)                 |
| Mass                | 1                                           |
| Friction air        | 0.2                                         |
| Restitution         | 0.5                                         |
| Movement            | ALL ZEROS (immobile)                        |
| Max energy          | 100                                         |
| Initial energy      | 60                                          |
| Regen rate          | 2 energy/sec (photosynthesis)               |
| Decay rate          | 0                                           |
| Movement cost       | 0                                           |
| Prey                | []                                          |
| Vision range        | 600px                                       |
| Vision half-FOV     | pi (360 deg omnidirectional)                |
| Initial spawn count | 5                                           |
| Respawn delay       | 4000ms                                      |
| Special physics     | Damped harmonic spring anchor (k=200, c=12) |

### Actor Rendering

All actor textures are procedurally generated via Phaser Graphics (no image assets):

- **Body**: A filled circle in archetype color, shaded in a darker tone of it (each channel times 0.72) with a hard edge. The shade is the part of the circle outside an equal circle moved toward the light by 0.3 of the radius. The light comes from above and a little to the right (0.55 radians clockwise of straight up), so the shade is a crescent along the bottom that leans left.
- **Eyes**: Carnivores and herbivores have two white circles near the front, each with a black pupil (1.5px radius). The pupils are fixed in the eyes. A plant has none; its eye texture is blank.
- `game/creature-drawing.ts` makes the textures of bodies and eyes. An actor is drawn as two game objects of one size. The Matter sprite carries the physics body and the eyes, and turns as the actor turns. The body is an image right under it that never turns, so the shade is at the bottom whichever way the actor faces. `Playground.update` puts each image where its sprite stands, after the refresh's physics steps and before it is drawn, and the image is destroyed with the sprite.
- Each archetype has one body texture and one eye texture, generated once for the game and shared across all instances.
- The textures of bodies, eyes and blips are 128 pixels square whatever the size of the canvas, more than the largest canvas of the simulation shows any of them with, and the browser keeps smaller copies of each (mipmaps) for where it is shown smaller. The scale that brings a texture to its size in the world is the picture's alone and does not reach the physics body.

Additional per-actor visuals:

- **Energy gauge** (`game/energy-gauge.ts`): a short arc below the actor, centered straight under it, 7px out from the body of a carnivore or herbivore and 6px from that of a plant. A track (0x141a38 at 60% opacity), 6px wide with round ends, reaches 0.88 radians to either side of the lowest point, 1.05 for a plant. On it lies a fill 3.6px wide that begins at the left end and covers the part of the gauge that energy is of `maxEnergy`, at least 6%. The fill is green (0x5ee078) from 54% energy up, passes to yellow (0xffd652) by 40%, and is red (0xff5258) at 30% and under. The gauge shows from 60% energy down for a carnivore or herbivore and from 50% for a plant, and hides once energy is 3% over that. It fades in and out over 0.3 seconds. When energy jumps, the fill runs to the new value in a fraction of a second. The gauge does not turn with the actor.
- **Chat bubble**: White rounded-rect with text + triangle pointer below. Its tip is 20px above the center of the actor. Auto-dismisses after 5 seconds (or custom duration). Triggered by the Say actuator. Drawn by `game/chat-bubble.ts` as two images, the balloon and the words.
- **Sound bubble** (`game/sound-bubble.ts`): while an actor makes a sound, the picture of the sound's tile stands beside it in a round white bubble, 33px across, whose tail points at the actor. It stands at the upper right; straight at the right while the actor's chat bubble is open, clear of it; and on the left where the right would reach over the edge of the world. It is always whole inside the world.
- Both bubbles are drawn with textures made for the density of the canvas, and again when that changes (`game/bubble-textures.ts`): words at one texture pixel to a canvas pixel, balloons at two, so that their edges stay crisp between canvas pixels. Bubbles with the same words, or balloons of the same size, share a texture. The 48 last used stay for later bubbles once nothing shows them, over a restart of the scene too.

### Tick Loop

The world advances in physics steps of 1/60 second. Phaser's Matter runner takes them, zero, one or more on each screen refresh, so that they keep pace with the clock. One engine tick runs immediately before each step, on the Matter world's `beforeupdate` event, so each force an actor applies acts for one step and a contact is reported in every step it lasts. The UI's time-speed slider sets the Matter engine's `timeScale`: a step, and the tick before it, then cover 1/60 second times that scale of simulation time. The headless world ticks the engine and steps Matter in the same order.

```
Engine.tick(time, dt):   // dt: the simulation time of the step, in ms
  1. End the sounds that are over, and settle the calls that wait for them
  2. Rebuild spatial grid (clear + re-insert all actors, O(N))
  3. Increment tickCount
  4. For each actor, call actor.tick(time, dt):
     a. Update energy: apply passive regen/decay based on archetype rates
     b. IF the actor's turn to think has come (see Thinking):
        - queryVisibleActors() -> sightQueue, if the page looks
        - Clear steeringQueue
        - brain.think(time): execute brain VM -> sensors read queues,
          actuators queue steering/effects
        - Clear bumpQueue
     c. Component tick:
        - AnimalComp: Mover.step(steeringQueue) -> apply forces, take their energy
        - PlantComp: spring oscillator tick
     d. Close the chat bubble whose time is up
  5. Death detection: snapshot entities, remove those with energy <= 0,
     break off their sounds, record death stats, schedule respawns
  6. Process respawn queue: fire delayed respawns after archetype's respawnDelay
  7. Immediate spawn: if archetype below desired count and no pending
     respawns cover deficit, spawn up to MAX_SPAWNS_PER_TICK (3)
  8. Score tracker update: tally alive counts, energy sums, elapsed time
  9. Blip tick: expire blips older than BLIP_MAX_LIFETIME_MS (3000ms)
```

Once per screen refresh, after the refresh's physics steps, the Playground scene calls:

- `engine.placeChatBubbles()` -- puts each open chat bubble above its actor
- `engine.placeSoundBubbles()` -- puts a bubble beside each actor that makes a sound
- `engine.updateEnergyGauges(delta)` -- puts each energy gauge under its actor and draws the actor's energy
- `engine.drawDebugVisionCones()` -- renders debug overlays if enabled

### Drawing on Slow Machines

Where frames come late, the world is drawn with less effort: by steps, each taken only while frames are measured to come late, and kept only if it is measured to help. There is no setting and no notice, and nothing is kept past the page. `DrawingSteps` (`game/drawing-steps.ts`) decides, from the time of each frame. `paceDrawing` (`game/drawing-pace.ts`) carries it out. The home screen, a game of its own, has no steps.

1. The canvas has at most 1.5 pixels to a world pixel
2. The canvas has at most 1 pixel to a world pixel
3. The world is drawn 30 times a second

- **What stays**: the canvas keeps its place and size on the page and is stretched to them. The physics steps, and with them brains and sounds, keep their rate: a drawing at 30 a second comes after two physics steps. A screen whose refreshes do not divide so has some more, 37 a second at 75 Hz. A project's picture is 480 pixels wide, less than half of the canvas at step 2, so it is as good
- **Late**: under 47 frames a second in each of 3 seconds on end. A screen of 50 Hz or more that gets all its frames is not late. Left out of account are the first 3 seconds of a world, 2 seconds after the conditions change or the page was hidden, half a second after a step, and any frame longer than half a second
- **Conditions**: the canvas its place would take, the project, the number of creatures asked for (by powers of two), and whether a brain editor is open
- **Down**: a step to fewer pixels is passed over where the canvas has less than 1.15 times as many across, and step 3 where fewer than 32 frames a second come, or where they come evenly, as on a screen of 40 Hz
- **Verdict**: a step is judged by the 3 seconds after it, by the middle one of the three. Fewer pixels must bring 1.15 times as many frames, and step 3 an even 28 or more. Otherwise the step is taken back. It is not tried again before the conditions have changed and 1 minute has passed, a time that doubles with each try in vain, up to 16 minutes. Where 1.5 pixels do not help, 1 is not tried. A trial in which the conditions change is dropped, and its step taken back
- **Up**: while the machine keeps up, the last step is let go of after 1 minute, or after a quarter of that time where the conditions have changed. If frames then come late the step is taken again, and the time doubles, up to 16 minutes. So a machine that needs a step sees it change ever more rarely
- **Seeing it**: each decision is logged at debug level as `[drawing]`, with its reason and the frame rate

### Thinking

A brain thinks 10 times in a second of simulation time, on every machine and at every time scale (`THINK_INTERVAL_MS`, 100 ms, in `think-turn.ts`). Everything else of the tick loop runs on every tick.

- **Turns**: each actor has turns to think exactly 100 ms apart (`thinkTurnAt`), offset by its id so that the turns of all are spread evenly over the ticks. It thinks in the first tick at or after a turn, once however many turns the tick passes. An actor thinks for the first time in the first tick after it is spawned.
- **No think**: while the simulation is paused, at time scale 0, and for an actor that is being dragged. A dragged actor goes on with its next turn.
- **The brain's clock**: `ctx.time` is the time at which the turn began, so it goes on by exactly 100 ms from one think to the next, and a timer of 1 second takes 10 thinks. `ctx.time` of the first think is the simulation time. The waits of `eat` and `shoot` go by this clock.
- **Course**: an actor follows the steering of its last think on every tick until its next one, which starts from none. What a rule does not renew there ends, and so does the course of a brain that has stopped or does not build. A course that aims somewhere (`Steering.turnFrom`) is turned to from the actor's heading in each tick, so the body does not swing past its aim. Its energy cost is taken in each tick.
- **What happened in between**: a think finds every actor bumped since the last one that still lives, and every sound that came and went (see Sounds). Sight, sides of sight and the touch of a barrier are read of the world as it stands at the think. A page change is carried out at the next think, whose sight is that of the new page.
- **Edits**: a changed brain runs from the actor's next turn, within 100 ms and the length of a tick.
- **Debug drawing**: the arrow and the target lines of the last think stand until the next.

A rehearsal counts in thinks of the creature under study: each `step` of its adapter runs the world until that creature has thought once more, and scripted inputs name those thinks.

### Vision System

Cone-based sight with line-of-sight occlusion:

1. **Spatial grid acceleration**: World divided into 150px cells. `rebuild()` called each tick. Vision queries iterate only cells overlapping the vision circle.
2. **Per-candidate checks** (in order):
   - Distance: squared distance <= range squared
   - Cone: `dot(facing, directionToTarget) >= cos(halfAngle)`
   - Line-of-sight: parametric ray-AABB slab intersection against precomputed obstacle bounds. If any obstacle blocks the ray, the target is not visible.
3. **When**: right before each think of an actor whose page has a tile that looks, for that actor alone.
4. **Output**: Unsorted array of `SightResult { actor, distanceSq }`.

### Barriers

A `Barrier` (`barrier.ts`) is an obstacle or one of the four walls, as a brain senses and targets it. `Engine.barriers` holds one per wall (left, right, top, bottom, numbered 1-4) and one per obstacle (numbered from 1).

- **Shape**: a rectangle in its own frame, placed by a pose the barrier reads on every call. An obstacle's pose is its Matter body, so a dragged or turned obstacle is current. A wall is a rectangle with no thickness.
- **Nearest point**: `nearestPoint(x, y)` is the point of the shape nearest to a creature's center. Sight and bump measure to it, and actions aim at it.
- **Id**: a negative number, wall n as -n and obstacle n as -(4 + n). Actor ids are never negative, so one number names an actor or a barrier.
- **Sight**: `queryVisibleBarriers()` runs when a `see obstacle` or `see wall` rule is evaluated. A barrier is visible when its nearest point is within range, inside the cone, and no other obstacle's own turned shape crosses the line to it. Sight between actors tests the obstacles' upright bounds instead.
- **Touch**: a creature touches a barrier when the gap between its body's circle and the nearest point is at most 1px. It is computed from positions, so it holds at every think that finds them in contact, in every host.

### Sides of Sight

`see` can look on one side of the creature (`sight-side.ts`). `front` is every direction within 45 degrees of the heading, that edge included; `left` and `right` are the rest of the cone on either side, and directly behind is `right`. The three never overlap and together cover the cone.

- **An actor** is on the side of its center, read when the rule is evaluated (`sightSideOf`).
- **A barrier** is on every side any part of it reaches. Its real shape is clipped to the side and the cone (`nearestPointOnSide`), and range, distance filters, "nearest" and the clear line use the nearest point of the clipped part. A barrier can so be seen on a side while its nearest point is outside the cone and `see` with no side does not find it.
- The rule's target and the point actions aim at do not depend on the side.
- `nearestPointOn(self, target, side)` (`barrier.ts`) answers the same question for a library, with no cone: a half-angle of PI, so `left` and `right` reach directly behind.

### Steering and Movement

The `Mover` class implements a blended steering system on top of Matter.js:

**Step, once per tick:**

1. Take the steering contributions the brain queued at its last think, each turn worked out from the heading now.
2. **Arbitrate**: If any contribution is `exclusive`, pick the highest-weight exclusive. Otherwise, blend all contributions using exponentiated weights (`weight^weightExponent`, default exponent=2, so priority 10 vs 0.5 gives ~400:1 influence).
3. **Smooth**: Apply EMA filter (cutoff frequency = smoothingHz) to reduce jitter.
4. **Throttle reduction**: `throttle *= lerp(1.0, forwardWhenTurning, |turn|)` -- turning hard reduces forward thrust.
5. **Speed modifier**: Apply `quickly`/`slowly` multiplier.
6. **Set rotation**: `sprite.rotation += turn * maxTurnRate * speedMul * dt`.
7. **Apply thrust**: Force along heading direction.
8. **Lateral damping**: Decompose velocity into forward/lateral components, dampen lateral by `lateralDamping` factor. Prevents sideways sliding.
9. **Max speed cap**: Clamp velocity magnitude.
10. **Return applied force** (used for energy cost calculation by AnimalComp).

**Built-in steering behaviors** (called by brain actuators):

| Function                                       | Behavior                                      |
| ---------------------------------------------- | --------------------------------------------- |
| steerToward(target, weight)                    | Face and move toward position                 |
| steerAwayFrom(target, weight)                  | Face and move away from position              |
| steerAvoid(target, weight)                     | Soft avoidance with ramp (inner/outer radius) |
| steerWander(target, barriers, weight)          | Move toward position, repelled by barriers    |
| steerForward(weight, speedMul)                 | Move along current heading                    |
| turnToward(target, weight)                     | Face target, no forward movement              |
| turnAwayFrom(target, weight)                   | Face away from target, no forward movement    |
| turnToAngle(angle, weight)                     | Face compass direction, no forward movement   |

**Avoidance of obstacles and walls** is part of `steerWander` alone. Each barrier within 60px pushes away from its nearest point, with a strength of `1 - distance / 60`, and the pushes add up. The push is blended with the pull toward the chosen place, at a weight of up to 2 against 1 for the pull, by the same exponentiated weights as contributions are. The blend is one contribution with the wander's own priority and speed. No other steering avoids anything a rule did not name.

### Blip System (Projectiles)

Blips are fast, pooled projectiles fired by the Shoot actuator.

| Constant             | Value     |
| -------------------- | --------- |
| BLIP_DAMAGE          | 10 energy |
| BLIP_SPEED           | 6 px/sec  |
| BLIP_RADIUS          | 4px       |
| BLIP_MAX_LIFETIME_MS | 3000ms    |
| MAX_ACTIVE_BLIPS     | 2000      |

**BlipPool**: Fixed-capacity object pool. Sprites are created once and toggled active/inactive via visibility and collision filter changes. `acquire()` pulls from a free list or allocates (up to cap). `release()` hides sprite, disables body, returns slot.

**Lifecycle**: Brain calls shoot -> engine spawns blip at actor position with velocity along facing or toward target -> blip travels straight -> on collision with actor (not shooter), drains BLIP_DAMAGE energy and releases to pool -> on collision with a wall or an obstacle, releases to pool -> if lifetime exceeded, releases to pool.

**Recoil**: Shooting applies a backwards impulse of `1.5 / body.mass` to the shooter. For plants, this routes through the spring integrator.

### Sounds

A creature can make one of 17 sounds: happy, sad, angry, scared, surprise, bored, hello, goodbye, laugh, win, lose, yum, ouch, zoom, soar, sparkle and pew. `sounds.ts` holds the notes of each: shape of the wave, pitch at the start and at the end, length, loudness and wobble. A sound is as long as its notes together, 0.2 to 1.2 seconds. The set is only ever added to, since a sound's tile id is made from its name.

- **One at a time**: `Engine.playSound` starts a sound for a creature that is silent and refuses one for a creature that is making a sound. At a think, the highest rule that fires so has the choice.
- **Cutting off**: a sound started with `immediately` cuts off the one its creature is making, and starts in the same tick. It cuts off only a sound started without `immediately`; one started with it plays to its end, and a further call is refused, with `immediately` too. Two rules that fire at every think so never cut each other off.
- **Time**: a sound lasts its length in simulation time. It ends at the top of the first tick at or after that, before any brain thinks, for a creature that is being dragged too. A paused world holds it. A rule that waits for the end goes on at its creature's next think.
- **Breaking off**: a sound breaks off when its creature dies, when another cuts it off, and when the engine shuts down. A change of page or a new brain lets it go on.
- **Being heard**: a sound can be heard from the tick after the one it started in, whatever order the creatures think in. One that is cut off can be heard to the end of the tick it is cut off in, so there is no gap between it and the one in its place. A creature hears at each think the sounds of that tick, and those that came and went since its last think, so it hears each at least once, however short. `Voices` keeps a sound that is over until every creature has listened. Of two sounds one creature made in that time, the earlier is heard first. One whose creature dies is gone at once.
- **To the person**: the app shows each sound as a picture (see Actor Rendering) and plays it on the computer (see Audible Sounds). Neither changes anything a brain does.

#### Audible Sounds

`SoundPlayer` (`game/sound-player.ts`) plays what the creatures of the open project make. The Playground scene shows it the engine's sounds once for each screen refresh, after the physics steps; it reads the engine and changes nothing there. A sound is heard from its start or not at all.

- **Samples**: `game/sound-synthesis.ts` makes them from the notes in `sounds.ts`, so no audio files are loaded. Every sound comes out about equally loud. Pitches are multiplied by 0.72 for a carnivore, 1 for a herbivore and 1.4 for a plant. The time scale makes a sound longer or shorter and leaves its pitch, between 0.5x and 2x; below 0.5x it is over before its time in the simulation is. Samples are made when first needed, and kept until the time scale changes.
- **Following the simulation**: a sound that ends, is cut off or loses its creature fades out within 8ms. While the simulation is paused, at 0x and while the page is hidden, all sounds are held and then go on from where they were.
- **Place**: a sound comes from the side its creature is on when it starts, at most 0.4 of the way to one speaker.
- **Many at once**: at most 8 sounds play. While they do, a further one is not heard. Equal sounds of one kind of creature that start within 50ms play as one, until the last of them ends. A limiter keeps the sum below clipping.
- **Behind a brain editor**: the world runs on while an editor is open. Over the world, which stays in sight, its sounds are at their full level. Behind an editor that is a dialog they are heard as if from behind a wall: the mix of all sounds, those under way too, goes through a high shelf that takes 9dB off the tones above about 500Hz, and is turned down to 0.8. The change takes 200ms each way. A shelf rather than a low-pass filter, which would make sparkle, all high tones, inaudible. Holding and muting work as with the editor closed.
- **Silence**: with the sounds muted, what plays fades out within 80ms and no new sound is played.
- **Leave to play**: audio tries to start as the game does. A browser may refuse it until the person clicks or presses a key on the page, or stop it later, as for a phone call; each click and key press asks again. Audio that is not running after 1 second counts as blocked. Sounds that start before it runs are missed, not played later. Where a browser has no audio, the app is silent and never counts as blocked.
- **Being told of a block**: the page's speakers alone know whether they are blocked (`Speakers.block`). `StartGame` hands them to the store, which the dashboard subscribes to. The first sound missed in each blocked spell, unless the sounds are muted, makes the speaker button glow once.
- **Output**: `game/sound-output.ts` holds the page's audio context, one for each game, and closes it with the game. The context is made with the game. Phaser's own sound manager is off: it resumes a suspended context on every step, which a held world must not do, and has no limiter. The live world of the home screen and the headless runs have no sound output.

### Scoring

**Per-archetype stats tracked:**

- `deaths`: total actors killed
- `totalLifespan`: sum of lifespans (for averaging)
- `totalSurvivalTime`: seconds survived by all actors, which gives the average before the first death
- `aliveCount`: current population

**Ecosystem score**: Geometric mean of animal average lifespans:

```
sqrt((avgCarnivoreLifespan + 1) * (avgHerbivoreLifespan + 1)) - 1
```

Plants are excluded (passive regen makes their lifespans incomparable). The score rewards both predator AND prey thriving together -- true ecosystem health.

**ScoreSnapshot** emitted each tick contains per-archetype stats, the ecosystem score, and elapsed simulation time.

### Population Management

- `desiredCounts` per archetype stored in Engine and saved in the project. A project that stores no counts uses each archetype's initial spawn count.
- UI population sliders (0-100 range) update desired counts with 200ms debounce.
- When an actor dies, a respawn is scheduled after the archetype's `respawnDelay`.
- If population is below target and no pending respawns cover the deficit, up to `MAX_SPAWNS_PER_TICK = 3` actors are spawned immediately.
- Spawn positions are chosen randomly, avoiding overlap with obstacles.

### Energy System

| Mechanic      | Implementation                                                                                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Passive regen | `energy += regenRate * dt` (plants only)                                                                                                                       |
| Passive decay | `energy -= decayRate * dt` (animals only)                                                                                                                      |
| Movement cost | `energy -= appliedForce * movementCostPerForce * dt`                                                                                                           |
| Eating        | Target loses up to 30 HP (BITE_ENERGY). Eater gains what was drained. 1-second cooldown. Diet rules enforced (carnivore eats herbivore, herbivore eats plant). |
| Being shot    | `drainEnergy(BLIP_DAMAGE)` -- lose 10 energy                                                                                                                   |
| Shooting cost | Shooter loses 5 energy (SHOOT_ENERGY_COST)                                                                                                                     |
| Death         | Energy <= 0: actor marked as dying, removed from world, stats recorded, respawn scheduled                                                                      |
| Cap           | Energy capped at maxEnergy on gain                                                                                                                             |

---

## Host Functions

### Actuators

#### Move

Queues steering commands for locomotion. Direction selected by modifier tiles:

| Modifier          | Behavior                                                                          |
| ----------------- | --------------------------------------------------------------------------------- |
| Forward           | Move along current heading                                                        |
| Toward [target]   | Steer toward target position; for a barrier, its nearest point                    |
| AwayFrom [target] | Steer away; prefers center-of-mass of the 2 nearest things the sensor found       |
| Avoid [target]    | Soft avoidance with inner/outer radius ramp                                       |
| Wander            | Random target that persists 2-7 seconds, then re-picks; avoids barriers           |
| (none)            | Same as Forward                                                                   |

Parameters: `Priority` (weight in steering blend, default 0.5). Speed modifiers: `Quickly` (stackable 0-3x, 50% boost per) / `Slowly` (stackable 0-3x, 50% reduction per). Returns void.

#### Eat

Attempts to consume a target actor. Resolves target from explicit argument, or rule's `targetActor` variable. Checks diet rules (predator's prey list must include target archetype; a barrier is never prey). Transfers up to 30 energy on 1-second cooldown. Returns Boolean (success/failure).

#### Say

Displays a chat bubble above the actor. Takes an optional text string and optional duration (seconds, default 5). Returns void.

#### Turn

Queues rotation steering without forward movement. Direction options:

| Modifier                    | Behavior                                                          |
| --------------------------- | ----------------------------------------------------------------- |
| Toward [target]             | Face target position                                              |
| AwayFrom [target]           | Face away from target                                             |
| Around                      | 180-degree turn from current facing                               |
| Left / Right                | Pure rotation (clockwise/counter-clockwise)                       |
| North / South / East / West | Face compass direction (North=-pi/2, East=0, South=pi/2, West=pi) |
| (none)                      | Continuous clockwise spin                                         |

Parameters: Priority, Quickly/Slowly. Returns void.

#### Shoot

Fires a blip projectile. Checks rate-based cooldown (default 2/sec, configurable 0-5 via Rate parameter). Costs 5 energy. Direction: toward the target, or a barrier's nearest point, if there is one, else along facing. Applies recoil impulse. Returns Boolean (success/failure: rate limit, insufficient energy, or blip cap reached), which the output `shot fired` holds too.

#### Play Sound

Makes the actor play a sound, which other actors can hear (see Sounds). Takes an optional Sound, optional `until done` and optional `immediately`. With no sound placed it plays hello. A placed value that holds nothing plays nothing, as does a name that is of no sound. Costs no energy. Returns void.

It is asynchronous. The call settles at once, so the rule goes on while the sound plays; with `until done` it settles when the sound ends or is cut off, and a child rule or a THEN rule waits for that. A call made while the actor is making a sound is dropped and settles at once, with `until done` too. With `immediately` it cuts that sound off instead, unless that one was started with `immediately` (see Sounds). A sound that is nothing, and a name that is of no sound, cut nothing off.

### Sensors

#### Bump

Fires when the actor's bumpQueue is non-empty (a collision occurred since the last think). Optional archetype filter modifier (Carnivore/Herbivore/Plant). In the same choice, Obstacle and Wall make it fire while the actor touches a barrier of that kind (see Barriers) and find no actors. The target is the first matching bumped actor, or the nearest touched barrier. Sets the same rule variables as See. Returns Boolean. Provides TargetActor capability to downstream tiles.

#### See

Fires when the actor's sightQueue contains matching entries (the actors visible at this think). Optional archetype filter modifier, or Obstacle or Wall in the same choice, which look for barriers instead of actors; and optional distance filter (Nearby: 0-3x repetition narrows threshold from 100px down; FarAway: 0-3x repetition expands threshold from 300px up); and optional side filter (InFront, Left, Right; see Sides of Sight), applied before the nearest is chosen.

Finds the nearest match. Sets rule variables:

- `targetActor`: ID of the nearest actor or barrier
- `targetPos`: position of the nearest actor; nil for a barrier
- `targetActors`: list of all matching IDs
- `targetPositions`: list of all matching actor positions; nil when any match is a barrier

For a barrier the positions are resolved from the ids when an action runs, since the point to act on moves with the acting creature. `targetPositions` is nil too when a library found actors and barriers together. A sensor that finds nothing sets all four to nil.

Returns Boolean. Provides TargetActor capability.

#### Hear

Fires at every think at which another actor's sound can be heard (see Sounds), up to 600px away between the centers of the two, all round and through obstacles. An actor does not hear itself. Optional Sound, to hear that sound alone; optional archetype filter (Carnivore/Herbivore/Plant); and the optional distance filter of See, with the same limits. A Sound placed that is nothing hears nothing.

Finds the nearest actor whose sound passes, and sets the same rule variables as See, with every actor whose sound passes as a match. Returns Boolean. Provides TargetActor capability.

The output `heard sound` (Sound) is the sound that nearest actor was heard by. It is nothing when no sound passes. A Hear whose placed Sound is nothing is not evaluated, so `heard sound` and `it` keep what its last evaluation left; a rule reads them then only if it fires without Hear, as with `or`.

---

## Tile Manifest

### Actuator Tiles (6)

Move, Eat, Say, Turn, Shoot, Play Sound

### Sensor Tiles (3)

Bump, See, Hear

### Output Tiles (2)

Shot Fired (Boolean, from Shoot), Heard Sound (Sound, from Hear)

### Modifier Tiles (29)

**Movement direction**: Forward, Toward, AwayFrom, Avoid, Wander, TurnAround, TurnLeft, TurnRight, DirectionNorth, DirectionSouth, DirectionEast, DirectionWest

**Actor kind filter**: Carnivore, Herbivore, Plant

**Barrier kind filter**: Obstacle, Wall (exclusive with the actor kind filter)

**Distance filter**: Nearby, FarAway

**Side filter**: SightSideFront, SightSideLeft, SightSideRight (tiles of their own, not Turn's)

**Speed**: Quickly, Slowly

**Actions that take time**: UntilDone (the rule waits until the action has finished), Immediately (the action starts now, cutting off what the creature is doing of the same kind). Any asynchronous action can take them, and says itself what counts as the same kind and what it does not cut off. Play Sound takes both

**Time units**: Milliseconds, Seconds

### Parameter Tiles (6)

AnonymousActorRef (hidden), AnonymousSound (hidden), DelayMs, Duration, Priority, Rate

### Literal Tiles (19)

- `me` -- returns the executing actor as ActorRef
- `it` -- returns the rule's target, an actor or a barrier (requires TargetActor capability from Bump/See/Hear sensor)
- One for each of the 17 sounds, by its name

### Variable Factory Tiles (3)

Vector2 (user-creatable), ActorRef (user-creatable), Sound (user-creatable)

### Accessor Tiles (6)

**Vector2 fields**: x (Number), y (Number)

**ActorRef fields**: id (Number, read-only), position (Vector2), energy pct (Number, read-only), current page (Page, read-only)

---

## Custom Type System

### Vector2

Struct type with fields `x: Number`, `y: Number`. Represents world positions. Used as move targets, accessor results, and variable type.

Conversions: Vector2 -> String yields "(x.xx, y.yy)".

Custom literal editor in brain editor: two number input fields in a grid, validation (both non-empty, valid floats), creates `new Vector2(x, y)`.

### ActorRef

Struct type with fields `id: Number`, `position: Vector2`, `rotation: Number`, `energy pct: Number` (optional), `forward: Vector2`, `kind: String`, `current page: Page` (optional) and `sound: Sound` (optional). Only id, position, energy pct and current page have accessor tiles. References an actor in the world, or a barrier.

Can be backed by either:

- **Function resolver**: lazy, always resolves to current actor state
- **Direct reference**: snapshot at assignment time

Conversions: ActorRef -> Number yields actor ID (or 0). ActorRef -> Vector2 yields position (or origin).

`current page` is the page the creature's brain is on when it is read. It is nil for a dead creature and for one whose brain is on no page.

Writing an actor's position moves it to the nearest place where its whole body is inside the world: each coordinate is kept at least the body's radius from the edges. A coordinate that is not a number leaves the actor's own as it was. Obstacles are not considered; the physics pushes an actor out of one.

A barrier reads as follows: id and Number, its negative id; position and Vector2, an obstacle's center or the wall's point nearest the reading actor; String, its kind and number (`obstacle 3`, `wall 2`); kind, `obstacle` or `wall`; energy pct, current page and sound, nil. Writing its position or rotation is accepted and changes nothing. It always exists.

### Page

Struct type with the read-only fields `name: String` and `number: Number`, the page's position in its brain counting from 1. Read from an actor's `current page`, it is a snapshot: a stored value does not change when the actor changes page. It has no accessor tiles and no variable factory.

Conversions: Page -> String yields the name, Page -> Number the position. The one to String costs less, so a reader that takes either, such as `switch page`, reads the name.

`equal to` and `not equal to` compare a Page, on either side, by the three forms `switch page` accepts:

| Compared with | Same page when |
| --- | --- |
| String | it is the page's id, which a page tile and core's `current page` sensor hold, or the page's name, exactly as written |
| Number | it is the page's position, counting from 1 |
| Page | both are one page, or have one name |

Page ids differ from brain to brain, so a page tile matches only creatures that run the same brain, while a name or a position matches creatures of any kind. When either side is nil or not-a-number, both operators yield false.

### Sound

Struct type with the field `name: String`, the name of one of the sounds (see Sounds). It has no accessor tile. A variable of the type holds nil until a brain assigns it. `PlaySoundOptions`, with the optional `immediately: Boolean`, is the options type of `playSound` in user TypeScript.

Conversions: Sound -> String yields the name. `equal to` and `not equal to` compare two Sounds by name; when either side is nil, both yield false.

---

## Library API

What user TypeScript reaches of this app, declared in `lib/wendoo.ecosim.d.ts`, which `npm run generate:ambient` writes from the registrations. The app's library, `@lib/wendoo-lang/lib-ecosim`, exports `sounds` beside it (see The Names of the Sounds).

| Call | Result |
| --- | --- |
| `ctx.self` | The actor running the brain |
| `ctx.engine.getActorsByArchetype(archetype)` | Every living actor of that kind |
| `ctx.engine.getActorById(id)` | The actor or barrier of that id, or null |
| `ctx.engine.getObstacles()`, `ctx.engine.getWalls()` | Every barrier of that kind, in the order of their numbers |
| `actorRef.kind` | `carnivore`, `herbivore`, `plant`, `obstacle` or `wall` |
| `actorRef["current page"]` | The page the actor's brain is on, with `name` and `number`; undefined for a barrier |
| `actorRef.sound` | The `Sound` the actor can be heard to make; undefined for a silent actor and for a barrier |
| `actorRef.playSound(sound, options?)` | Has the actor make the sound. Awaited, waits until it is over: true, or false at once when none starts |
| `actorRef.nearestPointOn(target, side?)` | The point of `target` nearest to `actorRef`, or null |
| `ctx.brain.getTargetActor()`, `ctx.brain.getTargetPosition()` | The rule's target and the point actions act on, or null |
| `ctx.brain.setTargetActor(target, found?)` | Sets or clears the rule's target |

- **`nearestPointOn`**: an actor's point is its center; a barrier's is the nearest point of its surface, as `see` measures it. `side` is `front`, `left` or `right`, and gives the nearest point of the part of the target on that side, all the way round (see Sides of Sight). It is null when no part is there, for any other `side`, when either value stands for nothing, and when `actorRef` is a barrier.
- **`setTargetActor`**: writes the four rule variables `see` writes. Null, or an actor that has died, clears them. `found` is everything the sensor found, and is only the target when absent; actors that have died are left out, the target is always counted, and actors and barriers may be mixed. A sensor calls it with null when it finds nothing: rule variables keep their value between frames, and a rule without its own reads its parent's.
- **`playSound`**: an asynchronous host method that starts a sound under the rules of `Engine.playSound` (see Sounds): it is dropped while the actor makes a sound, and `{ immediately: true }` cuts off one that was started without it. Any living actor can be made to play. No sound starts, and the result is false, when it is dropped, for a barrier, for an actor that has died, and for a `Sound` whose name is of no sound; such a name is logged as a warning the first time it is asked for. The result is true once the sound is over: at its end, when another cuts it off, or when its actor dies. Without `await` the call starts the sound and the code goes on. A change of page or a new brain ends the wait and lets the sound go on.
- **`sound`**: what `hear` can find of the actor at this think, by the same rule (`Engine.audibleVoice`). It holds no distance: it is read of an actor however far away, and of the reading actor itself. It has no accessor tile.

### The Names of the Sounds

`lib/sounds.ts` exports `sounds`, which has a `Sound` for each sound of `src/brain/sounds.ts` under its name, so that a misspelled name does not compile. `npm run generate:ambient` writes it, and `ecosim-ambient-declarations.spec.ts` checks that it is current.

```ts
import { Actuator, type Context } from "wendoo";
import { sounds } from "@lib/wendoo-lang/lib-ecosim";

export default Actuator({
  name: "cheer",
  onExecute(ctx: Context): void {
    ctx.self.playSound(sounds.happy);
  },
});
```

An actuator that only starts a sound has a plain `onExecute`: an `async` one in a child rule holds up the rule above it.

### The Detect Library

`extensions/lib-ecosim-detect` is a sensor written in this API. It takes the modifiers of `see`, with the same thresholds, and finds what they allow in any direction, at any distance and through obstacles; with no kind it finds actors only. It filters first and takes the nearest of what is left, by the distance to `nearestPointOn`, so with a side it measures to the part on that side. Everything left is `found`. A library cannot declare the TargetActor capability, so the `it` tile is not accepted after `detect` alone.

---

## Brain Persistence

Brain programs are saved in the project, as persisted brain JSON keyed by archetype in its `brains` app data.

An archetype the project stores no brain for runs an empty brain, which is saved to the project.

The edits of an open brain are saved as they go live (`docs/specs/live-brain-editor.md`, "Live edits"). They are also saved before the project closes, moves or is exported, and as the page is hidden. A save that fails is made again with the next edit or as the editor closes.

---

## UI Layer

### App Layout

Full-height flex container with dark background:

```
+----------------------------------------------+------------+
|                                               |            |
|            Phaser Game Canvas                 |  Sidebar   |
|            (flex-1, min-w-0)                  |  (w-80)    |
|                                               |            |
+----------------------------------------------+------------+

[BrainEditorDialog -- over the canvas, or a modal dialog in a small window]
[DocsSidebar -- fixed overlay on right side]
[Toaster -- notification popups]
```

The sidebar has its place beside the canvas in a window at least 70rem (1120px) wide and 560px high. In any other it is folded away, and the canvas has the whole window. The brain editor covers the canvas, in a window at least 40rem (640px) wide and 560px high. In any other it is a modal dialog. A window that is resized from one to the other turns the open editor, which keeps its page, its picker, the conversation and what is being typed. The canvas neither moves nor changes size as the editor opens or closes. What the editor covers is `inert`.

While the sidebar is folded away:

- Two buttons stand over the canvas at the top right, 40px, or 48px under a coarse pointer. One opens the brain editor as Edit Brains does, carries the mark with the number of problems, and is unavailable when Edit Brains is. The other opens the sidebar as an overlay, which slides in over the right edge and has a close button in its toolbar. Home and Settings are items of the project menu
- An editor over the canvas has a button for each tab: World in its top row, and Assistant in its header, beside Undo and Redo. Each opens the overlay on its tab, or closes it where that tab is in sight. The one for Assistant carries the dot while its tab is not in sight. Documentation is in the editor's menu
- The overlay dims what is behind it, takes it out of reach, and closes at a press there. On the Assistant tab it does none of this: the editor ends where the overlay begins and stays in use, and keeps that width if the overlay is turned to World. The canvas neither moves nor changes size. Escape closes it after the tile picker, a marked rule and the documentation, and before the editor. The keyboard goes back to the button that opened it, unless something in the rules holds it. Opening the overlay closes the documentation, which would cover it. Documentation opened from inside the overlay gives the keyboard back to it
- Opening or closing the editor closes the overlay. Nothing is dragged in the world while it is open
- A window that shrinks leaves the sidebar open as an overlay while the keyboard is in it, and one that grows puts it in its place on the same tab. It is never mounted anew

### Sidebar Content

Top to bottom:

1. **Toolbar**: the profile chip at the left, About and Documentation at the right. It stays while the rest scrolls
2. **Playback**, in one row: round play/pause button, labeled with what pressing it does; the Time Scale slider, 0-2x (0.1 steps), with its value; and the speaker button. The speaker is on while the sounds are neither muted nor blocked by the browser, and is drawn and named differently on and off. A press that finds it off turns the sounds on, even when the press itself lifts the block before its click. A block is never kept as a choice
3. **Edit Brains**: opens the brain editor on the archetype it last showed in this project, kept while the app runs, and on the herbivore where it has shown none. It has a mark with the number of problems in all brains together. An alert stands under it when the brains could not be loaded, since it is unavailable then. While the editor stands over the world, the tabs World and Assistant take its place and size, and nothing around them moves. World shows Liveliness and Populations, Assistant the conversation about the open brain, in the height that is left. The arrow keys move between the tabs, and Enter or Space shows one. A dot on Assistant says that it is working or has answered while World is shown. See `docs/specs/live-brain-editor.md`, "The panel tabs"
4. **Liveliness**: its name, the ecosystem score as a large figure, the chart of the populations, elapsed time (M:SS) and total death count. Its name is the control that folds it down to the name and the score. The history goes on while it is folded
5. **Populations**: for each archetype its tile art and one bar, on a scale by square root from 0 to 100. The flag marks how many are wanted and carries the number; it is the slider, dragged, or moved by keys one at a time, by ten with Page Up and Page Down, and to the ends with Home and End. The bar is solid up to the number alive, outlined from there to the flag, and dimmer past it. A press elsewhere on the bar brings the flag there. A touch does so as it is lifted or once it has gone 8px along the bar, so that the panel can be scrolled from it. The number wanted is saved after 200ms without a change
6. **Dev Panel**, folding: the Debug Draw switch, and the VS Code bridge with its build issues where the host and the settings show it. It stands at the bottom of the panel and opens upward, up to half of the panel's height; what it holds then scrolls
7. **GitHub link**

Liveliness and Populations scroll where they do not fit. In a low window (less than 560px high) playback and Edit Brains scroll with them.

What is folded and whether the sounds are muted are kept in the browser, for all projects. The mute choice of a person who is signed in is kept under an entry that names them, and leaves the shared one as it is; without one of their own they have the shared one. A sign-in or sign-out takes effect at once. Folder host mode uses the shared one. With nothing kept, the Dev Panel is folded, Liveliness is unfolded and the sounds are on.

The chart shows how many of each archetype were alive over the last 60 seconds of simulation time, one line each in the archetype's color, named at its end by a letter. Its scale runs from 0 to the largest number in the history. The lines are set apart by a line's width, so equal counts do not hide each other. The history is built from the score snapshots the panel is given: it stands still while no simulation time passes and starts over when the time goes back, as it does with another project or a rebuilt world. The chart has a text alternative with the current numbers.

The panel is 20rem wide, and as an overlay at most 88% of the window. Text is 13px at least and has a contrast of 4.5 to 1 or more. Controls are 44px high under a coarse pointer and 36px or more otherwise.

### Brain Editor Dialog

Opens from Edit Brains, over the world or as a dialog (see App Layout), and gives the keyboard back to it as it closes, or to the button over the canvas while the sidebar is folded away. Over the world the ground between the rules is see-through. The zoom starts at 70%, or at 100% under a coarse pointer, is one for all archetypes, and is kept while the app runs. Uses `BrainEditorDialog` from `@wendoo/ui`, configured via `BrainEditorConfig`. The editor displays the full brain program as pages of rules, each rule having When-side (sensors/conditions) and Do-side (actuators/actions) tiles. Users choose tiles from the picker docked at the bottom of the rules (`docs/specs/dial-picker.md`), set parameters, and see each edit at work in the simulation as they make it. The editor closes with a single Close control and asks nothing.

Its top row has a tab for each archetype, with tile art and name. Changing tab sends a waiting edit live and stops the assistant, whose edits stay; the assistant's panel stays open or closed and shows the conversation about the other brain. A brain with problems has a mark with their number beside its tab, which opens the list of them. The archetype's name stands for its brain's: in the assistant's panel, a saved file and a print. The brain's own name is not shown. The rules are in `docs/specs/live-brain-editor.md`, "Creature tabs".

Each archetype's undo history lasts until the project closes, and the menu has Undo All Changes. When edits go live, and what reaches the actors, is in `docs/specs/live-brain-editor.md`, "Live edits".

### Score Snapshot Polling

App.tsx polls `scene.getScoreSnapshot()` every 250ms. Uses smart dedup: only triggers React re-render if a value the dashboard shows differs from the previous snapshot: the alive counts, the deaths, the elapsed time in whole seconds, and the ecosystem score.

### Theme

Motion is the same whatever the system's reduced-motion setting, and so is what shows through see-through grounds whatever its transparency setting.

OKLch color space tokens for light/dark modes. Key tokens: background, foreground, primary, secondary, muted, accent, destructive, border, ring. Interface text is set in Lexend, which the app ships in `public/assets/fonts/lexend` with its license, with the system font behind it; `globals.css` sets it as `--font-sans`. Tile labels and other monospaced text are set in Roboto Mono, which `packages/ui` ships in `src/assets/fonts/roboto-mono` with its license, with system monospace fallbacks. Border radius: 0.5rem.

---

## Docs Integration

### Routing

`main.tsx` checks the URL path. If it starts with `/docs`, the standalone `DocsPage` component renders instead of the simulation `App`. URL pattern: `/docs/{tab}/{entryKey}` (e.g., `/docs/tiles/see`).

### Docs Registry

`docs-registry.ts` uses Vite's `import.meta.glob()` to eagerly load all markdown files from `content/en/tiles/` and `content/en/patterns/`. A manifest (`manifest.ts`) maps tile IDs and pattern IDs to content keys. The `buildDocsRegistry()` factory from `@wendoo/docs` merges app-specific docs with core docs.

### Docs Sidebar

The `DocsSidebarProvider` context manages sidebar visibility, active tab, and navigation state. The BookOpen button in the Sidebar toolbar toggles it. The sidebar renders as a fixed overlay on the right side of the screen.

### Brain Editor Integration

Two connection points:

1. **Tile documentation**: The brain editor config includes an `onTileDocs` callback. It is reached from the "Docs" entry of a placed tile's menu, which a right-click or a long press on the tile opens, and the `...` button of the tile picker's bar for the marked tile. It opens the docs sidebar to that tile's documentation page.
2. **Docs toggle in editor toolbar**: `docsIntegration: { isOpen, toggle, close }` adds a docs toggle button to the brain editor toolbar and auto-closes docs when the editor dialog closes.

### Content Format

Markdown files support:

- ` ```brain ` fences that render visual tile/rule blocks
- `` `tile:tile.op->add` `` inline syntax for tile chips
- `` `tag:Operator;color:#FFE500` `` for colored badges

---

## Debug Visualization

When debug mode is toggled:

- **Vision cones**: Filled wedge from each actor's position spanning their FOV arc (20-point arc approximation), colored per archetype.
- **Movement intent arrows**: Arrow from Actor showing desired heading and throttle magnitude. Arrow length scales with `throttle * speedMultiplier`. Color: red if slowed, cyan if quickened. Arc indicator for turn direction/magnitude.
- **Spatial grid heatmap**: Cell density overlay with `heatColor(count / maxCount)`. White grid lines at 12% opacity.
- **Matter.js debug**: Physics body outlines when Phaser debug rendering is enabled.

---

## Implementation Phases

Each phase produces a working, verifiable artifact. Phases are sequential unless noted. Present each completed phase for review before proceeding.

### Phase 1: Project Scaffolding

**Goal**: Empty Vite + React + Phaser app that renders a canvas with a dark background.

**Deliverables**:

- Vite config (dev + prod) with React plugin, path aliases (`@/*`, `@wendoo/ui`, `@wendoo/docs`)
- `index.html` with `#root` div
- `main.tsx` rendering an `App` component
- `globals.css` with Tailwind imports and OKLch theme tokens
- `postcss.config.js` with Tailwind plugin
- `biome.json` configured (120 char, 2-space indent)
- `PhaserGame.tsx` creating a Phaser game instance (Matter.js, canvas fitted to its place, dark blue background)
- Boot scene that transitions to an empty Playground scene
- App.tsx layout: game canvas fills available space
- `package.json` with all dependencies and scripts

**Verification**:

- `npm run dev` starts without errors
- Canvas renders at correct resolution with dark blue background
- Resizing the browser window scales the canvas proportionally
- `npm run check` passes (Biome)
- `npm run build` succeeds

### Phase 2: Simulation Engine Foundation

**Goal**: Actors spawn, tick, and move in the physics world with configurable archetypes but no brain integration.

**Deliverables**:

- `archetypes.ts` with all three archetype configs (physics, mover, energy, vision, spawn counts)
- `actor.ts` with Actor class: sprite creation, energy system (regen/decay), energy gauge, death detection. Brain-related fields exist as stubs (no brain compilation yet).
- `movement.ts` with Mover class: full steering arbitration, force application, lateral damping, speed capping. Include all steering behavior functions (steerToward, steerAwayFrom, steerAvoid, steerWander, steerForward, turnToward, turnAwayFrom, turnToAngle).
- `engine.ts` with Engine class: miniplex ECS world, typed archetype queries, tick loop (energy update, mover step, death/respawn), spawn/kill lifecycle, desired count management.
- `spatial-grid.ts` with SpatialGrid: 150px cells, clear/insert/rebuild.
- `score.ts` with ScoreTracker: per-archetype stats, ecosystem score formula, snapshot emission.
- Playground scene: the project's obstacles, collision category setup, dynamic texture generation (circles + eyes), actor spawning, collision events (actor-actor bump queuing), calling engine.tick() before each physics step, energy gauge updates each frame.
- `lib/color.ts` with heatColor().

**Verification**:

- Actors spawn as colored circles (red carnivores, orange herbivores, green plants)
- Herbivores/carnivores have eyes near the front
- Plants are half-size with no eyes
- Actors with no brain wander randomly or stand still
- An energy gauge shows under each hungry actor (green, then yellow, red when low) and under no well-fed one
- Actors die when energy hits zero (carnivores starve first due to decay rate 4)
- Dead actors respawn after their archetype's respawn delay
- Obstacles render as solid blue-gray blocks; actors collide with them and walls
- Score tracking produces valid snapshots

### Phase 3: Brain Integration -- Core + Custom Types

**Goal**: Brain language runtime boots, actors execute brain programs, but only core tiles work (no app-specific sensors/actuators yet).

**Deliverables**:

- `bootstrap.ts`: calls `registerCoreBrainComponents()`, registers tile visual provider
- `type-system.ts`: Vector2 and ActorRef struct types with field getters, assignment overloads, conversions (ActorRef->Number, ActorRef->Vector2, Vector2->String)
- `execution-context-types.ts`: type guards `hasActorData()`, `getSelf()`, `getReferent()`, `getRuleTarget()`
- `tileids.ts`: all tile ID string constants
- Actor class: compile BrainDef, initialize brain with actor as ctx.data, call brain.think() at each of its turns to think, brain.shutdown() on death
- `brain/index.ts` barrel: `registerBrainComponents()` calling registerFns() then registerTiles()
- Brain compiles and runs core tiles (OnPageEntered, Timeout, SwitchPage) on actors

**Verification**:

- `registerCoreBrainComponents()` and `registerBrainComponents()` complete without errors
- An actor given a brain with an OnPageEntered sensor + SwitchPage actuator correctly switches pages
- An actor given a Timeout sensor triggers after the specified delay
- Actor type guards correctly extract Actor from ExecutionContext
- Vector2 and ActorRef types resolve fields correctly

### Phase 4: Sensors -- Bump and See

**Goal**: Actors can sense their environment through collision and vision.

**Deliverables**:

- `vision.ts`: cone-based visibility queries with spatial grid acceleration and AABB ray-cast LOS checks
- `brain/fns/sensors/bump.ts`: Bump sensor with archetype filter, targetActor variable setting, TargetActor capability
- `brain/fns/sensors/see.ts`: See sensor with archetype filter, Nearby/FarAway distance filters (stackable), nearest-actor selection, rule variable setting (targetActor, targetPos, targetActors, targetPositions)
- `brain/fns/utils.ts`: resolveTargetPosition(), resolveTarget()
- `brain/fns/action-def.ts`: ActionDef type
- Sensor tile registrations in `tiles/sensors.ts`
- Sight looked at right before each think, for the actor that thinks

**Verification**:

- Bump sensor fires when two actors collide; archetype filter works correctly
- See sensor detects visible actors within range and FOV
- See sensor respects LOS -- actors behind obstacles are not visible
- Nearby/FarAway modifiers correctly narrow/expand detection distance
- Archetype filter on See correctly filters results
- Thinks, and the sight each needs, are spread over the ticks
- Rule variables (targetActor, targetPos) are set correctly for downstream use

### Phase 5: Actuators -- Move, Turn, Eat

**Goal**: Actors can move, turn, and eat using brain-programmed behaviors.

**Deliverables**:

- `brain/fns/actuators/move.ts`: Move actuator with Forward, Toward, AwayFrom, Avoid, Wander direction modes. Wander state persists via callSiteState (random target, 2-7s duration). Priority and speed (Quickly/Slowly) parameters.
- `brain/fns/actuators/turn.ts`: Turn actuator with Toward, AwayFrom, Around, Left, Right, N/S/E/W direction modes. Compass angles. Priority and speed parameters.
- `brain/fns/actuators/eat.ts`: Eat actuator with diet validation, 30 HP transfer, 1-second cooldown, Boolean return.
- Actuator tile registrations in `tiles/actuators.ts`
- Modifier tile registrations in `tiles/modifiers.ts` (all 22 modifiers)
- Parameter tile registrations in `tiles/parameters.ts` (all 5 parameters)

**Verification**:

- An actor with "See herbivore -> Move toward it" correctly chases herbivores
- An actor with "Move wander" roams with periodic target changes every 2-7 seconds
- Quickly/Slowly modifiers visibly change movement speed (stackable)
- Priority blending works: high-priority steering dominates low-priority
- Turn actuator rotates actor to face compass directions correctly
- Eat actuator transfers energy between predator and prey
- Eat respects diet rules (carnivore cannot eat plant)
- Eat cooldown prevents rapid consumption
- A complete predator-prey loop works: carnivore sees herbivore, chases, bumps, eats

### Phase 6: Shoot Actuator + Blip System

**Goal**: Actors can fire projectiles that damage other actors.

**Deliverables**:

- `brain/blip.ts`: Blip class and BlipPool (fixed capacity 2000, sprite recycling, lifetime management)
- `brain/fns/actuators/shoot.ts`: Shoot actuator with rate limiting (default 2/sec, Rate parameter 0-5), 5 energy cost, directional blip spawn, recoil impulse (1.5/mass), plant spring integration for recoil
- Blip texture generation in Playground (white 4px circle)
- Engine: `spawnBlip()`, blip tick/expiry, `handleBlipActorCollision()` (10 damage, self-immune), `handleBlipWallCollision()`
- Collision event routing for blips (CATEGORY_BLIP bitmask)
- PlantComp: spring anchor physics (k=200, c=12), `applyImpulse()` for recoil

**Verification**:

- Shoot actuator fires visible blip projectiles
- Blips travel in straight line at BLIP_SPEED (6 px/sec)
- Blip colliding with actor (not shooter) drains 10 energy
- Blip colliding with wall or obstacle despawns
- Blip expires after 3 seconds
- Rate limiting enforced (cannot exceed 5 shots/sec)
- Shooting costs 5 energy
- Recoil pushes shooter backward (visible on light actors)
- Plant recoil uses spring integrator (wobbles, then returns to anchor)
- Blip pool recycles sprites correctly (no allocation during steady-state)

### Phase 7: Say Actuator + Remaining Tiles

**Goal**: Complete tile manifest. All actuators, sensors, modifiers, parameters, literals, accessors, and variable factories registered.

**Deliverables**:

- `brain/fns/actuators/say.ts`: Say actuator with optional text and duration parameters
- Actor chat bubble rendering: white rounded-rect, triangle pointer, positioned above sprite, auto-dismiss (5s default or custom), timer reset on repeated text
- `tiles/literals.ts`: "me" (returns getSelf()) and "it" (returns getRuleTarget(), requires TargetActor capability)
- `tiles/accessors.ts`: Vector2 (x, y) and ActorRef (id, position, energy pct) field accessors
- `tiles/variables.ts`: Vector2 and ActorRef variable factory tiles
- `tiles/tile-visuals.ts`: complete tile ID -> visual mapping (labels + icon URLs)
- `tiles/tile-colors.ts`: tile kind -> color mapping (when/do states)
- `tiles/visual-provider.ts`: genVisualForTile() with fallback chain
- `tiles/data-type-icons.ts`: type ID -> icon and display name maps
- SVG icon assets in `public/assets/brain/icons/` for all tiles

**Verification**:

- Say actuator displays chat bubble above actor with correct text and timing
- "me" literal resolves to executing actor's ActorRef
- "it" literal resolves to target actor from sensor (only available after Bump/See)
- Accessor tiles correctly extract fields: [actor].position returns Vector2, [vec2].x returns Number
- Variable factories create user-named variables of correct type
- All tiles render with correct labels and icons in the brain editor picker
- genVisualForTile() produces complete visuals for all registered tiles (no missing icons warnings)

### Phase 8: React UI -- Sidebar + Brain Editor

**Goal**: Full React sidebar with live stats and brain editor dialog.

**Deliverables**:

- `components/Sidebar.tsx`: complete dashboard with all sections (playback, Edit Brains, Liveliness with its chart, Populations, Dev Panel, GitHub link). Folded away in a window without room for it, and then an overlay with a backdrop.
- `brain-editor-config.tsx`: BrainEditorConfig builder with data type icons, names, variable factory predicate, Vector2 custom literal type (dual number inputs with validation), getDefaultBrain() loader
- App.tsx: full layout wiring -- scene ready callback, score polling (250ms + dedup), time speed sync, population count sync (load from the project), brain editor open/close state, the folded sidebar
- `services/starter-project.ts`: the starter project, its brains for `getDefaultBrain()`, and seeding a folder project from it
- `PhaserGame.tsx`: useLayoutEffect for game creation, SCENE_READY_KEY callback, cleanup on unmount

**Verification**:

- Sidebar displays live ecosystem score and, for each archetype, how many are alive and how many are wanted
- Time slider (0-2x) correctly speeds up/slows down simulation
- Population sliders change desired counts; missing actors spawn at once, and a surplus goes down as actors die
- Population counts persist across page reloads
- In a window with room the editor stands over the world, which runs on in sight, and the sidebar stays in use
- Edit Brains opens the brain editor on the archetype last shown, and the tabs turn it to the others
- Brain changes in editor are applied to all actors of that archetype immediately
- Brain changes persist to the project
- Closing and reopening the editor shows the brain and its undo history as they were left
- "Load Default Brain" loads the starter project's brain for the archetype
- The folded sidebar slides in and out, with a backdrop but on the Assistant tab
- Score polling dedup prevents unnecessary React re-renders

### Phase 9: Docs Integration

**Goal**: Tile documentation sidebar and standalone docs page.

**Deliverables**:

- `docs/manifest.ts`: metadata entries for all 34+ tiles and 6+ pattern docs
- `docs/content/en/tiles/`: markdown documentation for each tile (see, bump, move, eat, say, turn, shoot, and modifiers/parameters)
- `docs/content/en/patterns/`: markdown documentation for programming patterns (flee-predator, hunt-and-eat, etc.)
- `docs/docs-registry.ts`: Vite glob imports, registry builder, merge with core docs
- `DocsPage.tsx`: standalone page at `/docs` route using SharedDocsPage from @wendoo/docs
- `main.tsx` routing: URL path check for `/docs` prefix
- DocsSidebarProvider + DocsSidebar integration in App.tsx
- Brain editor `onTileDocs` callback -> opens docs sidebar to tile page
- Brain editor `docsIntegration` -> docs toggle button in editor toolbar
- Sidebar BookOpen button -> toggles docs sidebar

**Verification**:

- Navigating to `/docs` shows the standalone documentation page
- Docs sidebar opens via BookOpen button in the simulation sidebar
- Right-clicking a tile in the brain editor and selecting "Docs" opens its documentation
- Selecting "Docs" in the `...` menu of the tile picker's bar opens the marked tile's documentation
- Docs toggle button in brain editor toolbar shows/hides docs sidebar
- All tile documentation pages render correctly with brain-fence code blocks and inline tile chips
- Pattern documentation pages display correctly
- URL syncs with navigation state (`/docs/tiles/see`, etc.)
- Browser back/forward navigates docs history

### Phase 10: Debug Visualization + Polish

**Goal**: Debug overlays, visual polish, and production readiness.

**Deliverables**:

- Debug vision cone rendering: filled wedge per actor (20-point arc, archetype color)
- Debug movement intent arrows: direction + throttle + speed indicator, color coding
- Debug spatial grid heatmap: cell density overlay with heatColor, grid lines
- Prod build config: Terser minification (2-pass), Phaser manual chunk, sonner dedup
- Performance: ensure 60fps with 100 actors + blips active

**Verification**:

- Toggle Debug button activates/deactivates all debug overlays
- Vision cones display correct FOV arc and range per archetype
- Movement arrows show intended heading, length scales with throttle \* speed
- Grid heatmap correctly reflects entity density (brighter cells = more actors)
- Production build succeeds and runs without errors
- No console warnings or errors in steady-state simulation
- Frame rate stays above 55fps with default population counts

---

## Appendix: Key Behavioral Constants

| Constant                     | Value           | Location        |
| ---------------------------- | --------------- | --------------- |
| THINK_INTERVAL_MS            | 100ms           | think-turn.ts   |
| MAX_SPAWNS_PER_TICK          | 3               | engine.ts       |
| BITE_ENERGY                  | 30              | eat.ts          |
| EAT_COOLDOWN                 | 1000ms          | eat.ts          |
| SHOOT_ENERGY_COST            | 5               | shoot.ts        |
| BLIP_DAMAGE                  | 10              | blip.ts         |
| BLIP_SPEED                   | 6               | blip.ts         |
| BLIP_RADIUS                  | 4               | blip.ts         |
| BLIP_MAX_LIFETIME_MS         | 3000            | blip.ts         |
| MAX_ACTIVE_BLIPS             | 2000            | blip.ts         |
| RECOIL_IMPULSE               | 1.5 / body.mass | shoot.ts        |
| SPATIAL_GRID_CELL_SIZE       | 150             | spatial-grid.ts |
| WANDER_MIN_DURATION          | 2000ms          | move.ts         |
| WANDER_MAX_DURATION          | 7000ms          | move.ts         |
| WANDER_AVOID_RADIUS          | 60px            | movement.ts     |
| WANDER_AVOID_WEIGHT          | 2               | movement.ts     |
| TOUCH_GAP_PX                 | 1px             | bump.ts         |
| NEARBY_BASE_DISTANCE         | 100px           | see.ts          |
| FARAWAY_BASE_DISTANCE        | 300px           | see.ts          |
| CHAT_BUBBLE_DEFAULT_DURATION | 5s              | actor.ts        |
| PLANT_SPRING_K               | 200             | archetypes.ts   |
| PLANT_SPRING_C               | 12              | archetypes.ts   |
| SCORE_POLL_INTERVAL          | 250ms           | App.tsx         |
| POPULATION_DEBOUNCE          | 200ms           | Sidebar.tsx     |
| WORLD_WIDTH                  | 1024            | world-definition.ts |
| WORLD_HEIGHT                 | 768             | world-definition.ts |
| MAX_CANVAS_WIDTH             | 3072            | canvas-fit.ts   |
| LATE_RATE                    | 47 frames/s     | drawing-steps.ts |
