# World Details

Facts and figures about the world, for when you want to fine-tune a brain. The tile pages call every creature an **actor**, and give times in seconds at the normal speed, **1.0x**.

## Energy

| Kind      | At the start | Each second           |
| --------- | ------------ | --------------------- |
| Carnivore | 80           | -4, more while moving |
| Herbivore | 80           | -1, more while moving |
| Plant     | 60           | +2                    |

The most an actor can have is 100. At 0, it dies. The gauge under a hungry actor shows the energy it has left.

## Population

| Kind      | In a new project | A new one appears after |
| --------- | ---------------- | ----------------------- |
| Carnivore | 2                | 8 seconds               |
| Herbivore | 5                | 6 seconds               |
| Plant     | 5                | 4 seconds               |

An actor that dies is replaced while fewer are alive than the number set under **Populations**. Raising the number adds actors at once. Lowering it removes none: the extra ones are not replaced when they die.

## Space and Sound

- The world is 1024 pixels wide and 768 pixels tall, with walls around its edges.
- Obstacles block movement and sight, but not sound. Drag one to move it, or pull a corner to turn it.
- Actors hear sounds up to 600 pixels away. The speaker button turns the sounds off for you, but the actors still hear each other.

## Liveliness

The score is high when carnivores and herbivores both live long. If only one of them does, the score stays low. Plants do not count.

## Saving a Brain

A brain is saved as you edit it, and every living actor of that kind takes up the change. It stays on its page and its variables keep their values, while timers and shapers start over.

## Debug Draw

This switch in the **Dev Panel** shows what the actors are doing. An arrow on each one shows how hard it pushes forward, and a dashed line leads to what it sees, bumps or hears.

## See Also

`concept:about`
`concept:rule-evaluation`
`tile:tile.accessor->struct:<ActorRef>->energy pct`
