```brain noframe when
{
  "tileId": "tile.op->ne",
  "catalog": []
}
```

# Not Equal To

Returns true when the value on its left is different from the value on its right, and false otherwise. Between a number, a true/false value or text and the nil tile, it returns false when that value is nothing, and true otherwise.

---

Place `tile:tile.op->ne` between two values on the **WHEN** side of a rule. The editor offers it after a number, a true/false value, text, or the `tile:tile.literal->nil:<nil>->nil` tile. On the **DO** side, the editor reports it as a problem: to keep the result in a true/false variable, use the comparison as a rule's WHEN side and set the variable on the DO side, as the example on `tile:tile.op->lt` shows.

## Data Types

| Left                 | Right                | Returns                                                                                   |
| -------------------- | -------------------- | ----------------------------------------------------------------------------------------- |
| Number               | Number               | True when the two numbers are different.                                                  |
| True/false           | True/false           | True when one is true and the other is false.                                             |
| Text                 | Text                 | True when the two texts differ in any character. Uppercase and lowercase letters are different characters, and spaces count: `"Yes"` is not equal to `"yes"`. |
| Number, true/false or text | `tile:tile.literal->nil:<nil>->nil` | False when the value on the left is nothing, and true otherwise.      |
| `tile:tile.literal->nil:<nil>->nil` | Number, true/false or text | False when the value on the right is nothing, and true otherwise.     |
| `tile:tile.literal->nil:<nil>->nil` | `tile:tile.literal->nil:<nil>->nil` | False.                                                          |

When the two values are of different data types, the value on the right is converted to the type of the value on the left, and the two are compared as that type: `"07"` not equal to 7 returns true, because 7 is converted to `"7"`, while 7 not equal to `"07"` returns false, because `"07"` is converted to the number 7. `tile:tile.op->eq` has more examples, and `concept:data-types` lists every conversion.

An enum value (one of a fixed set of options) of a type an app adds is not equal to another value of the same type when they are different options. An app can let not equal to compare other types it adds as well; where it does not, comparing them is reported by the editor as a problem.

## Behavior

- If either value is **nothing**, which means there is no value at all, not equal to returns false, whatever the other value is. So not equal to is not always the opposite of `tile:tile.op->eq`: when `count` holds nothing, `count` equal to 1 and `count` not equal to 1 both return false. To test whether a variable holds a value, compare it with the `tile:tile.literal->nil:<nil>->nil` tile: `count` not equal to nil returns false exactly when `count` holds nothing. `concept:nothing` has the details.
- Not equal to is applied after arithmetic and after `tile:tile.op->lt`, `tile:tile.op->le`, `tile:tile.op->gt` and `tile:tile.op->ge`, and before `tile:tile.op->and` and `tile:tile.op->or`. `concept:operators` has the order of all operators.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xLevel0000000001",
        "tile.op->ne",
        "tile.var->xShown0000000001"
      ],
      "do": [
        "tile.var->xShown0000000001",
        "tile.op->assign",
        "tile.var->xLevel0000000001"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.var->xChanges00000001",
            "tile.op->assign",
            "tile.var->xChanges00000001",
            "tile.op->add",
            "tile.literal->number:<number>->1"
          ],
          "children": [],
          "comment": "Adds 1 to changes."
        }
      ],
      "comment": "When level is different from shown, sets shown to level."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLevel0000000001",
      "varName": "level",
      "varType": "number:<number>",
      "uniqueId": "xLevel0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xShown0000000001",
      "varName": "shown",
      "varType": "number:<number>",
      "uniqueId": "xShown0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xChanges00000001",
      "varName": "changes",
      "varType": "number:<number>",
      "uniqueId": "xChanges00000001"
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

`tile:tile.op->eq`
`tile:tile.op->not`
`tile:tile.literal->nil:<nil>->nil`
`concept:operators`
`concept:nothing`
