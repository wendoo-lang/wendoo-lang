```brain noframe do
{
  "tileId": "tile.parameter->parameter.priority",
  "catalog": []
}
```

# Priority

Sets how much a `move` or `turn` counts when other moves and turns act on the same frame. A higher number counts more, in proportion to its square.

---

Place `tile:tile.parameter->parameter.priority` after `tile:tile.actuator->actuator.move` or `tile:tile.actuator->actuator.turn`, followed by a number. No other tile takes it. On its own, with no number after it, the editor reports it as a problem.

The number is optional and defaults to 0.5. It has no unit. It can also be a variable or any other value that returns a number.

## How Priorities Combine

On each frame, every move and turn whose rule fires adds a request, and the requests are combined into one movement. No request replaces another: each counts in proportion to the square of its priority.

| Priorities on one frame | How much each counts |
| ----------------------- | -------------------- |
| 0.5 and 0.5             | Half each            |
| 1 and 0.5               | 4 to 1               |
| 2 and 1                 | 4 to 1               |
| 10 and 0.5              | 400 to 1             |

The turning, the push forward, and the speed set by quickly and slowly are each averaged this way. A move forward and a turn left at the same priority make the actor turn at half its turn speed and push forward half as hard.

- A priority of 0 or less makes that move or turn have no effect.
- If the priority is a value that is **nothing**, which means there is no value at all, such as a variable holding nothing, the move or turn does not act on that frame.
- An actor within 60 pixels of a wall or an obstacle also steers away from it, whatever its rules do. The steering away counts for more the closer the actor is, up to as much as a priority of 1.
- With avoid, the priority counts in full while the target is within 40 pixels, and less the farther the target is, and not at all from 120 pixels.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander"
      ],
      "children": [],
      "comment": "On every frame, wanders, at the default priority of 0.5."
    },
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward",
        "tile.parameter->parameter.priority",
        "tile.literal->number:<number>->10"
      ],
      "children": [],
      "comment": "When a plant is in sight, moves toward the nearest one. Priority 10 counts 400 times as much as the wandering."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.actuator->actuator.move`
`tile:tile.actuator->actuator.turn`
