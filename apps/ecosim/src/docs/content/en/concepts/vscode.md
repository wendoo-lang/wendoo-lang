# Connect VS Code

You can write your own tiles in TypeScript, in **VS Code for the Web** with the **Wendoo** extension. Once it is connected to this app, a sensor, actuator or shaper you write there appears in the brain editor.

## Setup

1. **Install the extension.** Open [vscode.dev](https://vscode.dev), open the **Extensions** view, search for **Wendoo** and install it.
2. **Get a join code.** In this app, open the **Dev Panel** beside the world and turn on **VS Code Bridge**. Copy the join code it shows: three words, such as `lumpy-space-unicorn`.
3. **Connect.** In vscode.dev, open the Command Palette (Ctrl+Shift+P, or Cmd+Shift+P on a Mac) and run **Wendoo: Connect**. Paste the join code and press Enter.

The app's status now reads **connected**, and the project's files appear in VS Code. The two connect again by themselves after a reload, while the switch is on.

## Write a Tile

1. In the **Wendoo** view of the Explorer, select **Create new sensor**, **Create new actuator** or **Create new shaper**. A starter file opens.
2. Change it and save. The app builds it, and the tile appears in the tile picker.

If the tile does not appear, look in the **Problems** panel of VS Code.

## Useful Calls

VS Code lists everything your code can use as you type `ctx.`. These are good ones to start with:

| Call | What it does |
| --- | --- |
| `ctx.engine.getActorsByArchetype("plant")` | Returns every actor of one kind |
| `ctx.engine.getObstacles()` | Returns every obstacle |
| `ctx.self.nearestPointOn(target)` | Returns the point to measure a distance to |
| `ctx.self.playSound(sounds.happy)` | Plays a sound |
| `ctx.brain.setTargetActor(target)` | Makes `target` the rule's target, which move, turn, eat and shoot act on |

A sensor that finds nothing should call `ctx.brain.setTargetActor(null)`. Otherwise the target it found earlier stays.

To use `sounds`, add this line at the top of the file:

```ts
import { sounds } from "@lib/wendoo-lang/lib-ecosim";
```

The code goes on while the sound plays. To wait until it ends, write `await` before the call, in an `async` function.

## Desktop VS Code

On the desktop, the extension needs no join code. It keeps the project in a folder on your computer and opens the app in a VS Code tab. Start with **Wendoo: New Project** or **Wendoo: Open Project Folder**.

## See Also

`concept:about`
