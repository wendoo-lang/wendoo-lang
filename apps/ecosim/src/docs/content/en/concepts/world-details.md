# World Details

- The tile pages call every creature an **actor**.
- **Time Scale** goes from 0.0x to 2.0x. The docs give times in seconds of simulation time, which are real seconds at 1.0x.

## Size and Obstacles

- The world is 1024 pixels wide and 768 pixels tall, with walls around its edges.
- Obstacles, the blue-gray blocks, block movement and sight, but not sound.
- `tile:tile.sensor->sensor.see` and `tile:tile.sensor->sensor.bump` find obstacles with `tile:tile.modifier->modifier.barrier_kind.obstacle` and walls with `tile:tile.modifier->modifier.barrier_kind.wall`.
- With `tile:tile.modifier->modifier.sight_side.front`, `tile:tile.modifier->modifier.sight_side.left` or `tile:tile.modifier->modifier.sight_side.right`, `tile:tile.sensor->sensor.see` looks on one side only.
- Pull an obstacle by a corner to turn it. The project keeps the places of its obstacles.

## Sounds

- Creatures play sounds with `tile:tile.actuator->actuator.play_sound` and hear each other with `tile:tile.sensor->sensor.hear`, up to 600 pixels away, even through obstacles.
- You hear them too, lower from a carnivore and higher from a plant.
- The **Sound** switch turns them off for you. The creatures still hear each other.
- Some browsers block sound until you click or press a key on the page.

## Energy

| Kind      | At the start | Each second           |
| --------- | ------------ | --------------------- |
| Carnivore | 80           | -4, more while moving |
| Herbivore | 80           | -1, more while moving |
| Plant     | 60           | +2                    |

- The most is 100. At 0, the creature dies.
- The gauge shows at 60 or less under a carnivore or a herbivore, and at 50 or less under a plant.
- The filled part of the gauge is the energy left. It goes from green to yellow, and is red at 30 or less.

## Population

| Kind      | In a new project | A new one appears after |
| --------- | ---------------- | ----------------------- |
| Carnivore | 2                | 8 seconds               |
| Herbivore | 5                | 6 seconds               |
| Plant     | 5                | 4 seconds               |

- A creature that dies is replaced, at a random place clear of the obstacles, while fewer are alive than the **Population** slider sets, from 0 to 100.
- Raise the slider, and the new creatures appear at once, up to 3 of a kind on each frame.
- Lower it, and no creature is removed: the extra ones are not replaced when they die.

## The Cards

| Figure           | Meaning                                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Average life** | Average lifespan of those that have died. Before any has, the time all of them have lived, divided by the number alive |
| **Longest**      | Longest life of those that have died                                                                                   |
| **Energy**       | Average energy of those alive                                                                                          |

A number below the name counts the problems in the brain. Select it to list them.

## Liveliness

- To find the score, add 1 to the **Average life** of carnivores and to that of herbivores, in seconds. Multiply the two, take the square root, subtract 1 and round.
- An **Average life** of 0 seconds for one and 99 for the other makes a score of 9. Plants do not count.
- The top of the chart is the largest number of one kind alive in the last minute.

## Saving a Brain

- **OK** saves. Every living creature of that kind starts the saved brain from its first page. Its variables keep their values, as `concept:variables` describes. Its timers and shapers start over.
- A new creature starts with every variable at its starting value.
- **Cancel** closes the editor without saving, and asks first when the brain has changes.

## Debug Draw

This switch in the **Dev Panel** draws over the world:

- the outline of every body;
- a grid, shaded by how many creatures are in each square;
- an arrow on each creature, longer the harder it pushes forward;
- a dashed line from each creature to what its `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear` found on that frame.

## At the Top Left

| Button           | What it does                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------- |
| **Home**         | Closes the project and shows your projects and the examples                              |
| **Settings**     | Opens the settings                                                                       |
| **Project menu** | Opens the **Libraries** of tiles, or saves the project to a file with **Export Project** |
| Project's name   | Changes the name                                                                         |

On a phone, **Home** and **Settings** are in the project menu. Inside VS Code there are only **Libraries** and the name.

## See Also

`concept:about`
`concept:rule-evaluation`
