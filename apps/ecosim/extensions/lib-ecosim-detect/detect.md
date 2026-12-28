```brain noframe when
{
  "tileId": "${tileId}",
  "catalog": []
}
```

# Detect

Returns true when there is something in the world that its modifiers allow, in any direction and at any distance, and false when there is not. Unlike see, it also finds what is behind the actor or hidden by an obstacle. When it returns true, the nearest thing it found becomes the rule's target.

---

Place `tile:${tileId}` at the start of the **WHEN** side of a rule, with its modifiers directly after it. It can go nowhere else: the editor reports it as a problem anywhere but the first place on a WHEN side. It can be the first tile of a child rule's WHEN side.

## Output

True or false. When it returns true, it also sets the rule's **target**: the nearest of everything it found. `tile:tile.actuator->actuator.move`, `tile:tile.actuator->actuator.turn`, `tile:tile.actuator->actuator.eat` and `tile:tile.actuator->actuator.shoot` act on the target when no actor is placed after them, in the rule and in its child rules. `tile:tile.modifier->modifier.movement.awayfrom` after move steers away from the two nearest things it found.

When it returns false, the rule has no target, even if detect found something on the frame before.

The editor does not accept `tile:tile.literal->struct:<ActorRef>->it` after detect alone: it needs a rule with `tile:tile.sensor->sensor.see` or `tile:tile.sensor->sensor.bump`.

## Detect and See

|                               | `tile:${tileId}`    | `tile:tile.sensor->sensor.see`                                  |
| ----------------------------- | ------------------- | --------------------------------------------------------------- |
| **Direction**                 | All the way around  | Inside the cone of sight, which does not reach behind an animal |
| **Distance**                  | Any                 | Up to 600 pixels                                                |
| **Behind an obstacle**        | Found               | Not found                                                       |
| **Where the other actor is**  | Read on every frame | Updated on every third frame                                    |

## Modifiers

| Modifier                                             | Description                                                                                                                                    |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `tile:tile.modifier->modifier.actor_kind.carnivore`  | Only carnivores count.                                                                                                                         |
| `tile:tile.modifier->modifier.actor_kind.herbivore`  | Only herbivores count.                                                                                                                         |
| `tile:tile.modifier->modifier.actor_kind.plant`      | Only plants count.                                                                                                                             |
| `tile:tile.modifier->modifier.barrier_kind.obstacle` | Only the obstacles in the world count, and no actors.                                                                                          |
| `tile:tile.modifier->modifier.barrier_kind.wall`     | Only the four walls of the world count, and no actors.                                                                                         |
| `tile:tile.modifier->modifier.distance.nearby`       | Only what is within 100 pixels counts. Up to three can be placed: with two, within 70.7 pixels, and with three, within 57.7 pixels.            |
| `tile:tile.modifier->modifier.distance.faraway`      | Only what is at least 300 pixels away counts. Up to three can be placed: with two, at least 424.3 pixels, and with three, at least 519.6 pixels. |
| `tile:tile.modifier->modifier.sight_side.front`      | Only what is in front counts: within 45 degrees to either side of the way the actor faces.                                                     |
| `tile:tile.modifier->modifier.sight_side.left`       | Only what is on the left counts, from 45 degrees all the way to the actor's back.                                                              |
| `tile:tile.modifier->modifier.sight_side.right`      | Only what is on the right counts, from 45 degrees all the way to the actor's back.                                                             |

- With none of carnivore, herbivore, plant, obstacle and wall, actors of every kind count, and obstacles and walls do not. The actor never finds itself.
- One of those five, one of in front, left and right, and either nearby or far away can be placed together, in any order.
- The modifiers are applied first, and the target is the nearest of what is left.
- The distance to an actor is measured to its center, and to an obstacle or a wall, to the nearest point of its surface.
- An obstacle or a wall is on every side that any part of it reaches. With in front, left or right, its distance is measured to the nearest point of the part on that side.

## Examples

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "${tileId}",
        "tile.modifier->modifier.actor_kind.carnivore",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "When a carnivore is within 100 pixels, even behind the actor, moves quickly away from it."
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
        "${tileId}",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "Moves toward the nearest plant, wherever it is in the world."
    }
  ],
  "catalog": []
}
```

The second one heads straight for the plant, so an actor with an obstacle in its way runs into it.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.modifier->modifier.barrier_kind.obstacle`
`tile:tile.modifier->modifier.barrier_kind.wall`
`tile:tile.modifier->modifier.sight_side.front`
`tile:tile.modifier->modifier.sight_side.left`
`tile:tile.modifier->modifier.sight_side.right`
`tile:tile.actuator->actuator.move`
