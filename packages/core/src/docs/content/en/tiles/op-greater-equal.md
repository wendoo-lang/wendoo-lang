```brain noframe when
{
  "tileId": "tile.op->ge",
  "catalog": []
}
```

# Greater Than or Equal To

Returns true when the number on its left is greater than or equal to the number on its right, and false otherwise.

---

Place `tile:tile.op->ge` between two values on the **WHEN** side of a rule. The editor offers it after a number. On the **DO** side, the editor reports it as a problem: to keep the result in a true/false variable, use the comparison as a rule's WHEN side and set the variable on the DO side, as the example on `tile:tile.op->lt` shows.

## Data Types

| Left                 | Right                | Returns                                                                       |
| -------------------- | -------------------- | ----------------------------------------------------------------------------- |
| Number               | Number               | True when the left number is greater than or equal to the right number.       |
| Number               | Text or true/false   | The right value is converted to a number first.                               |
| Text or true/false   | Number               | The left value is converted to a number first.                                |
| Any other pair       |                      | The editor reports a problem: for example, two text values, or two true/false values. Text is not compared in alphabetical order. |

As a number, true is 1 and false is 0. Text is converted to the number it starts with, and text that does not start with a number is converted to 0. `concept:data-types` lists every conversion.

## Behavior

- 3 greater than or equal to 2 returns true, and so does 2 greater than or equal to 2.
- If either value is **nothing**, which means there is no value at all, greater than or equal to returns false. `concept:nothing` has the details.
- Greater than or equal to is applied after arithmetic and before `tile:tile.op->eq`, `tile:tile.op->ne`, `tile:tile.op->and` and `tile:tile.op->or`. `concept:operators` has the order of all operators.
- `tile:tile.op->not` placed in front of a comparison applies to the value right after it, not to the comparison. To reverse the comparison, use `tile:tile.op->lt` instead, or put the comparison in parentheses after `tile:tile.op->not`.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xScore0000000001",
        "tile.op->ge",
        "tile.literal->number:<number>->10"
      ],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "When score is 10 or more, sets level to 2."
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
      "tileId": "tile.literal->number:<number>->2",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.op->gt`
`tile:tile.op->lt`
`tile:tile.op->le`
`tile:tile.op->eq`
`concept:operators`
