```brain noframe do
{ "tile": "${tileId}" }
```

# And

Returns true when the value on its left and the value on its right are both true, and false when either one is false. It evaluates the value on its right only when the value on its left is true.

---

Place `tile:tile.op->and` between two values, on either side of a rule. Most often it joins two conditions on the **WHEN** side, so that the rule fires only when both are true. The editor offers it after a true/false value, such as a comparison, a true/false variable, or a sensor that returns true or false.

## Data Types

| Left                 | Right                | Returns                                                       |
| -------------------- | -------------------- | ------------------------------------------------------------- |
| True/false           | True/false           | True when both are true. False when either one is false.      |

A value that is not a true/false value is converted to true or false on its own before AND uses it: the number 0 counts as false and any other number as true, and empty text counts as false and any other text as true. A value of a type an app adds is converted where the app provides a conversion to a true/false value; where it does not, the editor reports a problem. `concept:data-types` lists every conversion.

## Behavior

AND evaluates the value on its left first.

- If the value on its left counts as false, AND returns false, and the value on its right is not evaluated at all.
- Otherwise, AND evaluates the value on its right and returns it, converted to true or false.

Because the value on the right is evaluated only on frames where the value on the left counts as true, a tile on the right that keeps track of time or of earlier frames, such as `tile:tile.sensor->sensor.timeout` or a shaper placed after a value, is evaluated only on those frames. `concept:shapers` has the details.

**Nothing**, which means there is no value at all, counts as false. When the value that decides the result is nothing, AND returns nothing instead of false: if `ready` holds nothing, `ready` AND true returns nothing, and so does true AND `ready`. A WHEN side whose value is nothing does not fire, as with false, but a true/false variable assigned that result holds nothing. `concept:nothing` has the details. Placing the `tile:tile.literal->nil:<nil>->nil` tile itself on either side of AND is reported by the editor as a problem.

AND is applied after comparisons and before `tile:tile.op->or`: `score` greater than 10 AND `lives` greater than 0 is read as two comparisons joined by AND, and true OR false AND false is read as true OR (false AND false), which returns true. `concept:operators` has the order of all operators.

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
        "tile.op->and",
        "tile.var->xLives0000000001",
        "tile.op->gt",
        "tile.literal->number:<number>->0"
      ],
      "do": [
        "tile.var->xWon000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When score is 10 or more and lives is more than 0, sets won to true."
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
      "tileId": "tile.var->xLives0000000001",
      "varName": "lives",
      "varType": "number:<number>",
      "uniqueId": "xLives0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xWon000000000001",
      "varName": "won",
      "varType": "boolean:<boolean>",
      "uniqueId": "xWon000000000001"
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

`tile:tile.op->or`
`tile:tile.op->not`
`concept:operators`
`concept:rule-evaluation`
