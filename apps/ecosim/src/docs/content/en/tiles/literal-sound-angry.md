```brain noframe
{ "tile": "${tileId}" }
```

# Angry

Expresses anger, or a threat. The sound lasts 0.68 seconds.

---

Use it to warn others off, or for a hunter that is after its prey.

Place `tile:tile.literal->struct:<Sound>->angry` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->angry"
      ],
      "children": [],
      "comment": "While another carnivore is within 100 pixels, plays angry, again and again."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->scared`
