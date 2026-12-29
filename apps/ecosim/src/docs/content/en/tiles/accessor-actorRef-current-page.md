```brain noframe
{ "tile": "${tileId}" }
```

# Current Page

Returns the page that the brain of the actor before it is on. With it, one brain can find out what another creature is doing, whatever kind of creature that is.

---

Place `tile:tile.accessor->struct:<ActorRef>->current page` directly after an actor, on either side of a rule: `tile:tile.literal->struct:<ActorRef>->me`, `tile:tile.literal->struct:<ActorRef>->it`, or an actor variable created with `tile:tile.var.factory->struct:<ActorRef>`. Most often it is followed by `tile:tile.op->eq` or `tile:tile.op->ne` on the **WHEN** side, to compare the page with one you name.

## Comparing the Page

The page can be compared with any of these:

| Compare with           | True when                                                        | Use it for                    | Stops working when             |
| ---------------------- | ---------------------------------------------------------------- | ----------------------------- | ------------------------------ |
| A page tile            | The creature is on that page                                     | Creatures with the same brain | The page is deleted            |
| Text, such as `Frozen` | The page has that name, exactly as written, capitals included    | Creatures of any kind         | The page is renamed            |
| A number, such as 2    | The page has that position in its brain, counting from 1         | Creatures of any kind         | The pages are reordered        |

All creatures of one kind run the same brain. A page tile stands for a page of the brain it is placed in, so use it only for creatures of the same kind. It keeps working when the page is renamed or moved. For a creature of another kind, compare with the page's name, even when both brains have a page with that name.

The current page of one creature can also be compared with the current page of another. They are equal when both are on the same page, or on pages with the same name.

## As Text or a Number

Placed where text is expected, such as after `tile:tile.actuator->actuator.say`, the page is converted to its name. Placed where a number is expected, it is converted to its position, counting from 1. Where either can go, it is converted to its name.

## Behavior

- It returns the page the creature is on at the moment it is read, so it follows the creature from page to page.
- If the actor before it is a value that is **nothing**, which means there is no value at all, such as an actor variable holding nothing or an actor that has died, current page returns nothing. `concept:nothing` has the details.
- An obstacle and a wall have no brain: after one of them, current page returns nothing too.
- A comparison with nothing is false, with `tile:tile.op->ne` as well as with `tile:tile.op->eq`.
- The value is read only: the editor does not offer `tile:tile.op->assign` after it. A creature changes its own page with `tile:tile.actuator->switch-page`.

## Examples

A herbivore looks for another herbivore that is on the Frozen page of their brain:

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

A herbivore runs only from a carnivore that is on the Chase page of the carnivore brain, so it compares with the page's name:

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

## See Also

`tile:tile.literal->struct:<ActorRef>->it`
`tile:tile.literal->struct:<ActorRef>->me`
`tile:tile.sensor->current-page`
`tile:tile.actuator->switch-page`
`concept:pages`
