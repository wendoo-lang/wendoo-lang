# Operators

An operator works on the values beside it, such as `score` plus `bonus`. Operators do math, compare values, combine conditions and set variables.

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

## The Operators

| Group | Tiles | Result |
| --- | --- | --- |
| Arithmetic | `tile:tile.op->add` `tile:tile.op->sub` `tile:tile.op->mul` `tile:tile.op->div` `tile:tile.op->mod` `tile:tile.op->neg` | A number. Plus also joins text. |
| Comparison | `tile:tile.op->eq` `tile:tile.op->ne` `tile:tile.op->lt` `tile:tile.op->le` `tile:tile.op->gt` `tile:tile.op->ge` | True or false |
| Logic | `tile:tile.op->and` `tile:tile.op->or` `tile:tile.op->not` | True or false |
| Assignment | `tile:tile.op->assign` | Sets a variable to a value |

Comparisons go on the **WHEN** side, and `tile:tile.op->assign` goes on the **DO** side.

## Which One Goes First

As in ordinary math, multiplying and dividing come before adding and subtracting. Comparisons come after the arithmetic, then `tile:tile.op->and`, then `tile:tile.op->or`. In the example above, `score` and `bonus` are added before the result is compared with 100.

Use parentheses to change the order:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->xTotal0000000001",
        "tile.op->assign",
        "tile.cf->open-paren",
        "tile.var->xPrice0000000001",
        "tile.op->add",
        "tile.var->xTax000000000001",
        "tile.cf->close-paren",
        "tile.op->mul",
        "tile.var->xCount0000000001"
      ],
      "children": [],
      "comment": "When the page is entered, sets total to price plus tax, multiplied by count."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xTotal0000000001",
      "varName": "total",
      "varType": "number:<number>",
      "uniqueId": "xTotal0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xPrice0000000001",
      "varName": "price",
      "varType": "number:<number>",
      "uniqueId": "xPrice0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xTax000000000001",
      "varName": "tax",
      "varType": "number:<number>",
      "uniqueId": "xTax000000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCount0000000001",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "xCount0000000001"
    }
  ]
}
```

Without the parentheses, only `tax` would be multiplied by `count`.

`tile:tile.op->not` applies only to the value right after it. To reverse a whole comparison, put the comparison in parentheses.

## Mixing Types

When the two values have different types, the one on the right is usually converted to the type of the one on the left. So the order matters: `"Score: "` plus 7 returns `"Score: 7"`, but 7 plus `"Score: "` returns 7.

## See Also

`tile:tile.cf->open-paren`
`concept:data-types`
`concept:nothing`

```assistant
- Operators are applied in this order, first to last: NOT and negative; multiplied by, divided by, modulo; plus, minus; less than, less than or equal to, greater than, greater than or equal to; equal to, not equal to; AND; OR; gets. Operators of one level apply left to right, except gets, which applies right to left: score gets bonus gets 0 sets bonus to 0, then score to 0. Parentheses group the tiles between them into one value, evaluated first.
- NOT and negative apply to the one value directly after them: NOT score less than 3 is ( NOT score ) less than 3, which is true for every score. Write NOT ( score less than 3 ), or score greater than or equal to 3.
- A field read from a value, and a shaper placed directly after a value, apply to that value before any operator.
- A comparison goes on a WHEN side only, and gets on a DO side only. To keep a comparison's result in a Boolean variable, a rule with the comparison as its WHEN side sets the variable true, and an otherwise rule below it sets it false.
- With two values of types the operator does not take as they are, the value on the right is converted to the type of the value on the left; failing that, the left to the type of the right; failing that, it is a problem. So the order changes the result: "Score: " plus 7 is "Score: 7"; 7 plus "Score: " is 7, since a string that does not start with a number becomes 0; "07" equal to 7 is false; 7 equal to "07" is true.
- Arithmetic takes numbers, and plus also joins two strings. true plus true is a problem, and so are two strings with less than.
- Nothing: arithmetic returns nothing when either value is nothing, and divided by and modulo return nothing when the number on the right is 0. Every comparison with nothing is false, not equal to included, even when both are nothing; to test for nothing, compare with the nil tile: ratio equal to nil. AND and OR count nothing as false and return nothing when it decides the result. NOT of nothing is true. The nil tile itself beside arithmetic, AND or OR is a problem.
```
