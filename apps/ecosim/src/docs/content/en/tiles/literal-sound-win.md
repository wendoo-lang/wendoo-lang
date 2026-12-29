```brain noframe
{ "tile": "${tileId}" }
```

# Win

Celebrates a success. The sound lasts 0.76 seconds.

---

Use it when a creature has reached its goal.

Place `tile:tile.literal->struct:<Sound>->win` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.hear",
        "tile.literal->struct:<Sound>->lose",
        "tile.modifier->modifier.distance.nearby",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->win"
      ],
      "children": [],
      "comment": "When an actor within 100 pixels plays lose, plays win."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->lose`
`tile:tile.literal->struct:<Sound>->happy`
