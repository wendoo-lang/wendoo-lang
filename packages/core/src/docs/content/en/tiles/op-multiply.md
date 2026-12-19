```brain noframe do
{ "tile": "${tileId}" }
```

# Multiplied By

Returns the number on its left multiplied by the number on its right.

---

Place `tile:tile.op->mul` between two values, on either side of a rule. The editor offers it after a number.

## Data Types

| Left                 | Right                | Returns                                                                       |
| -------------------- | -------------------- | ----------------------------------------------------------------------------- |
| Number               | Number               | A number: the left number multiplied by the right number.                     |
| Number               | Text or true/false   | A number: the right value is converted to a number first. 3 multiplied by true returns 3. |
| Text or true/false   | Number               | A number: the left value is converted to a number first. `"4"` multiplied by 2 returns 8. |
| Any other pair       |                      | The editor reports a problem: for example, two text values, or two true/false values. |

As a number, true is 1 and false is 0. Text is converted to the number it starts with, and text that does not start with a number is converted to 0. `concept:data-types` lists every conversion.

## Behavior

- If either value is **nothing**, which means there is no value at all, multiplied by returns nothing. `concept:nothing` has the details.
- If the result is not a number, which can happen only with numbers so large that they count as infinite, multiplied by returns nothing: such a number multiplied by 0, for example.
- Multiplied by is applied before `tile:tile.op->add` and `tile:tile.op->sub`: 2 plus 3 multiplied by 4 returns 14. To add first, put the addition in parentheses: ( 2 plus 3 ) multiplied by 4 returns 20. Multiplied by, `tile:tile.op->div` and `tile:tile.op->mod` are applied from left to right: 8 divided by 2 multiplied by 2 returns 8. `concept:operators` has the order of all operators.

## Examples

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->HXS9uhIksRLn1oVJ",
        "tile.op->assign",
        "tile.var->8xv0yZonz4xjIPqd",
        "tile.op->mul",
        "tile.var->oQ7jcLxIYNZb7gds"
      ],
      "children": [],
      "comment": "When the page is entered, sets area to width multiplied by height."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->HXS9uhIksRLn1oVJ",
      "varName": "area",
      "varType": "number:<number>",
      "uniqueId": "HXS9uhIksRLn1oVJ"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->8xv0yZonz4xjIPqd",
      "varName": "width",
      "varType": "number:<number>",
      "uniqueId": "8xv0yZonz4xjIPqd"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->oQ7jcLxIYNZb7gds",
      "varName": "height",
      "varType": "number:<number>",
      "uniqueId": "oQ7jcLxIYNZb7gds"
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
        "tile.var->xbeDmRdQEEpRPi3R",
        "tile.op->gt",
        "tile.var->JiGocXttZY4hfwNQ",
        "tile.op->mul",
        "tile.literal->number:<number>->2"
      ],
      "do": [
        "tile.var->wmkXhqjQRJqAAxhx",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When score is more than twice target, sets doubled to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xbeDmRdQEEpRPi3R",
      "varName": "score",
      "varType": "number:<number>",
      "uniqueId": "xbeDmRdQEEpRPi3R"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->JiGocXttZY4hfwNQ",
      "varName": "target",
      "varType": "number:<number>",
      "uniqueId": "JiGocXttZY4hfwNQ"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->wmkXhqjQRJqAAxhx",
      "varName": "doubled",
      "varType": "boolean:<boolean>",
      "uniqueId": "wmkXhqjQRJqAAxhx"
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

`tile:tile.op->div`
`tile:tile.op->add`
`tile:tile.op->sub`
`tile:tile.cf->open-paren`
`concept:operators`
