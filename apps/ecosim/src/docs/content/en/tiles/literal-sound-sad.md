```brain noframe
{ "tile": "${tileId}" }
```

# Sad

Expresses sorrow. The sound lasts 1 second.

---

Use it for a loss, for hunger, or to show pity for another creature.

Place `tile:tile.literal->struct:<Sound>->sad` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.hear",
        "tile.literal->struct:<Sound>->ouch",
        "tile.modifier->modifier.distance.nearby",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->sad"
      ],
      "children": [],
      "comment": "When an actor within 100 pixels plays ouch, plays sad."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->lose`
`tile:tile.literal->struct:<Sound>->goodbye`
