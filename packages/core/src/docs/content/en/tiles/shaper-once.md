```brain noframe when
{
  "tileId": "tile.shaper->once",
  "catalog": []
}
```

# Once

Returns true only on the frame where the condition before it becomes true. The rule fires once, instead of on every frame while the condition stays true.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xScore0000000001",
        "tile.op->ge",
        "tile.literal->number:<number>->10",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.var->xLevel0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "When score reaches 10, add 1 to level a single time, though score stays at 10 or more."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xScore0000000001",
      "varName": "score",
      "varType": "number:<number>",
      "uniqueId": "xScore0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLevel0000000001",
      "varName": "level",
      "varType": "number:<number>",
      "uniqueId": "xLevel0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "default"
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

## Good to Know

- The condition has to become false before the rule can fire again.
- If the condition is already true when the page is entered, the rule fires on the first frame.

## See Also

`tile:tile.sensor->on-page-entered`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Acts on the change, not the level: true for one think each time the condition before it turns from false to true, false on every other think.
- A condition already true on the first think after the page is entered counts as turning true.
- The condition has to go false before once can be true again.
- After a sensor that reads something only when it finds it, once is true on the think the sensor starts finding it.
- Each placed once keeps its own memory of the condition. Entering the page from another page clears it; restart page keeps it.
- It sees the condition only on thinks its WHEN side is read: in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed. A change in between is missed.
```
