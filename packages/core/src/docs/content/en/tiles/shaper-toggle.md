```brain noframe when
{
  "tileId": "tile.shaper->toggle",
  "catalog": []
}
```

# Toggle

Switches between false and true each time the condition before it becomes true. The rule fires on every frame while the result is true.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xClapped00000001",
        "tile.shaper->toggle"
      ],
      "do": [
        "tile.var->xLights000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "A clap turns the lights on."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->xLights000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->false"
      ],
      "children": [],
      "comment": "The next clap turns them off."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xClapped00000001",
      "varName": "clapped",
      "varType": "boolean:<boolean>",
      "uniqueId": "xClapped00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLights000000001",
      "varName": "lights",
      "varType": "boolean:<boolean>",
      "uniqueId": "xLights000000001"
    }
  ]
}
```

## Good to Know

- A condition that stays true switches it only once.
- It starts false, and goes back to false when the brain enters the page from another page.

## See Also

`tile:tile.shaper->latch`
`concept:trigger-modes`
`concept:shapers`

```assistant
- Acts on the change: each think the condition before it turns from false to true flips it between on and off; a condition held true flips it once. While it is on, the rule fires on every think.
- It starts off. A condition already true on the first think after the page is entered counts as turning true and switches it on.
- Entering the page from another page switches it off; restart page keeps it as it is.
- After a sensor that reads something only when it finds it, each time the sensor starts finding it flips it. once before it adds nothing.
- Each placed toggle keeps its own state. It sees the condition only on thinks its WHEN side is read: in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed. A change in between is missed.
```
