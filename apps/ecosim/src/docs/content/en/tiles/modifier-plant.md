```brain noframe when
{
  "tileId": "tile.modifier->modifier.actor_kind.plant",
  "catalog": []
}
```

# Plant

Makes `see`, `bump` or `hear` look only for plants. The plant it finds becomes the rule's target.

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
      "children": [],
      "comment": "While touching a plant, takes a bite of it, at most once a second."
    }
  ],
  "catalog": []
}
```

Plants stay in one place and gain energy over time. Herbivores eat them.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`
