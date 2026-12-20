```brain noframe when
{
  "tileId": "tile.shaper->invert",
  "catalog": []
}
```

# Invert

Returns true on every frame where the condition before it is false, and false where it is true.

---

Place `tile:tile.shaper->invert` at the end of the **WHEN** side. Everything before it on the WHEN side is the condition it evaluates.

## Input

The condition before it, treated as true or false. A value that is not a true/false value counts the way any WHEN side counts it: the number 0 counts as false, empty text counts as false, and so does **nothing**, which means there is no value at all. When the condition is a single sensor that returns a value only when it finds something, the condition is true whenever the sensor finds something, even a 0, so `tile:tile.shaper->invert` is true when the sensor finds nothing.

## Output

True or false: the opposite of the condition. The rule fires on every frame where the condition is false.

## Parameters

None.

## Behavior

- It keeps no state. Each frame stands on its own, so nothing resets it.
- When it is the only shaper in the rule, the **DO** side receives no value from the WHEN side, because the rule fires only when the condition is false. A **DO** tile that needs the WHEN side's value receives no value then, in this rule and in child rules that use that value.
- `tile:tile.shaper->invert` applies to the whole condition before it. `tile:tile.op->not` applies only to the value right after it.
- To fire once when the condition becomes false, put `tile:tile.shaper->once` after it. The rule then also fires on the first frame after the page is entered if the condition is false then.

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
`concept:shapers`
`concept:combining-shapers`

```assistant
- Acts on the level, not a change: true on every think the condition before it is false, false on every think it is true. It keeps no memory, so nothing resets it.
- A sensor that reads something only when it finds it counts as false when it finds nothing, so invert is true then.
- After invert alone, the rule fires only when the condition is false, so DO reads nothing: an action that needs the WHEN value reads nothing, and so does a child rule that reads it.
- invert applies to the whole condition before it, while the not operator applies to the value right after it: not a < b compares not a with b, and a < b invert is true when a is not less than b.
- To fire once when a condition stops, put invert then once. It also fires on the first think after the page is entered if the condition is false then.
- latch then invert is true until the condition is first true.
- To rehearse it, stage the condition true and false in turn and expect the rule to fire on the false thinks.
```
