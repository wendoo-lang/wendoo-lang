```brain noframe when
{
  "tileId": "tile.shaper->invert",
  "catalog": []
}
```

# Invert

Returns the opposite of the condition before it. The rule fires on every frame where the condition is false.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xScore0000000001",
        "tile.op->ge",
        "tile.literal->number:<number>->10",
        "tile.shaper->invert"
      ],
      "do": [
        "tile.var->xPractice0000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "While score is below 10, practicing is true."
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
      "tileId": "tile.var->xPractice0000001",
      "varName": "practicing",
      "varType": "boolean:<boolean>",
      "uniqueId": "xPractice0000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "default"
    }
  ]
}
```

## Good to Know

- It applies to the whole condition before it. `tile:tile.op->not` applies only to the value right after it.
- Add `tile:tile.shaper->once` after it to fire a single time when the condition becomes false.

## See Also

`tile:tile.shaper->once`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Acts on the level, not a change: true on every think the condition before it is false, false on every think it is true. It keeps no memory, so nothing resets it.
- A sensor that reads something only when it finds it counts as false when it finds nothing, so invert is true then.
- After invert alone, the rule fires only when the condition is false, so DO reads nothing: an action that needs the WHEN value reads nothing, and so does a child rule that reads it.
- invert applies to the whole condition before it, while the not operator applies to the value right after it: not a < b compares not a with b, and a < b invert is true when a is not less than b.
- To fire once when a condition stops, put invert then once. It also fires on the first think after the page is entered if the condition is false then.
- latch then invert is true until the condition is first true.
```
