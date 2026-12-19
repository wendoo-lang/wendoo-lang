```brain noframe do
{ "tile": "${tileId}" }
```

# Negative

Returns the number after it with its sign reversed: a positive number becomes negative, a negative number becomes positive, and 0 stays 0.

---

Place `tile:tile.op->neg` directly in front of a value, on either side of a rule. The editor offers it where a value starts and a number fits, such as at the start of a side, after `tile:tile.op->assign` for a number variable, and after an operator whose value on the left is a number.

## Data Types

| Value                | Returns                                                                             |
| -------------------- | ----------------------------------------------------------------------------------- |
| Number               | A number: the same number with its sign reversed.                                   |
| True/false           | A number: true is converted to 1 first, so negative true returns -1. Negative false returns 0. |
| Text                 | A number: the text is converted to a number first, so negative `"5"` returns -5. Text that does not start with a number is converted to 0. |

`concept:data-types` lists every conversion.

## Behavior

- If the value is **nothing**, which means there is no value at all, negative returns nothing. `concept:nothing` has the details.
- Negative applies to the one value directly after it, before any other operator: negative 2 plus 3 is read as (negative 2) plus 3, and returns 1. To reverse the sign of a sum, put the sum in parentheses: negative ( 2 plus 3 ) returns -5.
- It can follow another operator: 2 multiplied by negative 3 returns -6, and 3 minus negative 3 returns 6. Negative negative 3 returns 3.
- To subtract one value from another, use `tile:tile.op->sub`. `concept:operators` has the order of all operators.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xBounced00000001",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xSpeed0000000001",
        "tile.op->assign",
        "tile.op->neg",
        "tile.var->xSpeed0000000001"
      ],
      "children": [],
      "comment": "Each time bounced becomes true, reverses the sign of speed, so 4 becomes -4 and -4 becomes 4."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xBounced00000001",
      "varName": "bounced",
      "varType": "boolean:<boolean>",
      "uniqueId": "xBounced00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xSpeed0000000001",
      "varName": "speed",
      "varType": "number:<number>",
      "uniqueId": "xSpeed0000000001"
    }
  ]
}
```

## See Also

`tile:tile.op->sub`
`tile:tile.cf->open-paren`
`concept:operators`
