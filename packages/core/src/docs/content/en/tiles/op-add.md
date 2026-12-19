```brain noframe do
{ "tile": "${tileId}" }
```

# Plus

Returns the sum of the number on its left and the number on its right. With text on its left, it returns one text value instead: the text on its left followed by the value on its right, written as text.

---

Place `tile:tile.op->add` between two values, on either side of a rule. The editor offers it after a number or text.

## Data Types

| Left                          | Right                         | Returns                                                                                                    |
| ----------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Number                        | Number                        | A number: the sum of the two.                                                                              |
| Text                          | Text                          | Text: the left text followed directly by the right text, with no space added between them.                |
| Text                          | Number or true/false          | Text: the right value is converted to text first. `"Level "` plus 2 returns `"Level 2"`.                   |
| Number                        | Text or true/false            | A number: the right value is converted to a number first. 7 plus `"3"` returns 10.                        |
| True/false                    | Number                        | A number: true is converted to 1 and false to 0 first. True plus 5 returns 6.                              |
| True/false                    | Text                          | Text: true is converted to `"true"` and false to `"false"` first. True plus `"!"` returns `"true!"`.        |
| True/false                    | True/false                    | The editor reports a problem.                                                                              |

The value on the left decides what plus returns, so the order of the two values matters:
`"Score: "` plus 7 returns `"Score: 7"`, but 7 plus `"Score: "` returns 7, because text that
does not start with a number is converted to 0. Text that starts with a number is converted to
that number: 7 plus `"3 apples"` returns 10. `concept:data-types` lists every conversion.

## Behavior

- If either value is **nothing**, which means there is no value at all, plus returns nothing. A
  variable that holds nothing makes the result nothing on every frame until it is assigned a value.
  `concept:nothing` has the details.
- Placing the `tile:tile.literal->nil:<nil>->nil` tile itself on either side of plus is reported by
  the editor as a problem.
- A number with a fractional part is held to a limited precision, so 0.1 plus 0.2 can return a
  number a tiny amount above 0.3.
- If the result is not a number, which can happen only with numbers so large that they count as
  infinite, plus returns nothing.
- Plus is applied after `tile:tile.op->mul`, `tile:tile.op->div` and `tile:tile.op->mod`, and
  before comparisons. Plus and `tile:tile.op->sub` are applied from left to right: `"Level "`
  plus 1 plus 2 returns `"Level 12"`, and 1 plus 2 plus `"Level "` returns 3. `concept:operators`
  has the order of all operators.

## Examples

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xScore0000000001",
        "tile.op->add",
        "tile.var->xBonus0000000001",
        "tile.op->ge",
        "tile.literal->number:<number>->100"
      ],
      "do": [
        "tile.var->xWon000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When score plus bonus is 100 or more, sets won to true."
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
      "tileId": "tile.var->xBonus0000000001",
      "varName": "bonus",
      "varType": "number:<number>",
      "uniqueId": "xBonus0000000001"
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
      "tileId": "tile.literal->number:<number>->100",
      "valueType": "number:<number>",
      "value": 100,
      "valueLabel": "100",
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
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->xLabel0000000001",
        "tile.op->assign",
        "tile.literal->string:<string>->Level ",
        "tile.op->add",
        "tile.var->xLevel0000000001"
      ],
      "children": [],
      "comment": "When the page is entered, sets label to the text Level followed by the number in level, such as Level 2."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLabel0000000001",
      "varName": "label",
      "varType": "string:<string>",
      "uniqueId": "xLabel0000000001"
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
      "tileId": "tile.literal->string:<string>->Level ",
      "valueType": "string:<string>",
      "value": "Level ",
      "valueLabel": "Level ",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.op->sub`
`tile:tile.op->mul`
`tile:tile.op->assign`
`concept:operators`
`concept:data-types`
