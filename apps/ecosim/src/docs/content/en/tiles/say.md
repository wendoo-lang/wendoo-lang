```brain noframe do
{ "tile": "${tileId}" }
```

# Say

Shows a speech bubble with text above the actor, for 5 seconds unless a duration is placed after it. With no text placed after it, it closes the bubble the actor is showing.

---

Place `tile:tile.actuator->actuator.say` on the **DO** side of a rule, with the text directly after it, and the duration after that if you want one.

## Parameters

| Parameter                                 | Type     | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (anonymous)                               | `Text`   | The text to show. A number or a true/false value is converted to text, as `concept:data-types` describes. An actor, such as `tile:tile.literal->struct:<ActorRef>->me`, is converted to its kind and its id, such as `herbivore 12`, an obstacle or a wall to its kind and its number, such as `obstacle 3`, a vector2 to its x and y, such as `(512.00, 384.00)`, and a sound to its name, such as `happy`. Optional. Default: no text, which closes the bubble the actor is showing. |
| `tile:tile.parameter->parameter.duration` | `Number` | How long the bubble shows, in seconds of simulation time. Optional. Default: `5`.                                                                                                                                                                                                                                                                                                                                                                                                      |

- The text can be any value that returns text, such as a text variable or text joined with `tile:tile.op->add`.
- `tile:tile.parameter->parameter.duration` needs a number after it: on its own, the editor reports it as a problem.

## The Bubble

- The bubble shows above the actor and moves with it. Text wider than 140 pixels wraps onto more lines.
- An actor shows one speech bubble at a time. The small bubble with the picture of a sound, from `tile:tile.actuator->actuator.play_sound`, shows beside it.
- The bubble closes when its duration has passed, when a `tile:tile.actuator->actuator.say` with no text or with empty text fires, and when the actor dies.

## Behavior

- **Different text.** A say whose text differs from the bubble's replaces the bubble at once, with the new text and the new duration.
- **The same text.** A say whose text is the same as the bubble's keeps the bubble and starts its time over, with the new say's own duration: the bubble now closes that many seconds after this say, whether that is sooner or later than before. So a rule that fires on every frame with the same text keeps the bubble showing for as long as it fires, and for its duration after it stops.
- **Simulation time.** The duration counts seconds of simulation time, like every other time in the simulation: at a **Time Scale** of 2.0x a 5-second bubble shows for 2.5 seconds, and while the simulation is paused the bubble stays open.
- If the text or the duration is a value that is **nothing**, which means there is no value at all, such as a variable holding nothing, say does not act on that frame, and a bubble that is showing stays as it is. `concept:nothing` has the details.
- Every actor can say something, plants included.

## Examples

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
        "tile.literal->string:<string>->Bumped!"
      ],
      "children": [],
      "comment": "While touching another actor, shows Bumped!, and keeps showing it for 5 seconds after."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->Bumped!",
      "valueType": "string:<string>",
      "value": "Bumped!",
      "valueLabel": "Bumped!",
      "displayFormat": "default"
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

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.parameter->parameter.duration`
`tile:tile.literal->struct:<ActorRef>->me`
`tile:tile.var.factory->string`
`tile:tile.lit.factory->string`
`tile:tile.sensor->sensor.bump`
