```brain noframe
{ "tile": "${tileId}" }
```

# Laugh

Expresses that something is funny. The sound lasts 0.66 seconds.

---

Use it for fun, or to answer another creature.

Place `tile:tile.literal->struct:<Sound>->laugh` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.hear",
        "tile.literal->struct:<Sound>->ouch",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->laugh"
      ],
      "children": [],
      "comment": "When a herbivore plays ouch, laughs."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->happy`
`tile:tile.literal->struct:<Sound>->hello`
