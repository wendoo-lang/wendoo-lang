---
applyTo: "apps/ecosim-rbx/**"
---

<!-- Last reviewed: 2026-08-07 -->

# Ecosim-RBX -- Rules & Patterns

`apps/ecosim-rbx` is a **Roblox (roblox-ts + Rojo)** projection of `apps/ecosim`.
The ecosim webapp is the reference implementation. This app mirrors ecosim's
brain ABI -- tile ids, abi ids, call specs, type system -- so a brain authored
in the ecosim webapp runs here unmodified. The arena world is built entirely
from code; there is no Studio-authored content and no place file in the repo.

The player is not a brain-visible actor. Ecosim has no player sensor, so
creatures perceive the player only through physics: a character can shove a
creature, and the shove shows up as a change in the creature's simulation
position and velocity.

## Tech Stack

roblox-ts 3.0 (TypeScript -> Luau), Rojo 7.4.1 (pinned in the root
`aftman.toml`), `@rbxts/services`, `@rbxts/types`, `@wendoo/core` via a
`file:` dependency, Biome.

## Mirroring Discipline

Files under `src/server/brain/` are a file-for-file mirror of
`apps/ecosim/src/brain/`, with the same file names and the same exported symbol
names:

```
abi-ids.ts  tileids.ts  type-system.ts  engine-context.ts  brain-context.ts
execution-context-types.ts  migrations.ts  index.ts  archetypes.ts
movement.ts  vision.ts  sight-side.ts  barrier.ts  actor.ts  engine.ts  blip.ts
sounds.ts  voices.ts  think-turn.ts
actions/{see,hear,bump,eat,move,turn,shoot,say,play-sound,distance,timing,utils}.ts
tiles/{index,literals}.ts
```

Rules:

- **ABI-bearing values never diverge.** Enum values, action keys and ids, tile
  id strings, `callDef` structures, `getSlotId` lookups, and every gameplay
  threshold (nearby 100 px, far away 300 px, vision range and FOV, eat cooldown,
  bite and reach, shoot rates / cost / kickback, quickly and slowly multipliers,
  priority default 0.5, wander expiry, `THINK_INTERVAL_MS`,
  `MAX_SPAWNS_PER_TICK`, respawn delays, energy configs) are copied exactly.
- `abi-ids.ts` and `tileids.ts` are **byte-identical** to ecosim's. Verify with
  `diff` after touching either side.
- The module id in `index.ts` is `"wendoo.ecosim"` -- identical to ecosim's,
  because persisted brain JSON references it.
- Registration order in `createEcosimModule` matches ecosim's exactly.
- When ecosim changes an ABI value, change it here in the same slice.

### The parity test

`test/abi-parity.spec.ts` checks the mirror automatically. Run it with
`npm test` in this app after touching any mirrored file or `apps/ecosim`'s brain
module. It runs on Node (`tsx --test`) from `test/`, which sits outside the
`src`-only `tsconfig.json` include, so it never enters the rbxtsc program.

It builds one Wendoo environment from each app's `createEcosimModule` in a
single process and compares the registered artifacts -- tile catalogs, host
actions and their resolved call-definition slot layouts, the type registry,
host functions, operators, conversions, `migrateBrainJson`, and the three
shipped brain assets deserialized through both -- plus the byte identity of
`abi-ids.ts` and `tileids.ts`, and the content of the brain assets against the
starter project's, every field included. Comparisons use machine ids
only; labels and icon urls are excluded by design, so the mirror's dropped
`iconUrl` is not a failure.

**Mirror edits that keep the parity test green are the definition of done for
an ABI change.** An ABI change in `apps/ecosim` is not finished until this test
passes again.

### The Luau harness

