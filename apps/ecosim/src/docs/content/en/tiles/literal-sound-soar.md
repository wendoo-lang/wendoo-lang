```brain noframe
{ "tile": "${tileId}" }
```

# Soar

Goes with a long, smooth movement. The sound lasts 1.2 seconds.

---

Use it when a creature wanders freely or sets off for a place far away. It is the longest of the sounds.

Place `tile:tile.literal->struct:<Sound>->soar` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant",
        "tile.modifier->modifier.distance.faraway"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.actuator->actuator.play_sound",
            "tile.literal->struct:<Sound>->soar"
          ],
          "children": [],
          "comment": "Plays soar on the way."
        }
      ],
      "comment": "While a plant is in sight at least 300 pixels away, moves toward the nearest such plant."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->zoom`
`tile:tile.literal->struct:<Sound>->sparkle`
