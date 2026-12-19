```brain noframe do
{
  "tileId": "tile.parameter->parameter.rate",
  "catalog": []
}
```

# Per/Sec

Sets the most shots per second that `shoot` fires: at most 5, and 2 by default. At 0 or less, shoot does not fire.

---

Place `tile:tile.parameter->parameter.rate` after `tile:tile.actuator->actuator.shoot`, followed by a number. No other tile takes it. On its own, with no number after it, the editor reports it as a problem.

The number is a number of shots per second of simulation time. It is optional and defaults to 2. It can also be a variable or any other value that returns a number.

- After a shot, that `tile:tile.actuator->actuator.shoot` does not fire again until 1 divided by the rate seconds have passed: half a second at 2, a fifth of a second at 5.
- A number above 5 counts as 5.
- With 0 or a negative number, `tile:tile.actuator->actuator.shoot` does not fire, and it starts no wait: on a later frame where the rate is above 0, it fires again.
- The rate is read each time `tile:tile.actuator->actuator.shoot` fires, and sets the wait before its next shot.
- If the rate is a value that is **nothing**, which means there is no value at all, such as a variable holding nothing, `tile:tile.actuator->actuator.shoot` does not act on that frame.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore"
      ],
      "do": [
        "tile.actuator->actuator.shoot",
        "tile.parameter->parameter.rate",
        "tile.literal->number:<number>->5"
      ],
      "children": [],
      "comment": "When a carnivore is in sight, shoots at the nearest one, up to 5 times per second."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->5",
      "valueType": "number:<number>",
      "value": 5,
      "valueLabel": "5",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.actuator->actuator.shoot`
`tile:tile.out->boolean:<boolean>.shot fired`