`test-luau/` runs the app's compiled output and `packages/core`'s Roblox target
on [Lune](https://github.com/lune-org/lune), pinned in the root `aftman.toml`.
It sits outside `src/`, so `rbxtsc` never sees it, and it is written in Luau for
Lune -- Biome does not lint `.luau`, so keep it readable and ASCII-only by hand.

```
npm run test:luau    # rebuilds core's rbx target and the app, then runs the harness
```

`test-luau/lib/roblox-env.luau` mounts `packages/core/dist/rbx`, `out/server`,
`out/shared`, and `include/` as a virtual instance tree the way Rojo would, then
loads each emitted module through the real `include/RuntimeLib.lua`, so
`TS.import` and the `_G[script]` handshake are exercised unmodified. The host
half is stubbed in `test-luau/stubs/host.luau`: the mirror's brain closure is
Roblox-instance-free, so only `src/server/world/` needs standing in. The real
`Actor`, `Mover`, and `vision` modules are loaded from `out/` and run unchanged.

What it covers: the three shipped brains loaded and built through
`deserializeBrainJsonFromPlain`, 660 scripted frames of the brains in
`test-luau/lib/lively-brains.luau` across four stimulus
windows, and assertions that a bump landed a bite, that a child rule raised a
speech bubble, that vision-gated rules queued steering, and that a plant fired a
blip -- plus zero fiber faults, zero logged errors, direct sentinels for
each Luau-only core defect found so far (`suites/core-sentinels.luau`, rules that
store a value of a type with no starting value included), core's `MathOps.floor`, `ceil` and
`round` against a fixed table of Node results (`suites/core-math.luau`, whose
expected columns `test/core-math-table.spec.ts` checks against Node), and core's
call-site store raising on a nil call site for each host-state read, write and
clear, by the store and by the context helpers, with bound call sites, id 0
included, keeping their state (`suites/core-callsite-store.luau`), and core's
VM on hand-assembled programs when an asynchronous dispatch faults after
allocating its handle: a raising host function or host action faults with
`ScriptError` and the raised value as the fault's detail, a handle push over a
full operand stack and a refused `ACTION_CALL_ASYNC` child fault with
`StackOverflow`, and no handle stays live (`suites/core-vm-async-fault.luau`).
It also checks core's VM binding a call's call site on a hand-assembled
program: a bytecode action placed at two call sites whose body counts in
call-site state through the context helpers keeps a count per placement, the
body's call binding `S * (p + 1) + c` and a call outside the body its operand
(`suites/core-vm-call-site.luau`). And it checks that a struct value's added
fields keep the order of their first store, and that a deep copy has added
fields of its own and the shape of its source: a struct held twice is one struct
in the copy, and a struct that holds itself, or a cycle of two, copies to the
same loop; and that `forEachValueTypeId` ends on a value that reaches itself
(`suites/core-vm-added-fields.luau`). And it checks which value each indirect
call passes as the receiver of a function that takes one
(`suites/core-vm-receiver.luau`). And it checks that core's host function
`$$conv_enum_to_value` gives a member's declared value, a number or a text, and raises
on an operand that is no enum value, number or text and on a key the enum lacks
(`suites/core-callsite-store.luau`). And it checks that core's enum `==`, `!=` and
three enum conversions take a number or a text for the member it is the value of
(`suites/core-enum-operands.luau`).

`suites/brain-barriers.luau` runs a brain that senses and acts on obstacles and
walls through the compiled `barrier.ts` and `sight-side.ts`. `suites/brain-library-api.luau`
calls the host functions user TypeScript reaches the world and the rule's target
through. `suites/brain-sounds.luau` runs brains that play and hear sounds through the
compiled `engine.ts`, and checks where the label of a sound stands.
`suites/brain-variables.luau` gives living creatures an edited brain through the same
`engine.ts`, and checks that they keep their variables, and neither page nor timers, and that `hasVision` follows the page
through an edit and a rebuild.
`suites/brain-think-turns.luau` checks through the same `engine.ts` when creatures think at several
frame rates, that a course is held between two thinks, and that what happens there is not lost.
`suites/blips.luau` flies blips through the compiled `engine.ts`, past
creatures and crates, turned ones and long frames included.

Run it after **any** change to `packages/core`, and before trusting a Studio
session. The Node suites cannot see this class of defect: `npm test` compares
registrations and never executes brain code, and core's own tests run on
JavaScript, where module-init cycles are tolerated, element access never becomes
string arithmetic, colon and dot calls are the same thing, and shift counts wrap
instead of flushing to zero.

### The place check

`test-luau/compile-place.luau` checks the place Studio would load:

```
npm run test:place   # rebuilds core's rbx target and the app, then checks the place
```

It runs `rojo build default.project.json` into a fresh directory under the
system temporary directory, reads the place with Lune's `@lune/roblox`, and
compiles the source of every `Script`, `LocalScript`, and `ModuleScript` with
`@lune/luau`. It fails with the script's full name and the compiler's message
for each script that does not compile, when the place holds no scripts, and
when a node of `default.project.json` that mounts a `$path` holds no script of
its own. It removes the temporary directory before it exits, pass or fail.

The harness compiles only the modules its suites load; the place check compiles
every script Rojo packs, so it catches a compile-time limit -- such as the 200
locals of a Luau function -- in any module of core or the app. Run it after
**any** change to `packages/core`, alongside the harness.

## Sim Space and Units

The brain-visible world is ecosim's 2D pixel space, not studs:

- `SIM_WORLD_WIDTH = 1600`, `SIM_WORLD_HEIGHT = 1200`, in pixels.
- Simulation x maps to world X; simulation y maps to world Z. The arena is
  centred on the world origin and its ground surface is world Y = 0.
- `STUDS_PER_PIXEL = 1 / 15`. Conversion happens **only** in
  `src/server/world/scale.ts`. No other file multiplies or divides by it.
- Heading is radians with 0 = +x (world +X) and positive values rotating toward
  +y (world +Z), so the facing vector in world space is `(cos h, 0, sin h)`.
  `headingToYaw(h) = -h - pi/2` is the yaw that points a part's front along it.
  The same heading drives the vision cone, the thrust direction, and the part's
  rendered orientation.

### The sprite facade

`src/server/world/sprite.ts` gives each actor a `sprite` object with the surface
ecosim's brain code reads (`x`, `y`, `rotation`, `body`, `setPosition`,
`setRotation`, `setVelocity`), so mirrored expressions such as
`self.sprite.x - target.sprite.x` survive verbatim. Units inside the facade are
Matter units so the reference constants stay unchanged:

