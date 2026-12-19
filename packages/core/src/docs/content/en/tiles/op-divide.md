```brain noframe do
{ "tile": "${tileId}" }
```

# Divided By

Returns the number on its left divided by the number on its right, or nothing when the number on its right is 0.

---

Place `tile:tile.op->div` between two values, on either side of a rule. The editor offers it after a number.

## Data Types

| Left                 | Right                | Returns                                                                       |
| -------------------- | -------------------- | ----------------------------------------------------------------------------- |
| Number               | Number               | A number: the left number divided by the right number.                        |
| Number               | Text or true/false   | A number: the right value is converted to a number first.                     |
| Text or true/false   | Number               | A number: the left value is converted to a number first. `"9"` divided by 3 returns 3. |
| Any other pair       |                      | The editor reports a problem: for example, two text values, or two true/false values. |

As a number, true is 1 and false is 0. Text is converted to the number it starts with, and text that does not start with a number is converted to 0. `concept:data-types` lists every conversion.

## Behavior

- The result keeps its fractional part: 9 divided by 2 returns 4.5. `tile:tile.op->mod` returns the remainder of a division instead.
- **Dividing by 0 returns nothing**, which means there is no value at all. A WHEN side whose value is nothing does not fire, a variable assigned the result holds nothing, and a tile that has the result as a parameter does not run. `concept:nothing` shows how to test a result for nothing.
- If either value is nothing, divided by returns nothing.
- If the result is not a number, which can happen only with numbers so large that they count as infinite, divided by returns nothing.
- Divided by is applied before `tile:tile.op->add` and `tile:tile.op->sub`. Divided by, `tile:tile.op->mul` and `tile:tile.op->mod` are applied from left to right: 12 divided by 3 divided by 2 returns 2. `concept:operators` has the order of all operators.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xAverage00000001",
        "tile.op->assign",
        "tile.var->xTotal0000000001",
        "tile.op->div",
        "tile.var->xCount0000000001"
      ],
      "children": [],
      "comment": "On every frame, sets average to total divided by count. While count is 0, average holds nothing."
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
      "tileId": "tile.var->xTotal0000000001",
      "varName": "total",
      "varType": "number:<number>",
      "uniqueId": "xTotal0000000001"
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

## See Also

`tile:tile.op->mod`
`tile:tile.op->mul`
`tile:tile.literal->nil:<nil>->nil`
`concept:nothing`
`concept:operators`
