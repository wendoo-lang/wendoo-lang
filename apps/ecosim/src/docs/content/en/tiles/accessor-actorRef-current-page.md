```brain noframe
{ "tile": "${tileId}" }
```

# Current Page

Returns the page that the brain of the actor before it is on, so one creature can react to what another is doing. Compare it with a page tile for creatures of the same kind, or with the name of a page, as text, for creatures of any kind.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.op->and",
        "tile.literal->struct:<ActorRef>->it",
        "tile.accessor->struct:<ActorRef>->current page",
        "tile.op->eq",
        "tile.page->pFrozen000000001"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When the nearest herbivore in sight is on the Frozen page, moves toward it."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "page",
      "tileId": "tile.page->pFrozen000000001",
      "pageId": "pFrozen000000001",
      "label": "Frozen"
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
        "tile.op->and",
        "tile.literal->struct:<ActorRef>->it",
        "tile.accessor->struct:<ActorRef>->current page",
        "tile.op->eq",
        "tile.literal->string:<string>->Chase"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "When the nearest carnivore in sight is on a page named Chase, moves away from it quickly."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->Chase",
      "valueType": "string:<string>",
      "value": "Chase",
      "valueLabel": "Chase",
      "displayFormat": "default"
    }
  ]
}
```

A name must match exactly, capitals included. If you rename the page, change the text too.

## See Also

`tile:tile.literal->struct:<ActorRef>->it`
`tile:tile.actuator->switch-page`
`concept:pages`
