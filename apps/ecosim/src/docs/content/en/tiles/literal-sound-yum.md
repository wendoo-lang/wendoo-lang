```brain noframe
{ "tile": "${tileId}" }
```

# Yum

Expresses that food tastes good. The sound lasts 0.66 seconds.

---

Use it when a creature eats. Others that hear it learn where the food is, or where the eater is.

Place `tile:tile.literal->struct:<Sound>->yum` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.eat"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.actuator->actuator.play_sound",
            "tile.literal->struct:<Sound>->yum"
          ],
          "children": [],
          "comment": "Plays yum for as long as it touches the plant."
        }
      ],
      "comment": "While touching a plant, takes a bite of it, at most once a second."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->happy`