- position in pixels;
- rotation in radians, and it is **authoritative simulation state held in the
  facade** -- the part's yaw follows it, never the reverse;
- velocity in pixels per simulation step, one step being 1/60 s. Multiply by
  `PX_PER_STEP_TO_STUDS_PER_SECOND` when touching the part.

`x`, `y`, and `body.velocity` are a snapshot refreshed by `sprite.sync()` at the
top of every `Engine.tick`, and kept current by each write on the facade. The
sync is what makes a player's shove visible to the simulation, so a new
per-frame entry point must call it before anything reads a facade.

`body` is `undefined` after `destroy()`; ecosim code tests that (`see.ts` filters
sightings on it).

### Frame ordering

`Engine.tick(time, dtMs)` is driven from a single `RunService.Heartbeat`
connection and runs, in order: facade sync, `physicsTick` (plant springs),
`tickCount++`, per-actor `tick`, death sweep and respawns, deficit spawning,
`simTime += dt`, energy visuals, blips. Ecosim splits physics and gameplay
across two Matter callbacks; here both phases run inside the same Heartbeat, so
the plant spring integrates once per rendered frame rather than once per physics
sub-step.

## roblox-ts Substitutions

Apply these mechanically when mirroring. See also the Roblox-TS Gotchas section
of `core.instructions.md`.

- `Math.*` -> `math.*`; `Math.PI` -> `math.pi`; two-argument arctangent is
  `math.atan2(y, x)`.
