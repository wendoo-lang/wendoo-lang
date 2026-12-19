```brain noframe when
{
  "tileId": "tile.op->lt",
  "catalog": []
}
```

# Less Than

Returns true when the number on its left is less than the number on its right, and false otherwise.

---

Place `tile:tile.op->lt` between two values on the **WHEN** side of a rule. The editor offers it after a number. On the **DO** side, the editor reports it as a problem: to keep the result in a true/false variable, use the comparison as a rule's WHEN side and set the variable on the DO side, as in the example below.

## Data Types

| Left                 | Right                | Returns                                                                       |
| -------------------- | -------------------- | ----------------------------------------------------------------------------- |
| Number               | Number               | True when the left number is less than the right number.                      |
| Number               | Text or true/false   | The right value is converted to a number first. 9 less than `"10"` returns true. |
| Text or true/false   | Number               | The left value is converted to a number first.                                |
| Any other pair       |                      | The editor reports a problem: for example, two text values, or two true/false values. Text is not compared in alphabetical order. |

As a number, true is 1 and false is 0. Text is converted to the number it starts with, and text that does not start with a number is converted to 0. `concept:data-types` lists every conversion.

## Behavior

- If either value is **nothing**, which means there is no value at all, less than returns false. `concept:nothing` has the details.
- Less than is applied after arithmetic and before `tile:tile.op->eq`, `tile:tile.op->ne`, `tile:tile.op->and` and `tile:tile.op->or`: `score` plus `bonus` less than 10 compares the sum with 10, and `lives` less than 1 OR `time` less than 1 is read as two comparisons joined by OR. `concept:operators` has the order of all operators.
- `tile:tile.op->not` placed in front of a comparison applies to the value right after it, not to the comparison: NOT `score` less than 3 is read as (NOT `score`) less than 3. To reverse the comparison, use `tile:tile.op->ge` instead, or write NOT ( `score` less than 3 ).

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xHealth000000001",
        "tile.op->lt",
        "tile.literal->number:<number>->20"
      ],
      "do": [
        "tile.var->xLow000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When health is less than 20, sets low to true."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->xLow000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->false"
      ],
      "children": [],
      "comment": "Otherwise, sets low to false."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xHealth000000001",
      "varName": "health",
      "varType": "number:<number>",
      "uniqueId": "xHealth000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLow000000000001",
      "varName": "low",
      "varType": "boolean:<boolean>",
      "uniqueId": "xLow000000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->20",
      "valueType": "number:<number>",
      "value": 20,
      "valueLabel": "20",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.op->le`
`tile:tile.op->gt`
`tile:tile.op->ge`
`tile:tile.op->eq`
`concept:operators`
`concept:trigger-modes`
