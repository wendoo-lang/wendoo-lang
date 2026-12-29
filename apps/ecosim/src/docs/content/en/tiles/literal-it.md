```brain noframe
{ "tile": "${tileId}" }
```

# It

Stands for the rule's target: the actor, obstacle or wall that `see`, `bump` or `hear` found, on the rule's WHEN side or on the WHEN side of a rule above it.

---

Place `tile:tile.literal->struct:<ActorRef>->it` wherever an actor can go, in a rule that has a target:

- on the **DO** side of a rule whose **WHEN** side holds `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear`;
- on that WHEN side, after the sensor, such as after `tile:tile.op->and`;
- on either side of a child rule of such a rule, at any depth.

In a rule with no `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear` on its WHEN side or above it, and before the sensor on its WHEN side, the tile picker does not offer it, and the editor reports it as a problem.

## What It Stands For

- After `tile:tile.sensor->sensor.see`, the target is the nearest actor in sight that its modifiers allow, or, with obstacle or wall, the nearest obstacle or wall in sight.
- After `tile:tile.sensor->sensor.bump`, the target is the actor it is touching that its modifier allows, or, with obstacle or wall, the obstacle or wall it is touching.
- After `tile:tile.sensor->sensor.hear`, the target is the nearest actor playing a sound that its modifiers allow.
- In a child rule whose WHEN side holds none of them, the target is that of its parent rule, or of the nearest rule above it that has one.

The sensor sets the target on every frame it is evaluated. On a frame where it returns true, the target is what it found; on a frame where it returns false, the rule has no target, and `it` is **nothing**, even if the sensor found something on the frame before. That matters only in a rule that fires while its sensor returns false, such as one whose WHEN side is `tile:tile.op->not` followed by `tile:tile.sensor->sensor.see`, and in the child rules of such a rule. A child rule whose own WHEN side holds see, bump or hear has its own target, so while its sensor returns false, `it` is nothing in it even when the rule above it has a target.

## What It Is Used For

- **After an action.** After toward, away from or avoid of `tile:tile.actuator->actuator.move`, toward or away from of `tile:tile.actuator->actuator.turn`, `tile:tile.actuator->actuator.eat`, and `tile:tile.actuator->actuator.shoot`, placing `it` is the same as placing no actor: each of them acts on the rule's target. One exception: `tile:tile.actuator->actuator.move` with away from, after `tile:tile.sensor->sensor.see` or `tile:tile.sensor->sensor.hear`, moves away from the point midway between the two nearest actors, obstacles or walls it found when no actor is placed, and away from the target alone when `it` is placed.
- **Reading the target's values.** Followed by `tile:tile.accessor->struct:<ActorRef>->energy pct`, `tile:tile.accessor->struct:<ActorRef>->position`, `tile:tile.accessor->struct:<ActorRef>->id` or `tile:tile.accessor->struct:<ActorRef>->current page`, it returns that value of the target.
- **Remembering the target.** Assigned to an actor variable with `tile:tile.op->assign`, it stores that actor, obstacle or wall: the variable keeps holding it after the rule's target changes, and after it is out of sight. After `tile:tile.sensor->sensor.hear`, that is a way to keep acting on an actor once its sound has ended.

Placed where a number is expected, `it` is converted to the target's id; where a vector2 is expected, to its position; and where text is expected, to its kind and its id, separated by a space, such as `herbivore 12`. So `tile:tile.actuator->actuator.say` followed by `it` shows what the rule's target is.

## When It Is an Obstacle or a Wall

`it` can go everywhere it can go when it stands for an actor.

- `tile:tile.actuator->actuator.move`, `tile:tile.actuator->actuator.turn` and `tile:tile.actuator->actuator.shoot` act on the point of the obstacle's or wall's surface that is nearest to the acting actor's center. `tile:tile.actuator->actuator.eat` has no effect on it.
- Its position is the center of an obstacle, and for a wall the point of the wall nearest to the actor running the brain. Its id is a negative number, which no actor has. Its energy pct and its current page are **nothing**. Assigning to its position has no effect.
- Where text is expected, it is converted to `obstacle` or `wall` and a number, such as `obstacle 3` or `wall 2`. The obstacles are numbered from 1. Wall 1 is the left edge of the world, 2 the right, 3 the top and 4 the bottom.
- An obstacle or a wall never dies, so a variable that holds one keeps holding it.

## Behavior

- `it` is **nothing**, which means there is no value at all, on a frame where the sensor returns false, and once the actor it stands for has died. A move, turn, eat or shoot with `it` placed after it then does not act, an accessor after it returns nothing, and a variable assigned it holds nothing. `concept:nothing` has the details.
- `it` is read on each frame it is evaluated, so it follows the target as the target moves.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.op->and",
        "tile.literal->struct:<ActorRef>->it",
        "tile.accessor->struct:<ActorRef>->energy pct",
        "tile.op->lt",
        "tile.literal->number:<number>->0.5"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward",
        "tile.literal->struct:<ActorRef>->it"
      ],
      "children": [],
      "comment": "When the nearest herbivore in sight is less than half full, moves toward it."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.5",
      "valueType": "number:<number>",
      "value": 0.5,
      "valueLabel": "0.5",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`
`tile:tile.modifier->modifier.barrier_kind.obstacle`
`tile:tile.modifier->modifier.barrier_kind.wall`
`tile:tile.literal->struct:<ActorRef>->me`
`tile:tile.var.factory->struct:<ActorRef>`
`tile:tile.actuator->actuator.move`
