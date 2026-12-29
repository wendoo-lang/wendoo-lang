```brain noframe when
{
  "tileId": "tile.out->boolean:<boolean>.shot fired",
  "catalog": []
}
```

# The Shot Fired

Returns true when the shoot tile of the rule above put a blip into flight on this frame, and false when it put no blip into flight.

---

Place `tile:tile.out->boolean:<boolean>.shot fired` in a child rule of a rule whose **DO** side holds `tile:tile.actuator->actuator.shoot`, or in a child rule of that child rule, at any depth. It can go on either side of the child rule, wherever a true/false value can go. Anywhere else, the editor reports it as a problem: on the shooting rule's own sides, and in a rule that is not below a rule that shoots.

## Output

True or false: the result of the `tile:tile.actuator->actuator.shoot` above it, on the frame that `tile:tile.actuator->actuator.shoot` was evaluated.

- True when it put a blip into flight.
- False when it put no blip into flight. That happens when:
  - its rate is 0 or less;
  - the wait set by its rate has not passed: less than 1 divided by the rate seconds of simulation time have passed since it last fired;
  - the actor has less than 5 energy;
  - the target is the actor itself, or stands within 1 pixel of the actor's center;
  - the world already holds 2000 blips in flight.

A child rule is evaluated only on frames where its parent rule fires, and after the parent's **DO** side, so on those frames it reads the result of the shoot that has just been evaluated.

Use it to count the blips an actor really fired, rather than the frames its rule fired, or to play `tile:tile.literal->struct:<Sound>->pew` with each shot.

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
        "tile.actuator->actuator.shoot"
      ],
      "children": [
        {
          "version": 1,
          "when": [
            "tile.out->boolean:<boolean>.shot fired"
          ],
          "do": [
            "tile.var->xShots0000000001",
            "tile.op->assign",
            "tile.var->xShots0000000001",
            "tile.op->add",
            "tile.literal->number:<number>->1"
          ],
          "children": [],
          "comment": "On the frames a blip was put into flight, adds 1 to shots."
        }
      ],
      "comment": "When a carnivore is in sight, shoots at the nearest one, up to 2 times per second."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xShots0000000001",
      "varName": "shots",
      "varType": "number:<number>",
      "uniqueId": "xShots0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.actuator->actuator.shoot`
`tile:tile.parameter->parameter.rate`
`tile:tile.literal->struct:<Sound>->pew`
`concept:rule-evaluation`
