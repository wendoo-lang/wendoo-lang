```brain noframe
{ "tile": "${tileId}" }
```

# Hello

Greets another creature. The sound lasts 0.44 seconds.

---

Use it when creatures meet, or to call others. It is also the sound that `tile:tile.actuator->actuator.play_sound` plays when no sound is placed after it.

Place `tile:tile.literal->struct:<Sound>->hello` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.modifier->modifier.distance.nearby",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->hello"
      ],
      "children": [],
      "comment": "When a herbivore comes within 100 pixels, plays hello."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->goodbye`
`tile:tile.literal->struct:<Sound>->laugh`
