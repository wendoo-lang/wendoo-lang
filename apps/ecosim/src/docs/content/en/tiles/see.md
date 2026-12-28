```brain noframe when
{ "tile": "tile.sensor->sensor.see" }
```

# See

Returns true when the actor can see another actor that its modifiers allow, and false when it cannot. With obstacle or wall, it looks for the obstacles or the walls of the world instead. When it returns true, the nearest thing it found becomes the rule's target.

---

Place `tile:tile.sensor->sensor.see` at the start of the **WHEN** side of a rule, with its modifiers directly after it. It can go nowhere else: the editor reports it as a problem anywhere but the first place on a WHEN side. It can be the first tile of a child rule's WHEN side. A condition can follow it, joined with `tile:tile.op->and` or `tile:tile.op->or`, and so can a shaper such as `tile:tile.shaper->once`.

## Output

True or false.

- True on a frame where the actor can see at least one other actor that its modifiers allow, or, with obstacle or wall, at least one obstacle or wall.
- False on every other frame.

When it returns true, it also sets the rule's **target**: the nearest of the actors it sees that its modifiers allow, by the distance between their centers. With obstacle or wall, it is the nearest obstacle or wall it sees, by the distance described under "Seeing Obstacles and Walls" below. The **DO** side receives true. The target is what `tile:tile.literal->struct:<ActorRef>->it` stands for, in the rule and in its child rules, and what `tile:tile.actuator->actuator.move`, `tile:tile.actuator->actuator.turn`, `tile:tile.actuator->actuator.eat` and `tile:tile.actuator->actuator.shoot` act on when no actor is placed after them.

When it returns false, the rule has no target, even if see found something on the frame before: `it` is **nothing**, and those actions, with no actor placed after them, act as they do with no target. That matters only in a rule that fires while see returns false, such as one whose WHEN side is `tile:tile.op->not` followed by see, and in its child rules.

## What an Actor Can See

Sight is a cone that points the way the actor faces. It reaches 600 pixels, measured from the actor's center to the other actor's center. The world is 1024 pixels wide and 768 pixels tall.

| Actor     | Width of the cone                                         | Reach  |
| --------- | --------------------------------------------------------- | ------ |
| Carnivore | 234 degrees: 117 degrees to either side of the way it faces | 600 px |
| Herbivore | 234 degrees: 117 degrees to either side of the way it faces | 600 px |
| Plant     | 360 degrees: all the way around                           | 600 px |

A carnivore or a herbivore does not see an actor in the 126 degrees behind it, however close that actor is. An actor never sees itself.

The obstacles in the world (the gray rectangles) block sight: an actor behind an obstacle is not seen, even inside the cone and within 600 pixels. An obstacle blocks sight across the whole upright rectangle that encloses it, so an obstacle that is turned at an angle blocks a little more than its own shape. The walls around the edge of the world do not block sight.

## Seeing Obstacles and Walls

With `tile:tile.modifier->modifier.barrier_kind.obstacle`, see looks for the obstacles in the world, and with `tile:tile.modifier->modifier.barrier_kind.wall`, for the four walls, one along each edge of the world. Without either of them, it finds only actors.

- **The distance** to an obstacle or a wall is measured from the actor's center to the nearest point of its surface, not to its middle. An obstacle that is turned at an angle is measured to its own turned shape.
- **It is seen** when that nearest point is within 600 pixels, inside the cone, and not hidden behind another obstacle. Here an obstacle hides only what lies behind its own shape. When the nearest point is outside the cone, the obstacle or wall is not seen, even if another part of it is inside.
- **An actor in the way** hides neither an obstacle nor a wall.

## Modifiers

| Modifier                                             | Description                                                                                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tile:tile.modifier->modifier.actor_kind.carnivore`  | Only carnivores count.                                                                                                                                  |
| `tile:tile.modifier->modifier.actor_kind.herbivore`  | Only herbivores count.                                                                                                                                  |
| `tile:tile.modifier->modifier.actor_kind.plant`      | Only plants count.                                                                                                                                      |
| `tile:tile.modifier->modifier.barrier_kind.obstacle` | Only the obstacles in the world count, and no actors.                                                                                                   |
| `tile:tile.modifier->modifier.barrier_kind.wall`     | Only the four walls of the world count, and no actors.                                                                                                  |
| `tile:tile.modifier->modifier.distance.nearby`       | Only what is within 100 pixels counts. Up to three can be placed: with two, only what is within 70.7 pixels counts, and with three, within 57.7 pixels. |
| `tile:tile.modifier->modifier.distance.faraway`      | Only what is at least 300 pixels away counts. Up to three can be placed: with two, at least 424.3 pixels, and with three, at least 519.6 pixels.        |

- With none of carnivore, herbivore, plant, obstacle and wall, actors of every kind count, and obstacles and walls do not. At most one of the five can be placed.
- With no distance modifier, everything in sight counts, up to 600 pixels away. Nearby and far away cannot both be placed.
- The editor reports a second one of the five, a fourth nearby or far away, and nearby and far away together as a problem.
- Nearby and far away do not choose among the things in sight; they remove some of them. Among those that are left, the target is always the nearest one: with far away, it is the nearest of those that are far enough away.

The pages for `tile:tile.modifier->modifier.distance.nearby` and `tile:tile.modifier->modifier.distance.faraway` describe their distances in detail.

## Behavior

- **Sight of actors is updated every third frame.** Which actors are in sight, and how far away they are, is updated on one frame out of every three, and between updates `tile:tile.sensor->sensor.see` uses the last update. So the result can be up to two frames old: an actor right at the edge of a distance can seem to be seen on some frames and not on others. An actor that dies between two updates is not seen after it dies. Obstacles and walls are looked for on every frame see is evaluated.
- Sight of actors is updated only while the active page holds a `tile:tile.sensor->sensor.see` tile. When the brain goes to a page that holds one, it can return false for up to two frames, until sight is next updated.
- Apart from the last update of sight, it keeps no state: on each frame it is evaluated, it returns whether it finds something on that frame, and sets the rule's target from it.
- The target's position is read on the frame the rule fires, so a **DO** side that moves toward the target follows the target as it moves.

## Examples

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

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "When any carnivore is in sight, moves quickly away from it."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.modifier->modifier.barrier_kind.obstacle`
`tile:tile.modifier->modifier.barrier_kind.wall`
`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.modifier->modifier.distance.faraway`
`tile:tile.sensor->sensor.bump`
`tile:tile.actuator->actuator.move`
`tile:tile.actuator->actuator.turn`
`tile:tile.literal->struct:<ActorRef>->it`
`concept:rule-evaluation`

```assistant
- Sight of creatures is refreshed every third think, each creature on its own phase, so a creature right on a distance line can read true on some thinks and false on others. Obstacles and walls are looked for on every think.
```
