```brain noframe do
{ "tile": "${tileId}" }
```

# Say

Shows a speech bubble with text above the actor, for 5 seconds unless you set a duration. With no text, it closes the bubble.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.say",
        "tile.literal->string:<string>->Run!",
        "tile.parameter->parameter.duration",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "children": [],
      "comment": "When a carnivore comes into sight, shows Run! for 2 seconds."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->Run!",
      "valueType": "string:<string>",
      "value": "Run!",
      "valueLabel": "Run!",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->2[time_seconds]",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "time_seconds"
    }
  ]
}
```

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump"
      ],
      "do": [
        "tile.actuator->actuator.say",
        "tile.literal->struct:<ActorRef>->me"
      ],
      "children": [],
      "comment": "While touching another actor, shows its own kind and id, such as herbivore 12."
    }
  ]
}
```

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Text` | The text to show. Numbers, actors and other values are converted to text. Optional, defaults to no text, which closes the bubble. |
| `tile:tile.parameter->parameter.duration` | `Number` | How long the bubble shows, in seconds. Optional, defaults to `5`. |

## Good to Know

- An actor shows one speech bubble at a time. New text replaces the old at once.
- A rule that keeps firing with the same text keeps its bubble open.

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.literal->struct:<ActorRef>->me`
`tile:tile.lit.factory->string`
