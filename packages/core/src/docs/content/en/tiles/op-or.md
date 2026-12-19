```brain noframe do
{ "tile": "${tileId}" }
```

# Or

Returns true when the value on its left or the value on its right is true, or both are, and false when both are false. It evaluates the value on its right only when the value on its left is false.

---

Place `tile:tile.op->or` between two values, on either side of a rule. Most often it joins two conditions on the **WHEN** side, so that the rule fires when either one is true. The editor offers it after a true/false value, such as a comparison, a true/false variable, or a sensor that returns true or false.

## Data Types

| Left                 | Right                | Returns                                                       |
| -------------------- | -------------------- | ------------------------------------------------------------- |
| True/false           | True/false           | True when either one is true. False when both are false.      |

A value that is not a true/false value is converted to true or false on its own before OR uses it: the number 0 counts as false and any other number as true, and empty text counts as false and any other text as true. A value of a type an app adds is converted where the app provides a conversion to a true/false value; where it does not, the editor reports a problem. `concept:data-types` lists every conversion.

## Behavior

OR evaluates the value on its left first.

- If the value on its left counts as true, OR returns true, and the value on its right is not evaluated at all.
- Otherwise, OR evaluates the value on its right and returns it, converted to true or false.

Because the value on the right is evaluated only on frames where the value on the left counts as false, a tile on the right that keeps track of time or of earlier frames, such as `tile:tile.sensor->sensor.timeout` or a shaper placed after a value, is evaluated only on those frames. `concept:shapers` has the details.

**Nothing**, which means there is no value at all, counts as false. When the value on the right decides the result and is nothing, OR returns nothing instead of false: if `ready` holds nothing, false OR `ready` returns nothing, `ready` OR false returns false, and `ready` OR true returns true. A WHEN side whose value is nothing does not fire, as with false, but a true/false variable assigned that result holds nothing. `concept:nothing` has the details. Placing the `tile:tile.literal->nil:<nil>->nil` tile itself on either side of OR is reported by the editor as a problem.

OR is applied after `tile:tile.op->and`: true OR false AND false is read as true OR (false AND false), which returns true. To apply OR first, put it in parentheses: ( true OR false ) AND false returns false. `concept:operators` has the order of all operators.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xLives0000000001",
        "tile.op->eq",
        "tile.literal->number:<number>->0",
        "tile.op->or",
        "tile.var->xSeconds00000001",
        "tile.op->le",
        "tile.literal->number:<number>->0"
      ],
      "do": [
        "tile.var->xOver00000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When lives is 0, or seconds is 0 or less, sets over to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLives0000000001",
      "varName": "lives",
      "varType": "number:<number>",
      "uniqueId": "xLives0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xSeconds00000001",
      "varName": "seconds",
      "varType": "number:<number>",
      "uniqueId": "xSeconds00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xOver00000000001",
      "varName": "over",
      "varType": "boolean:<boolean>",
      "uniqueId": "xOver00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0",
      "valueType": "number:<number>",
      "value": 0,
      "valueLabel": "0",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.op->and`
`tile:tile.op->not`
`concept:operators`
