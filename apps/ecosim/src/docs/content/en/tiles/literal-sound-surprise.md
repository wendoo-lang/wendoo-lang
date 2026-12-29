```brain noframe
{ "tile": "${tileId}" }
```

# Surprise

Expresses that something is unexpected. The sound lasts 0.39 seconds.

---

Use it for a sudden change, such as something that appears close by.

Place `tile:tile.literal->struct:<Sound>->surprise` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->surprise"
      ],
      "children": [],
      "comment": "When it touches another actor, plays surprise."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->scared`
`tile:tile.literal->struct:<Sound>->ouch`
