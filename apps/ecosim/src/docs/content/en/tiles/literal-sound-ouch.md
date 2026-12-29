```brain noframe
{ "tile": "${tileId}" }
```

# Ouch

Expresses a short pain. The sound lasts 0.275 seconds.

---

Use it when a creature runs into something or is bitten. It is the shortest of the sounds.

Place `tile:tile.literal->struct:<Sound>->ouch` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.barrier_kind.obstacle",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->ouch"
      ],
      "children": [],
      "comment": "When it runs into an obstacle, plays ouch."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->surprise`
`tile:tile.literal->struct:<Sound>->sad`