- `Number.POSITIVE_INFINITY` -> `math.huge`.
- `x.toFixed(2)` -> `string.format("%.2f", x)`.
- **`self` is reserved by the compiler.** Every ecosim local or parameter named
  `self` is `selfActor` here.
- **No class getters or setters.** Ecosim's `get simTime()`
  and the facade's `get x()` are plain fields kept current by their writers;
  `Actor.age` and `Engine.hasLoadedBrains` are methods.
- Arrays: `.length` -> `.size()`, `arr.length = 0` -> `arr.clear()`,
  `arr.splice(i, 1)` -> `arr.remove(i)`. `Set.size` / `Map.size` -> `.size()`.
- No global `Error`: `throw new Error(msg)` -> `throw msg`. `try` / `catch`
  works; `tostring(err)` formats the caught value.
- No `typeof` narrowing: `typeof x === "object"` -> `typeIs(x, "table")`,
  `typeof x === "string"` -> `typeIs(x, "string")`.
- No `null`: `x === null` checks collapse into the `undefined` check.
- No `Symbol.iterator`, no `Array.from(set)`: iterate with `for..of` and push,
  or `break` after the first element.
- No `Array.isArray`: the migration guards are `!== undefined` checks against
  the known JSON shape.
- Strings expose only the Luau library -- `size()`, `sub()`, `find()`,
  `split()`, `format()`. There is no `startsWith`, `indexOf`, or `substring`,
  and `sub` indices are 1-based and inclusive.
- Set, Map, spread, `satisfies`, enums, template literals, `**`, `??`, and `?.`
  all work.
- Luau reserved words cannot be identifiers, and value-level circular imports
  are unsafe. `actor.ts` and `engine.ts` would form one, so `actor.ts` imports
  `Engine` as a type only.
- Tile metadata keeps `label` verbatim and **drops `iconUrl`**: there is no UI
  package on Roblox and the field is optional.

## Roblox-Side Code

`src/server/world/` holds everything that touches Roblox instances, so the
mirror stays free of them:

- `scale.ts` -- the pixel/stud and heading conversions.
- `sprite.ts` -- the `CreatureSprite` facade, the `ActorId` attribute, the
  `EcosimActor` CollectionService tag, and the `Touched` binding.
- `creature.ts` -- builds a creature part. Density is scaled by
  `mass / radius^3` so the three archetypes keep ecosim's 1:5:1 mass ratio;
  `SetNetworkOwner(undefined)` keeps physics server-authoritative.
- `visuals.ts` -- the BillboardGui energy bar, speech bubble, and sound label.
- `sound-output.ts` -- `SoundOutput`, told when a creature's sound starts and
  ends; one that is cut off ends before the next starts. A stub: it makes no audible sound.
- `color.ts` -- `heatColor`, ported from ecosim's `src/lib/color.ts`, plus the
  packed-int to `Color3` conversion.
- `arena.ts` -- ground, walls, crates, spawn. The crate rectangles are the
  single source for the rendered parts, the line-of-sight obstacles, and the
  obstacles brains sense (`obstacleBarriers`).

Bump detection between creatures is `part.Touched`: both parts' `ActorId`
attributes are resolved and only actor-to-actor touches reach
`Engine.handleActorCollision`. Touches from walls, ground, and player characters
are ignored there. `bump obstacle` and `bump wall` read positions instead, as in
ecosim: the gap from the body's circle to the nearest point of a `Barrier`.

A blip is no physics body: `Engine.tickBlips` moves it in strides no longer than
its radius and ends it at the first creature, obstacle or arena edge it meets.

Speech-bubble and eat/shoot cooldowns run off `engine.simTime`, never
`task.delay`, so they stay coherent with the simulation clock.

## Movement

