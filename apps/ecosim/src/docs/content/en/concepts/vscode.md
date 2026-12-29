# Connect VS Code

You can write your own Wendoo tiles in TypeScript in **VS Code for the Web** (vscode.dev), with the **Wendoo** extension. Once VS Code is connected to this app, the project's files appear in VS Code, and a sensor, actuator or shaper you write there appears in the brain editor's tile picker.

The connection described here is made with a join code, and works in VS Code for the Web. In desktop VS Code, the extension works differently: it keeps the project in a folder on your computer and opens the app in a VS Code tab, with the **Wendoo: Open Project Folder**, **Wendoo: New Project** and **Wendoo: Import Project** commands.

## Setup

### 1. Install the extension

1. Open [vscode.dev](https://vscode.dev).
2. Open the **Extensions** view.
3. Search for **Wendoo**, and install the extension named Wendoo.

### 2. Turn on the bridge in the app

1. At the end of the panel beside the world, find the **Dev Panel**, and select it if it is folded.
2. Turn on the **VS Code Bridge** switch. Its status reads **connecting**, then **waiting for VS Code**. If the switch is not there, open **Settings** at the top left (on a phone, from the project menu) and turn on **Show VS Code Bridge Panel**, which is on by default.
3. Below the status, the app shows the **join code**: three words joined by hyphens, such as `lumpy-space-unicorn`. Select the copy button beside it to copy it.

### 3. Connect VS Code

1. In vscode.dev, open the Command Palette (Ctrl+Shift+P, or Cmd+Shift+P on a Mac) and run **Wendoo: Connect**. **Wendoo: Show** does the same, and also opens the **Wendoo** view in the Explorer.
2. Paste the join code and press Enter.

When the two are connected, the app's status reads **connected**, the status bar of VS Code reads **Wendoo: Connected** (or, while the code has errors or warnings, how many), and the **Wendoo** view opens in the Explorer. The project's files appear in VS Code as a workspace folder.

## Writing Tiles

- **Create new sensor**, **Create new actuator** and **Create new shaper**, in the **Wendoo** view or as **Wendoo: Create New Sensor**, **Wendoo: Create New Actuator** and **Wendoo: Create New Shaper** in the Command Palette, create a folder named `my-sensor`, `my-actuator` or `my-shaper` holding a starter file, `my-sensor.ts`, `my-actuator.ts` or `my-shaper.ts`, and open the file. When a folder of that name already exists, the new folder is named `my-sensor-2`, `my-sensor-3` and so on, and the file inside keeps its name.
- Each change you save in VS Code is sent to the app, which builds the project's TypeScript files again. A sensor, actuator or shaper that builds without problems appears in the tile picker of the brain editor.
- Problems in your code are listed in the **Problems** panel of VS Code, counted in its status bar, and listed under **Build issues** in the app's Dev Panel.

### Obstacles, Walls and the Target

VS Code lists what your code can use as you type `ctx.`. These calls reach the things in the world, and the rule's target:

- `ctx.engine.getActorsByArchetype("plant")` returns every actor of one kind, and `ctx.engine.getObstacles()` and `ctx.engine.getWalls()` every obstacle and the four walls. All of them are values of the type `ActorRef`.
- The `kind` of such a value is `"carnivore"`, `"herbivore"`, `"plant"`, `"obstacle"` or `"wall"`. An obstacle and a wall have no `"energy pct"`: it is `undefined`.
- The `"current page"` of a creature is the page its brain is on, with a `name` and a `number`, its position counting from 1: `actor["current page"]?.name`. It is `undefined` for an obstacle and a wall.
- `ctx.self.nearestPointOn(target)` returns the point to measure a distance to: the center of an actor, or the nearest point of an obstacle's or a wall's surface. With `"front"`, `"left"` or `"right"` after the target, it looks only at what is on that side of the actor, all the way to its back, and returns `null` when nothing of the target is there.
- `ctx.brain.setTargetActor(target, found)` makes `target` the rule's target, which move, turn, eat and shoot act on. `found` is a list of everything your sensor found, which move away from uses. You can leave it out when that is only the target. Actors, obstacles and walls can be in one list.

A sensor that sets a target calls `ctx.brain.setTargetActor(null)` when it finds nothing. Otherwise the target it found earlier stays.

## Staying Connected

VS Code and the app each remember that they are connected. When either one is reloaded while the **VS Code Bridge** switch is on, they connect again without a new join code.

The connection ends when:

- you run **Wendoo: Disconnect**, or select **Disconnect** in the **Wendoo** view and confirm. VS Code closes the project's files;
- you turn off the **VS Code Bridge** switch in the app.

After either one, connecting again needs a join code, as in the setup above.

## The Bridge Service

The app and VS Code reach each other through a bridge service on the internet. Both must use the same one:

- in the app, **Settings**, **VS Code Bridge URL**, which defaults to `vscode-bridge.playwendoo.com`;
- in VS Code, the **Wendoo** setting `wendoo.bridgeUrl`, which also defaults to `vscode-bridge.playwendoo.com`. **Wendoo: Open Settings** opens it.

## See Also

`concept:about`
