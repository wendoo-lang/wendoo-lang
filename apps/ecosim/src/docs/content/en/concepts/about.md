# Ecosystem Simulator

A world of **carnivores**, **herbivores** and **plants**, each driven by a brain that you can edit. These pages call all three kinds **actors**: "the actor" on a tile's page is the one running the brain.

Every actor of one kind runs the same brain, each with its own copy. A brain is a list of rules made of tiles: tiles that sense the world, such as `tile:tile.sensor->sensor.see`, and tiles that act, such as `tile:tile.actuator->actuator.move`. Edit a brain and watch how the actors of that kind behave.

## Getting Started

1. **Watch.** Let the world run and see how each kind behaves with the brain it starts with. In a new project, herbivores graze when their energy is low and run from a carnivore nearby, carnivores hunt herbivores, and plants shoot at a carnivore that comes near.
2. **Edit a brain.** Select **Edit Brain** on the card of one kind. Add tiles to build a rule, then select **OK** to save: every actor of that kind starts the saved brain at once.
3. **Change the world.** Move a kind's **Population** slider to change how many of that kind the world keeps, and the **Time Scale** slider to run the simulation slower or faster.

## The Challenge

Keep all three kinds alive at once. Carnivores eat herbivores, herbivores eat plants, and plants gain energy on their own. The longer carnivores and herbivores both live, the higher the **Liveliness** score, described below.

## The World

The world is 1024 pixels wide and 768 pixels tall, with walls around its edges. The obstacles (the blue-gray blocks) block movement and sight. An actor can sense both: `tile:tile.sensor->sensor.see` and `tile:tile.sensor->sensor.bump` find obstacles with `tile:tile.modifier->modifier.barrier_kind.obstacle`, and walls with `tile:tile.modifier->modifier.barrier_kind.wall`. With `tile:tile.modifier->modifier.sight_side.front`, `tile:tile.modifier->modifier.sight_side.left` or `tile:tile.modifier->modifier.sight_side.right`, `tile:tile.sensor->sensor.see` looks on one side only.

| Kind      | Moves | Eats       | Energy at start | Energy over time                             |
| --------- | ----- | ---------- | --------------- | -------------------------------------------- |
| Carnivore | Yes   | Herbivores | 80 of 100       | Loses 4 per second, more while moving        |
| Herbivore | Yes   | Plants     | 80 of 100       | Loses 1 per second, more while moving        |
| Plant     | No    | No actor   | 60 of 100       | Gains 2 per second, up to 100                |

An actor whose energy reaches 0 dies. A carnivore and a herbivore have to eat to stay alive; a plant does not. A curved gauge under an actor shows its energy once the actor is getting hungry: at 60 energy or less for a carnivore or a herbivore, and at 50 or less for a plant. The filled part of the gauge is the share of 100 it has left. It goes from green to yellow as energy falls, and is red at 30 or less.

## A Rule

A rule has a **WHEN** side, a condition, and a **DO** side, an action. On each frame, the brain evaluates the rules of its active page from top to bottom, and every rule whose condition is true fires. `concept:rule-evaluation` has the details.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a herbivore is within 100 pixels, moves toward the nearest one."
    }
  ],
  "catalog": []
}
```

Several rules can fire on the same frame. When more than one of them moves or turns the actor, their moves are combined by priority, not by their order on the page: `tile:tile.parameter->parameter.priority` has the details, and the patterns in these docs show it at work.

## The Dashboard

The dashboard is the panel beside the world. It holds the controls.

- The round button at the top pauses the simulation, and starts it again.
- **Time Scale** sets how fast the simulation runs, from 0.0x to 2.0x in steps of 0.1. At 1.0x, the default, a second of simulation time takes one second. Every time the docs give in seconds is in seconds of simulation time.
- **Liveliness** is the score described below. The chart under it shows something else: how many of each kind were alive over the last minute of simulation time. Each kind has a line in its own color, with its first letter at the end: **C** for carnivores, **H** for herbivores and **P** for plants. The top of the chart is the largest number in that minute. Below the chart are the time the simulation has run, in minutes and seconds of simulation time, and the number of actors that have died. Select the name **Liveliness** to fold this section down to the score, and again to unfold it.
- **Carnivore**, **Herbivore** and **Plant** each have a card, which folds in the same way. A folded card shows only how many of that kind are **alive** and **Edit Brain**. An unfolded card also has:
  - **Average life**: the average lifespan of that kind, in minutes and seconds, the same one the Liveliness score uses (see Liveliness below for how it is found);
  - **Longest**: the longest life of the actors of that kind that have died, in minutes and seconds, or `--` before any has died;
  - **Energy**: the average energy of the living actors of that kind, as a percentage of the most they can have;
  - **Population**: the number of actors of that kind the world keeps, from 0 to 100, described below.
- **Edit Brain** opens the brain editor on that kind's brain. When the brain has problems, their number stands below the name. Select it to list them.
- **Dev Panel**, at the end, folds and unfolds in the same way. It holds **Debug Draw** and the connection to VS Code, which `concept:vscode` describes.
  - **Debug Draw** draws extra markings over the world: the outline of every body, a grid shaded by how many actors are in each of its squares, an arrow on each actor whose length shows how hard it pushes forward, and a moving dashed line from each actor to what its `tile:tile.sensor->sensor.see` or `tile:tile.sensor->sensor.bump` found on that frame.

The buttons at the top of the panel open this page (**About**) and the docs (**Documentation**).

At the top left of the world are the **Home** button, which closes the project and shows all your projects and the examples, the project menu, and the project's name, which you can change. The project menu opens the **Libraries** of tiles the project uses, exports the project to a file (**Export Project**), and opens the **Settings**. When the app runs inside VS Code there is no Home button, and the menu holds only Libraries.

## Editing a Brain

**Edit Brain** opens the brain editor on the brain every actor of that kind runs. **OK** saves the brain: every living actor of that kind starts the saved brain at once, from its first page, with every variable at its starting value. **Cancel** closes the editor without saving, and asks first when the brain has changes.

## Population

The world keeps the number of actors of each kind that its **Population** slider sets: 2 carnivores, 5 herbivores and 5 plants until you change them.

- When an actor dies, a new actor of the same kind appears after a wait, as long as there are fewer than the Population: 8 seconds for a carnivore, 6 for a herbivore and 4 for a plant.
- When you raise the Population, the new actors appear at once, up to 3 of a kind on each frame.
- When you lower it, no actor is removed: the extra actors live on until they die, and none replaces them.

A new actor appears at a random place clear of the obstacles, with its starting energy.

## Liveliness

The Liveliness score rewards carnivores and herbivores that live long at the same time. It is based on the average lifespan of each of the two kinds, in seconds of simulation time, which the dashboard shows as **Average life**:

- once at least one actor of a kind has died, its average lifespan is the average of the lifespans of all that kind's actors that have died;
- before any has died, it is the total time all that kind's actors have lived, divided by the number alive, or 0 when none is alive.

The score is found in three steps: add 1 to each of the two average lifespans and multiply the two results; take the square root of the product; subtract 1 and round to a whole number. Plants do not count. Because the two are multiplied, a kind that dies young holds the score down: when one kind's average lifespan is 0, an average lifespan of 99 seconds for the other makes a score of only 9.

## Dragging Actors and Obstacles

You can drag an actor or an obstacle with the mouse. Pulling an obstacle by a corner turns it, and the obstacles stay where you leave them: their places are saved in the project.

## See Also

`concept:rule-evaluation`
`concept:pages`
`concept:variables`
`concept:vscode`
