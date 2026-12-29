```brain noframe
{ "tile": "${tileId}" }
```

# Bored

Expresses that nothing is going on. The sound lasts 1.1 seconds.

---

Use it when a creature has been waiting, or has nothing to do.

Place `tile:tile.literal->struct:<Sound>->bored` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.timeout",
        "tile.literal->number:<number>->10[time_seconds]"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->bored"
      ],
      "children": [],
      "comment": "Every 10 seconds, plays bored."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10[time_seconds]",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->sad`
`tile:tile.literal->struct:<Sound>->sparkle`
