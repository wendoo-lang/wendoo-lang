```brain noframe when
{
  "tileId": "tile.op->gt",
  "catalog": []
}
```

# Greater Than

Returns true when the number on its left is greater than the number on its right, and false otherwise.

---

Place `tile:tile.op->gt` between two values on the **WHEN** side of a rule. The editor offers it after a number. On the **DO** side, the editor reports it as a problem: to keep the result in a true/false variable, use the comparison as a rule's WHEN side and set the variable on the DO side, as the example on `tile:tile.op->lt` shows.

## Data Types

| Left                 | Right                | Returns                                                                       |
| -------------------- | -------------------- | ----------------------------------------------------------------------------- |
| Number               | Number               | True when the left number is greater than the right number.                   |
| Number               | Text or true/false   | The right value is converted to a number first. 2 greater than true returns true. |
| Text or true/false   | Number               | The left value is converted to a number first. `"10"` greater than 9 returns true. |
| Any other pair       |                      | The editor reports a problem: for example, two text values, or two true/false values. Text is not compared in alphabetical order. |

As a number, true is 1 and false is 0. Text is converted to the number it starts with, and text that does not start with a number is converted to 0. `concept:data-types` lists every conversion.

## Behavior

- If either value is **nothing**, which means there is no value at all, greater than returns false. `concept:nothing` has the details.
- Greater than is applied after arithmetic and before `tile:tile.op->eq`, `tile:tile.op->ne`, `tile:tile.op->and` and `tile:tile.op->or`: `score` greater than `target` multiplied by 2 compares `score` with twice `target`. `concept:operators` has the order of all operators.
- `tile:tile.op->not` placed in front of a comparison applies to the value right after it, not to the comparison. To reverse the comparison, use `tile:tile.op->le` instead, or put the comparison in parentheses after `tile:tile.op->not`.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xScore0000000001",
        "tile.op->gt",
        "tile.var->xBest00000000001"
      ],
      "do": [
        "tile.var->xBest00000000001",
        "tile.op->assign",
        "tile.var->xScore0000000001"
      ],
      "children": [],
      "comment": "When score is greater than best, sets best to score."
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
      "tileId": "tile.var->xBest00000000001",
      "varName": "best",
      "varType": "number:<number>",
      "uniqueId": "xBest00000000001"
    }
  ]
}
```

## See Also

`tile:tile.op->ge`
`tile:tile.op->lt`
`tile:tile.op->le`
`tile:tile.op->eq`
`concept:operators`
