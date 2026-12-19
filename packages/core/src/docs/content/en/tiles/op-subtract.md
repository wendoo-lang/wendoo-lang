```brain noframe do
{ "tile": "${tileId}" }
```

# Minus

Returns the number on its left minus the number on its right.

---

Place `tile:tile.op->sub` between two values, on either side of a rule. The editor offers it after a number. To reverse the sign of a single value, use `tile:tile.op->neg` instead.

## Data Types

| Left                 | Right                | Returns                                                                       |
| -------------------- | -------------------- | ----------------------------------------------------------------------------- |
| Number               | Number               | A number: the left number minus the right number.                             |
| Number               | Text or true/false   | A number: the right value is converted to a number first.                     |
| Text or true/false   | Number               | A number: the left value is converted to a number first. `"10"` minus 3 returns 7. |
| Any other pair       |                      | The editor reports a problem: for example, two text values, or two true/false values. |

As a number, true is 1 and false is 0. Text is converted to the number it starts with, and text that does not start with a number is converted to 0. `concept:data-types` lists every conversion.

## Behavior

- If either value is **nothing**, which means there is no value at all, minus returns nothing. `concept:nothing` has the details.
- If the result is not a number, which can happen only with numbers so large that they count as infinite, minus returns nothing.
- Minus is applied after `tile:tile.op->mul`, `tile:tile.op->div` and `tile:tile.op->mod`, and before comparisons. Minus and `tile:tile.op->add` are applied from left to right: 10 minus 4 minus 3 returns 3. `concept:operators` has the order of all operators.

## Examples

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.timeout"
      ],
      "do": [
        "tile.var->ibWFtpaeKzpyyB6b",
        "tile.op->assign",
        "tile.var->ibWFtpaeKzpyyB6b",
        "tile.op->sub",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Once per second, subtracts 1 from countdown."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->ibWFtpaeKzpyyB6b",
      "varName": "countdown",
      "varType": "number:<number>",
      "uniqueId": "ibWFtpaeKzpyyB6b"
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

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xGoal00000000001",
        "tile.op->sub",
        "tile.var->xScore0000000001",
        "tile.op->le",
        "tile.literal->number:<number>->5"
      ],
      "do": [
        "tile.var->xClose0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When score is 5 or less away from goal, sets close to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xGoal00000000001",
      "varName": "goal",
      "varType": "number:<number>",
      "uniqueId": "xGoal00000000001"
    },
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
      "tileId": "tile.var->xClose0000000001",
      "varName": "close",
      "varType": "boolean:<boolean>",
      "uniqueId": "xClose0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->5",
      "valueType": "number:<number>",
      "value": 5,
      "valueLabel": "5",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.op->add`
`tile:tile.op->neg`
`tile:tile.op->mul`
`concept:operators`
