```brain noframe when
{ "tile": "tile.sensor->sensor.see" }
```

# See

Returns true when the actor can see another actor that its modifiers allow, and false when it cannot. When it returns true, the nearest actor it sees becomes the rule's target.

---

Place `tile:tile.sensor->sensor.see` at the start of the **WHEN** side of a rule, with its modifiers directly after it. It can go nowhere else: the editor reports it as a problem anywhere but the first place on a WHEN side. It can be the first tile of a child rule's WHEN side. A condition can follow it, joined with `tile:tile.op->and` or `tile:tile.op->or`, and so can a shaper such as `tile:tile.shaper->once`.

## Output

True or false.

- True on a frame where the actor can see at least one other actor that its modifiers allow.
- False on every other frame.

When it returns true, it also sets the rule's **target**: the nearest of the actors it sees that its modifiers allow, by the distance between their centers. The **DO** side receives true. The target is the actor that `tile:tile.literal->struct:<ActorRef>->it` stands for, in the rule and in its child rules, and the actor that `tile:tile.actuator->actuator.move`, `tile:tile.actuator->actuator.turn`, `tile:tile.actuator->actuator.eat` and `tile:tile.actuator->actuator.shoot` act on when no actor is placed after them.

When it returns false, the rule has no target, even if see found an actor on the frame before: `it` is **nothing**, and those actions, with no actor placed after them, act as they do with no target. That matters only in a rule that fires while see returns false, such as one whose WHEN side is `tile:tile.op->not` followed by see, and in its child rules.

## What an Actor Can See

Sight is a cone that points the way the actor faces. It reaches 600 pixels, measured from the actor's center to the other actor's center. The world is 1024 pixels wide and 768 pixels tall.

| Actor     | Width of the cone                                         | Reach  |
| --------- | --------------------------------------------------------- | ------ |
| Carnivore | 234 degrees: 117 degrees to either side of the way it faces | 600 px |
| Herbivore | 234 degrees: 117 degrees to either side of the way it faces | 600 px |
| Plant     | 360 degrees: all the way around                           | 600 px |

A carnivore or a herbivore does not see an actor in the 126 degrees behind it, however close that actor is. An actor never sees itself.

The obstacles in the world (the gray rectangles) block sight: an actor behind an obstacle is not seen, even inside the cone and within 600 pixels. An obstacle blocks sight across the whole upright rectangle that encloses it, so an obstacle that is turned at an angle blocks a little more than its own shape. The walls around the edge of the world do not block sight.

## Modifiers

| Modifier                                            | Description                                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tile:tile.modifier->modifier.actor_kind.carnivore` | Only carnivores count.                                                                                                                            |
| `tile:tile.modifier->modifier.actor_kind.herbivore` | Only herbivores count.                                                                                                                            |
| `tile:tile.modifier->modifier.actor_kind.plant`     | Only plants count.                                                                                                                                |
| `tile:tile.modifier->modifier.distance.nearby`      | Only actors within 100 pixels count. Up to three can be placed: with two, only actors within 70.7 pixels count, and with three, within 57.7 pixels. |
| `tile:tile.modifier->modifier.distance.faraway`     | Only actors at least 300 pixels away count. Up to three can be placed: with two, at least 424.3 pixels, and with three, at least 519.6 pixels.     |

- With no kind modifier, actors of every kind count. At most one of carnivore, herbivore and plant can be placed.
- With no distance modifier, every actor in sight counts, up to 600 pixels away. Nearby and far away cannot both be placed.
- The editor reports a second kind modifier, a fourth nearby or far away, and nearby and far away together as a problem.
- Each modifier removes actors from the ones that count; it does not choose among them. Among the actors that are left, the target is always the nearest one: with far away, it is the nearest of the actors that are far enough away.

The pages for `tile:tile.modifier->modifier.distance.nearby` and `tile:tile.modifier->modifier.distance.faraway` describe their distances in detail.

## Behavior

- **Sight is updated every third frame.** Which actors are in sight, and how far away they are, is updated on one frame out of every three, and between updates `tile:tile.sensor->sensor.see` uses the last update. So the result can be up to two frames old: an actor right at the edge of a distance can seem to be seen on some frames and not on others. An actor that dies between two updates is not seen after it dies.
- Sight is updated only while the active page holds a `tile:tile.sensor->sensor.see` tile. When the brain goes to a page that holds one, it can return false for up to two frames, until sight is next updated.
- Apart from the last update of sight, it keeps no state: on each frame it is evaluated, it returns what that update holds and sets the rule's target from it.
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

`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.modifier->modifier.distance.faraway`
`tile:tile.sensor->sensor.bump`
`tile:tile.actuator->actuator.move`
`tile:tile.actuator->actuator.turn`
`tile:tile.literal->struct:<ActorRef>->it`
`concept:rule-evaluation`

```assistant
- A rehearsal arena holds no obstacles, so in a rehearsal a creature inside the cone and within range is always seen. When a rehearsal sees nothing, the cause is distance or facing, never an obstacle.
- Sight is refreshed every third think, each creature on its own phase, so a creature staged right on a distance line can read true on some thinks and false on others. Stage a scenario a pixel or more to either side of a line, never on it.
```
