```brain noframe when
{
  "tileId": "tile.shaper->invert",
  "catalog": []
}
```

# Invert

Fires while a condition is not true.

---

Place `tile:tile.shaper->invert` at the end of the **WHEN** side. It watches everything before it as one condition, and the rule fires on every check where that condition is false.

- **It looks at each check on its own.** It remembers nothing from one check to the next.
- **The DO side gets nothing from the condition.** The rule fires when the condition is false, so there is no value to pass on. A tile that needs the condition's value cannot go on the DO side.
- **Put `tile:tile.shaper->once` after it to fire when a condition stops.** The rule then fires a single time each time the condition turns false, and also on the first check if the condition is false then.

## Example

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

## See Also

`tile:tile.shaper->once`
`tile:tile.shaper->latch`

```assistant
- Acts on the level, not a change: true on every think the condition before it is false, false on every think it is true. It keeps no memory, so nothing resets it.
- A sensor that reads something only when it finds it counts as false when it finds nothing, so invert is true then.
- After invert alone, DO reads nothing. With invert anywhere in the chain, an action that needs the WHEN value is refused on that rule's DO side and in child rules that read it.
- invert applies to the whole condition before it, while the not operator applies to the value right after it: not a < b compares not a with b, and a < b invert is true when a is not less than b.
- To fire once when a condition stops, put invert then once. It also fires on the first think after the page is entered if the condition is false then.
- latch then invert is true until the condition is first true.
- To rehearse it, stage the condition true and false in turn and expect the rule to fire on the false thinks.
```
