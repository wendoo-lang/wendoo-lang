```brain noframe when
{
  "tileId": "tile.sensor->sensor.bump",
  "catalog": []
}
```

# Bump

Returns true while the actor is touching another actor that its modifier allows, and false when it is not. When it returns true, the actor it touches becomes the rule's target.

---

Place `tile:tile.sensor->sensor.bump` at the start of the **WHEN** side of a rule, with its modifier directly after it. It can go nowhere else: the editor reports it as a problem anywhere but the first place on a WHEN side. It can be the first tile of a child rule's WHEN side. A condition can follow it, joined with `tile:tile.op->and` or `tile:tile.op->or`, and so can a shaper such as `tile:tile.shaper->once`.

## Output

True or false.

- True on every frame on which the actor's body is touching the body of another actor that its modifier allows. It stays true, frame after frame, for as long as the two touch.
- False on the first frame they no longer touch, and on every frame the actor touches no other actor.

Only other actors count. Touching a wall or an obstacle does not make it true, and neither does being hit by a blip from `tile:tile.actuator->actuator.shoot`. When two actors touch, `tile:tile.sensor->sensor.bump` returns true for both of them.

When it returns true, it also sets the rule's **target**: the actor it touches. The **DO** side receives true. The target is the actor that `tile:tile.literal->struct:<ActorRef>->it` stands for, in the rule and in its child rules, and the actor that `tile:tile.actuator->actuator.move`, `tile:tile.actuator->actuator.turn`, `tile:tile.actuator->actuator.eat` and `tile:tile.actuator->actuator.shoot` act on when no actor is placed after them.

When it returns false, the rule has no target, even if bump found an actor on the frame before: `it` is **nothing**, and those actions, with no actor placed after them, act as they do with no target. That matters only in a rule that fires while bump returns false, such as one whose WHEN side is `tile:tile.op->not` followed by bump, and in its child rules.

## When Two Actors Touch

Each actor's body is a circle: 14.25 pixels in radius for a carnivore, 15 pixels for a herbivore, and 7.5 pixels for a plant. Two actors touch when their circles overlap. Two herbivores held 27 pixels apart, center to center, touch; held 29.5 pixels apart, they do not.

When the actor touches several actors that its modifier allows on one frame, the target is the first of them the physics of the world reports on that frame. It is not chosen by distance.

## Modifiers

| Modifier                                            | Description              |
| --------------------------------------------------- | ------------------------ |
| `tile:tile.modifier->modifier.actor_kind.carnivore` | Only carnivores count.   |
| `tile:tile.modifier->modifier.actor_kind.herbivore` | Only herbivores count.   |
| `tile:tile.modifier->modifier.actor_kind.plant`     | Only plants count.       |

With no modifier, actors of every kind count. At most one modifier can be placed: the editor reports a second one as a problem.

## Behavior

- It keeps no state: on each frame it is evaluated, it returns whether the actor is touching another actor on that frame, and sets the rule's target from what it touches.
- A plant does not move, but other actors can bump into it, so a plant's `tile:tile.sensor->sensor.bump` returns true too.

## Examples

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.carnivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly",
        "tile.modifier->modifier.quickly",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "While touching a carnivore, moves away from it as fast as possible."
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
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.eat"
      ],
      "children": [],
      "comment": "While touching a plant, takes a bite of it."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.actuator->actuator.eat`
`tile:tile.actuator->actuator.move`
`tile:tile.literal->struct:<ActorRef>->it`
`concept:rule-evaluation`
