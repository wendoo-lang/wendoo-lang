```brain noframe do
{ "tile": "${tileId}" }
```

# Not

Returns true when the value after it is false, and false when it is true. It applies to the one value directly after it.

---

Place `tile:tile.op->not` directly in front of a value, on either side of a rule. The editor offers it where a value starts and a true/false value fits, such as at the start of a side, after `tile:tile.op->and` or `tile:tile.op->or`, and after `tile:tile.op->assign` for a true/false variable.

## Data Types

| Value                | Returns                                                                       |
| -------------------- | ----------------------------------------------------------------------------- |
| True/false           | The opposite: false for true, and true for false.                             |
| Number               | The number is converted to true or false first, so NOT 0 returns true and NOT any other number returns false. |
| Text                 | The text is converted to true or false first, so NOT on empty text returns true and NOT on any other text returns false. |

A value of a type an app adds is converted where the app provides a conversion; where it does not, the editor reports a problem. `concept:data-types` lists every conversion.

## Behavior

- NOT on a value that is **nothing**, which means there is no value at all, returns true. So when `ready` holds nothing, NOT `ready` is true, while `ready` equal to false is false. `concept:nothing` has the details.
- **NOT applies to the one value directly after it, before any other operator.** NOT placed in front of a comparison does not reverse the comparison: NOT `score` less than 3 is read as (NOT `score`) less than 3. When `score` is 5, NOT `score` returns false, false counts as 0 in the comparison, and 0 is less than 3, so the whole condition is true. To reverse a comparison, put it in parentheses after NOT, as in NOT ( `score` less than 3 ), or use the opposite comparison, `score` greater than or equal to 3.
- In the same way, NOT `paused` AND `ready` is read as (NOT `paused`) AND `ready`. To reverse a whole condition joined by AND or OR, put it in parentheses after NOT.
- NOT can follow another NOT: NOT NOT true returns true.
- `tile:tile.shaper->invert`, placed at the end of the WHEN side, is another way to reverse a condition: the rule then fires on the frames where the whole WHEN side is false. `concept:shapers` has the details, and `concept:operators` has the order of all operators.

## Example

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

## See Also

`tile:tile.op->and`
`tile:tile.op->or`
`tile:tile.shaper->invert`
`tile:tile.cf->open-paren`
`concept:operators`
