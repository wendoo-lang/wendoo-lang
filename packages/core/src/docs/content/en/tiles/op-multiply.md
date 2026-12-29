```brain noframe do
{ "tile": "${tileId}" }
```

# Multiplied By

Returns the number on its left multiplied by the number on its right.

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

## Good to Know

- Multiplication comes before addition and subtraction: 2 plus 3 multiplied by 4 returns 14. To add first, use parentheses: ( 2 plus 3 ) multiplied by 4 returns 20.

## See Also

`tile:tile.op->div`
`tile:tile.cf->open-paren`
`concept:operators`