`movement.ts` ports every steering helper exactly -- they are pure math. Only
`Mover.step` is rewritten, preserving the observable envelope: intent blending,
EMA smoothing, and the turning-throttle reduction are identical; heading
integration writes through `sprite.setRotation`; the lateral-damping block and
the max-speed cap are verbatim ports operating on px/step velocity.

Thrust is the one substantive change. Instead of accumulating Matter forces, the
mover accelerates the live velocity toward `maxSpeed * speedMultiplier *
throttle` along the heading and then applies an air-drag decay, both building on
the current velocity so an external shove persists and decays. `step` still
returns `throttle * thrustForce * speedMultiplier`, so `AnimalComp.gameplayTick`
drains energy on ecosim's numbers (carnivore 1.0, herbivore 2.5 energy/s at full
throttle).

`PlantComp`'s damped spring is a verbatim port (k=200, c=12, 4 ms sub-steps,
300 px/s velocity cap) operating in pixels through the facade.

## Deliberately Not Ported

- `spatial-grid.ts` -- `queryVisibleActors` iterates the engine's actor list
  directly. Demo populations are around a dozen actors, so the O(N^2) cost of
  all looking once is irrelevant; reintroduce a grid only if populations grow.
- `score.ts` -- no score HUD on Roblox.
- All debug drawing: `drawMovementIntent`, `drawVisionCone`, `lerpColor`, the
  grid overlay, `Actor.debugGraphics` / `energyGauge` / `lastIntent`.
  `Actor.debugTargetPositions` **is** kept, because sensors write to it.
- `brain/editor/` -- there is no brain editor in this app.
- `Actor.isBeingDragged` -- there is no pointer drag; the player shoves
  creatures physically instead.

## Brain Assets

The three shipped brains live in `src/shared/brains/*.json`: the brains of ecosim's
starter project, `apps/ecosim/projects/starter.wendoo`, one file per entry of its
manifest's `brains`. Copy them again when that file's brains change; the parity test
compares the content. They are excluded from Biome in the app's `biome.json`. They are
imported as JSON modules (`resolveJsonModule`), which Rojo materialises as
ModuleScripts. Module tables are shared across requires and migrations mutate
what they are given, so `Engine.loadBrains` deep-copies each table before
calling `env.deserializeBrainJsonFromPlain(copy, "ecosim-rbx")`. A brain that
fails to deserialize falls back to `createArchetypeFallbackBrain`.

## Build & Verify

```
npm run build:deps  # builds the local package dependencies, rbx variant included
npm run build       # build:deps, then rbxtsc --type game
npm run watch       # build:deps, then incremental compile alongside `rojo serve`
npm test            # build:deps, then the ABI parity test
npm run test:luau   # rebuilds, then runs the Luau harness on Lune
npm run test:place  # rebuilds, then packs the place and compiles every script
npm run check       # Biome (lint + format), autofix, over ./src and ./test
npm run check:only  # Biome, read-only -- must print only the summary line
```

`build:deps` runs `scripts/build-packages.js`, which walks this app's `file:`
dependencies and builds each in dependency order. This app declares
`wendooBuild.needs: ["rbx"]`, so the driver also runs the `rbx` variant of
every dependency that declares one -- `packages/core`'s `build:rbx`. Consumers
that do not name the variant never build it.

`rbxtsc` type-checks as it compiles, so `npm run build` is the typecheck. Plain
`tsc --noEmit` is not usable: roblox-ts supplies its own lib and transforms.

To produce a place file for inspection, write it **outside the repo**:

```
rojo build default.project.json -o /tmp/ecosim-rbx.rbxlx
```

The compile, `npm test`, `npm run test:luau`, and `npm run test:place` are the
automated bar, and `.github/workflows/build-graph.yml` runs all four on every
pull request. The parity test does not execute brain code -- it compares
registrations, so it catches ABI drift; the Luau harness executes it, so it
catches emit and module-init faults; the place check compiles every packed
script, so it catches what the Luau compiler rejects. Physics feel, part
orientation, and Touched coalescing remain Studio-only.
