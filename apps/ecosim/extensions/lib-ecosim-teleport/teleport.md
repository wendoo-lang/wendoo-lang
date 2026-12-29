```brain noframe do
{
  "tileId": "${tileId}",
  "catalog": []
}
```

# Teleport

Moves the actor to another place at once, without crossing the space between. It goes to the rule's target, unless you place another destination after it.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "${tileId}"
      ],
      "children": [],
      "comment": "When a plant is in sight, jumps to the nearest one."
    }
  ],
  "catalog": []
}
```

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Vector2` or `Actor` | The place to go: a position, or an actor, an obstacle or a wall. Optional, defaults to the rule's target: what `see`, `bump` or `hear` found. |

With no target and no destination, the actor stays where it is.

## See Also

`tile:tile.accessor->struct:<ActorRef>->position`
`tile:tile.literal->struct:<ActorRef>->it`
`tile:tile.sensor->sensor.see`
