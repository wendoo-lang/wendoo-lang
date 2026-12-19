```brain noframe do
{ "tiles": ["tile.cf->open-paren", "tile.cf->close-paren"] }
```

# Parentheses

Group the tiles between an opening parenthesis and the closing parenthesis after it into one value, which is evaluated before the operators outside the parentheses are applied.

---

Place `tile:tile.cf->open-paren` where a value starts, on either side of a rule, then the tiles of the value, then `tile:tile.cf->close-paren`. The editor offers `tile:tile.cf->open-paren` wherever a value can start, and `tile:tile.cf->close-paren` after a complete value inside an opening parenthesis that is not yet closed.

## What They Do

Operators are applied in a fixed order, not simply from left to right: multiplication before addition, for example. `concept:operators` lists the order. Parentheses change it: the operators inside them are applied first, and the parentheses then stand for the result as one value.

- 2 plus 3 multiplied by 4 returns 14, but ( 2 plus 3 ) multiplied by 4 returns 20.
- Negative ( 2 plus 3 ) returns -5, while negative 2 plus 3 returns 1.
- NOT ( `score` less than 3 ) reverses the comparison, while NOT `score` less than 3 applies NOT to `score` alone.
- ( `step` plus 1 ) modulo 4 takes the remainder of the sum, while `step` plus 1 modulo 4 adds 1 modulo 4 to `step`.
- A shaper placed after the closing parenthesis applies to the whole value inside: ( `noise` greater than 50 ) `tile:tile.shaper->count` counts the times the comparison turns from false to true. `concept:shapers` has the details.

Inside the parentheses, the order of operators applies again. Parentheses can be placed inside other parentheses: ( ( 1 plus 2 ) multiplied by ( 3 plus 4 ) ) returns 21. Parentheses around a single value change nothing about it.

## Problems

The editor reports a problem:

- for an opening parenthesis with no closing parenthesis after it;
- for a closing parenthesis with no opening parenthesis before it;
- for a pair with no tiles between them.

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
        "tile.var->xAverage00000001",
        "tile.op->assign",
        "tile.cf->open-paren",
        "tile.var->xFirst0000000001",
        "tile.op->add",
        "tile.var->xSecond000000001",
        "tile.cf->close-paren",
        "tile.op->div",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "When the page is entered, sets average to first plus second, divided by 2."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAverage00000001",
      "varName": "average",
      "varType": "number:<number>",
      "uniqueId": "xAverage00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFirst0000000001",
      "varName": "first",
      "varType": "number:<number>",
      "uniqueId": "xFirst0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xSecond000000001",
      "varName": "second",
      "varType": "number:<number>",
      "uniqueId": "xSecond000000001"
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

Without the parentheses, the rule would set `average` to `first` plus half of `second`.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.op->not",
        "tile.cf->open-paren",
        "tile.var->xPaused000000001",
        "tile.op->or",
        "tile.var->xOver00000000001",
        "tile.cf->close-paren"
      ],
      "do": [
        "tile.var->xCount0000000001",
        "tile.op->assign",
        "tile.var->xCount0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On every frame where neither paused nor over is true, adds 1 to count."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xPaused000000001",
      "varName": "paused",
      "varType": "boolean:<boolean>",
      "uniqueId": "xPaused000000001"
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
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCount0000000001",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "xCount0000000001"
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

Without the parentheses, NOT would apply to `paused` alone, and the rule would fire whenever `paused` is false or `over` is true.

## See Also

`concept:operators`
`tile:tile.op->not`
`tile:tile.op->neg`
`concept:shapers`
