```brain noframe when
{
  "tileId": "tile.op->eq",
  "catalog": []
}
```

# Equal To

Returns true when the value on its left is equal to the value on its right, and false otherwise. Between a number, a true/false value or text and the nil tile, it returns true when that value is nothing.

---

Place `tile:tile.op->eq` between two values on the **WHEN** side of a rule. The editor offers it after a number, a true/false value, text, or the `tile:tile.literal->nil:<nil>->nil` tile. On the **DO** side, the editor reports it as a problem: to keep the result in a true/false variable, use the comparison as a rule's WHEN side and set the variable on the DO side, as the example on `tile:tile.op->lt` shows.

## Data Types

| Left                 | Right                | Returns                                                                                   |
| -------------------- | -------------------- | ----------------------------------------------------------------------------------------- |
| Number               | Number               | True when the two numbers are the same.                                                   |
| True/false           | True/false           | True when both are true or both are false.                                                |
| Text                 | Text                 | True when the two texts have the same characters in the same order. Uppercase and lowercase letters are different characters, and spaces count: `"Yes"` is not equal to `"yes"`. |
| Number, true/false or text | `tile:tile.literal->nil:<nil>->nil` | True when the value on the left is nothing.                          |
| `tile:tile.literal->nil:<nil>->nil` | Number, true/false or text | True when the value on the right is nothing.                          |
| `tile:tile.literal->nil:<nil>->nil` | `tile:tile.literal->nil:<nil>->nil` | True.                                                           |

When the two values are of different data types, the value on the right is converted to the type of the value on the left, and the two are compared as that type. So the order of the two values can change the result:

- `"7"` equal to 7 returns true: 7 is converted to `"7"`.
- `"07"` equal to 7 returns false: 7 is converted to `"7"`, which is not the same text as `"07"`.
- 7 equal to `"07"` returns true: `"07"` is converted to the number 7.
- 5 equal to true returns false: true is converted to 1. True equal to 5 returns true: 5 is converted to true.

`concept:data-types` lists every conversion.

An enum value (one of a fixed set of options) of a type an app adds is equal to another value of the same type when they are the same option. An app can let equal to compare other types it adds as well; where it does not, comparing them is reported by the editor as a problem.

## Behavior

- If either value is **nothing**, which means there is no value at all, equal to returns false, even when both values are nothing. To test whether a value is nothing, compare it with the `tile:tile.literal->nil:<nil>->nil` tile: `ratio` equal to nil returns true exactly when `ratio` is nothing. `concept:nothing` has the details.
- A number with a fractional part is held to a limited precision, so a result such as 0.1 plus 0.2 can be a tiny amount away from 0.3, and then 0.1 plus 0.2 equal to 0.3 returns false. To compare such numbers, use `tile:tile.op->le` or `tile:tile.op->ge` instead.
- Equal to is applied after arithmetic and after `tile:tile.op->lt`, `tile:tile.op->le`, `tile:tile.op->gt` and `tile:tile.op->ge`, and before `tile:tile.op->and` and `tile:tile.op->or`: `count` modulo 2 equal to 0 compares the remainder with 0. `concept:operators` has the order of all operators.

## Examples

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xLives0000000001",
        "tile.op->eq",
        "tile.literal->number:<number>->0"
      ],
      "do": [
        "tile.var->xOver00000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When lives is 0, sets over to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLives0000000001",
      "varName": "lives",
      "varType": "number:<number>",
      "uniqueId": "xLives0000000001"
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

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xAnswer000000001",
        "tile.op->eq",
        "tile.literal->string:<string>->yes"
      ],
      "do": [
        "tile.var->xAgreed000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When answer is the text yes, sets agreed to true. Yes with a capital Y does not count."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAnswer000000001",
      "varName": "answer",
      "varType": "string:<string>",
      "uniqueId": "xAnswer000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAgreed000000001",
      "varName": "agreed",
      "varType": "boolean:<boolean>",
      "uniqueId": "xAgreed000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->yes",
      "valueType": "string:<string>",
      "value": "yes",
      "valueLabel": "yes",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.op->ne`
`tile:tile.op->lt`
`tile:tile.op->gt`
`tile:tile.literal->nil:<nil>->nil`
`concept:operators`
`concept:nothing`
