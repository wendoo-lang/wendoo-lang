```brain noframe do
{ "tile": "${tileId}" }
```

# Modulo

Returns the remainder left when the number on its left is divided by the number on its right, or nothing when the number on its right is 0.

---

Place `tile:tile.op->mod` between two values, on either side of a rule. The editor offers it after a number.

## Data Types

| Left                 | Right                | Returns                                                                       |
| -------------------- | -------------------- | ----------------------------------------------------------------------------- |
| Number               | Number               | A number: the remainder of the left number divided by the right number.       |
| Number               | Text or true/false   | A number: the right value is converted to a number first.                     |
| Text or true/false   | Number               | A number: the left value is converted to a number first.                      |
| Any other pair       |                      | The editor reports a problem: for example, two text values, or two true/false values. |

As a number, true is 1 and false is 0. Text is converted to the number it starts with, and text that does not start with a number is converted to 0. `concept:data-types` lists every conversion.

## Behavior

- 7 modulo 3 returns 1, because 3 goes into 7 twice with 1 left over.
- The remainder has the sign of the number on the left: -7 modulo 3 returns -1, and 7 modulo -3 returns 1.
- Numbers with a fractional part work the same way: 7.5 modulo 2 returns 1.5.
- A whole number modulo 2 returns 0 when the number is even, and 1 or -1 when it is odd.
- **Modulo 0 returns nothing**, which means there is no value at all. If either value is nothing, modulo returns nothing as well. `concept:nothing` has the details.
- Modulo is applied before `tile:tile.op->add` and `tile:tile.op->sub`, so `step` plus 1 modulo 4 is read as `step` plus (1 modulo 4). To take the remainder of a sum, put the sum in parentheses: ( `step` plus 1 ) modulo 4. Modulo, `tile:tile.op->mul` and `tile:tile.op->div` are applied from left to right. `concept:operators` has the order of all operators.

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
        "tile.var->xStep00000000001",
        "tile.op->assign",
        "tile.cf->open-paren",
        "tile.var->xStep00000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1",
        "tile.cf->close-paren",
        "tile.op->mod",
        "tile.literal->number:<number>->4"
      ],
      "children": [],
      "comment": "Once per second, moves step to the next of 0, 1, 2 and 3, and from 3 back to 0."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xStep00000000001",
      "varName": "step",
      "varType": "number:<number>",
      "uniqueId": "xStep00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->4",
      "valueType": "number:<number>",
      "value": 4,
      "valueLabel": "4",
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
        "tile.var->xCount0000000001",
        "tile.op->mod",
        "tile.literal->number:<number>->2",
        "tile.op->eq",
        "tile.literal->number:<number>->0"
      ],
      "do": [
        "tile.var->xEven00000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When count is an even number, sets even to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCount0000000001",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "xCount0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xEven00000000001",
      "varName": "even",
      "varType": "boolean:<boolean>",
      "uniqueId": "xEven00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->2",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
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

`tile:tile.op->div`
`tile:tile.op->eq`
`tile:tile.cf->open-paren`
`concept:operators`
