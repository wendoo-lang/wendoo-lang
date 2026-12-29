```brain noframe do
{ "tile": "${tileId}" }
```

# Turn

Turns the actor in place: toward or away from a target, left or right, or to face north, south, east or west. With no modifier, it turns right. It acts only on frames its rule fires. Plants cannot turn.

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
        "tile.actuator->actuator.turn",
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [],
      "comment": "When a carnivore is in sight, turns to face directly away from the nearest one."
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
        "tile.modifier->modifier.actor_kind.herbivore"
      ],
      "do": [
        "tile.actuator->actuator.turn",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a herbivore is in sight, turns to face the nearest one."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.actuator->actuator.turn",
        "tile.modifier->modifier.turn.left",
        "tile.modifier->modifier.slowly"
      ],
      "children": [],
      "comment": "On every other frame, turns counterclockwise at half its turn speed, to look around."
    }
  ],
  "catalog": []
}
```

## Modifiers

All of them are optional. Use one direction at most.

| Modifier | Description |
| --- | --- |
| `tile:tile.modifier->modifier.movement.toward` | To face the target |
| `tile:tile.modifier->modifier.movement.awayfrom` | To face away from the target |
| `tile:tile.modifier->modifier.turn.left` `tile:tile.modifier->modifier.turn.right` | Counterclockwise or clockwise, for as long as the rule fires |
| `tile:tile.modifier->modifier.turn.around` | Half a turn, then stops |
| `tile:tile.modifier->modifier.direction.north` `tile:tile.modifier->modifier.direction.south` `tile:tile.modifier->modifier.direction.east` `tile:tile.modifier->modifier.direction.west` | To face up, down, right or left on the screen |
| `tile:tile.modifier->modifier.quickly` | Faster. Place up to three for more speed. |
| `tile:tile.modifier->modifier.slowly` | Slower. Place up to three for less speed. |

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Actor` | The target of toward or away from. Optional, defaults to the rule's target: what `see`, `bump` or `hear` found. |
| `tile:tile.parameter->parameter.priority` | `Number` | How much this turn counts against other turns and moves. Optional, defaults to `0.5`. |

## Good to Know

- The way an actor faces decides what it sees, where it goes when it moves forward, and where it shoots without a target.
- Turning costs no energy.
- When several moves and turns fire on the same frame, they are combined. To make one win, give it a much higher priority, such as 5.

## See Also

`tile:tile.actuator->actuator.move`
`tile:tile.parameter->parameter.priority`
`tile:tile.sensor->sensor.see`
