<div align="center">
  <a href="https://wendoo.com"><img src="https://raw.githubusercontent.com/wendoo-lang/wendoo-lang/main/branding/wendoo-banner.png" alt="Wendoo" width="100%"></a>
</div>

Write your own tiles for [Wendoo](https://wendoo.com) in TypeScript.

Wendoo is a tile-based programming language for robots, game characters and anything
else that reacts. A Wendoo program is made of rules, and rules are made of tiles. With
this extension you add tiles of your own. This sensor is true while a micro:bit lies flat:

```typescript
import { Sensor } from "wendoo";

export default Sensor({
  name: "level",
  icon: "./level.svg",
  onExecute(ctx): boolean {
    const { accelerometer } = ctx.microbit;
    return Math.abs(accelerometer.getX()) < 50 && Math.abs(accelerometer.getY()) < 50;
  },
});
```

Save the file, and `level` becomes a tile in the brain editor:

<div align="center">
  <img src="https://raw.githubusercontent.com/wendoo-lang/wendoo-lang/main/assets/custom-tile.png" alt="A rule: when level, draw image happy" width="60%">
</div>

- **Typed.** Every call a tile can make, such as those of `ctx.microbit`, has type
  information and completes as you type.
- **Checked.** Errors from the Wendoo compiler appear in the Problems panel.
- **The web or the desktop.** Pair [vscode.dev](https://vscode.dev) with an app in
  another browser tab, or work on a project folder with the app in a VS Code tab.

## Get started

### In the browser

1. Open [vscode.dev](https://vscode.dev) and install the **Wendoo** extension.
2. Open a project in a Wendoo app, turn on its **VS Code Bridge**, and copy the join code:
   - [micro:bit editor](https://microbit.playwendoo.com): in the **Project menu**.
   - [Ecosystem Simulator](https://ecosim.playwendoo.com): in the **Dev Panel** beside the
     world.
3. In VS Code, run **Wendoo: Connect** from the Command Palette (`Ctrl+Shift+P`, or
   `Cmd+Shift+P` on a Mac) and enter the code. The project's files appear in the Explorer.
4. Run **Wendoo: Create New Sensor**, **Create New Actuator** or **Create New Shaper**.
5. Edit the file it opens, and save.

VS Code and the app reconnect by themselves the next time. You need a new join code only
after one side disconnects on purpose.

### On the desktop

1. Open an empty folder.
2. Run **Wendoo: New Project** and choose what to program: the micro:bit or the
   ecosystem. The app opens in a VS Code tab.
3. Run **Wendoo: Create New Sensor**, **Create New Actuator** or **Create New Shaper**.
4. Edit the file it opens, and save.

Brains, tiles and settings are all files in the folder, so a project works with version
control. To continue a project from the browser, export it there and run
**Wendoo: Import Project** in an empty folder.

The app is downloaded the first time you use it. After that, projects open offline.

## Tiles

| Tile | What it does | You write |
| --- | --- | --- |
| **Sensor** | Reads something, for a rule to test or use | `onExecute`, which returns a value |
| **Actuator** | Does something | `onExecute` |
| **Shaper** | Changes the signal or value before it, such as holding it or counting it | `onSignal`, which returns the new one |

- **`args`** declares the tiles that can follow yours, such as a speed or a direction.
  `onExecute` receives their values.
- **`icon`** and **`docs`** name an SVG and a Markdown file beside the source. They become
  the tile's picture and its page in the documentation.
- **`id`** is added to your source the first time the tile compiles. Keep it: brains use it
  to find the tile, so you can change the name freely.
- To wait for something that takes time, such as a sound, make `onExecute` `async` and
  use `await`.

The guides list useful calls for each app:
[micro:bit](https://microbit.playwendoo.com/docs/concepts/vscode),
[ecosystem](https://ecosim.playwendoo.com/docs/concepts/vscode). To share tiles between
projects, publish them as a [library](https://microbit.playwendoo.com/docs/concepts/libraries).

## Send a brain to a micro:bit from the desktop

Connect the micro:bit by USB, then select **Flash** on a brain in the editor. The extension
copies the program to the `MICROBIT` drive. This works on macOS and Linux. On Windows, use
the [micro:bit editor](https://microbit.playwendoo.com) in the browser.

## Commands

The **Wendoo** view in the Explorer has the most common ones.

| Command | Where | What it does |
| --- | --- | --- |
| `Wendoo: Create New Sensor` | Both | Creates a sensor from a starter file |
| `Wendoo: Create New Actuator` | Both | Creates an actuator from a starter file |
| `Wendoo: Create New Shaper` | Both | Creates a shaper that passes its signal through |
| `Wendoo: Open Settings` | Both | Opens the extension's settings |
| `Wendoo: New Project` | Desktop | Creates a project in an open folder |
| `Wendoo: Import Project` | Desktop | Creates a project from a `.wendoo` file exported by an app |
| `Wendoo: Open Project Folder` | Desktop | Opens the app for a folder that holds a project |
| `Wendoo: Open Editor` | Desktop | Shows the app's tab, or opens it again |
| `Wendoo: Update Target` | Desktop | Moves the project to another version of its app: stable, development or one you name |
| `Wendoo: Connect` | Web | Pairs with an app, by join code |
| `Wendoo: Disconnect` | Web | Ends the pairing |
| `Wendoo: Sync Files` | Web | Reads the project's files from the app again |
| `Wendoo: Unlock wendoo.json for Editing` | Web | Lets you edit the project manifest by hand |
| `Wendoo: Show`, `Wendoo: Hide` | Web | Shows or hides the Wendoo view |

## Settings

| Setting | Where | What it is |
| --- | --- | --- |
| `wendoo.bridgeUrl` | Web | The server that pairs VS Code with an app |
| `wendoo.devTarget` | Desktop | A different build of the app to open, in place of the one the project names |

Use `wendoo.devTarget` to work on a Wendoo app itself, or to pin a project to one build:

```json
"wendoo.devTarget": {
  "appPath": "/path/to/the/app/dist"
}
```

`appPath` is the folder of a local build. For a published build, give `appRef` instead:
`gh:<owner>/<repo>@<tag or commit>`. The optional `extensions` and `targets` are written into
projects you create.

## More

- [wendoo.com](https://wendoo.com)
- [Source code](https://github.com/wendoo-lang/wendoo-lang/tree/main/apps/vscode-extension)
- [Report a problem](https://github.com/wendoo-lang/wendoo-lang/issues)
