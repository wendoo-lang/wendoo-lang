```brain noframe
{ "tile": "${tileId}" }
```

# Goodbye

Says farewell. The sound lasts 0.58 seconds.

---

Use it when creatures part, or before a creature sets off.

Place `tile:tile.literal->struct:<Sound>->goodbye` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.op->not",
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->goodbye"
      ],
      "children": [],
      "comment": "When the last herbivore goes out of sight, plays goodbye. Also plays it at the start, when none is in sight."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->hello`
`tile:tile.literal->struct:<Sound>->sad`
