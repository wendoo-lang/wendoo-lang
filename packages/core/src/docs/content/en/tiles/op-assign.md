```brain noframe do
{ "tile": "${tileId}" }
```

# Gets

Sets the variable on its left to the value on its right, converted to the variable's data type. It can also set a field of a value.

---

Place a variable first, then `tile:tile.op->assign`, then the value to store, on the **DO** side of a rule: "`score` gets 0". The editor offers it after a variable at the start of the DO side, and after a variable placed directly after another `tile:tile.op->assign`. On the **WHEN** side, the editor reports it as a problem.

## What Goes on the Left

- **A variable.** `concept:variables` describes variables.
- **A field of a value**, for a type an app adds whose values have fields that can be set, such as the x field of a position. A field that can only be read is reported by the editor as a problem. Setting a field of a value that is **nothing**, which means there is no value at all, has no effect.

Anything else on the left, such as a number or a sum, is reported by the editor as a problem.

## What Goes on the Right

Any value. A value of another data type is converted to the variable's type first:

| Variable type | Value      | Stored                                                                  |
| ------------- | ---------- | ----------------------------------------------------------------------- |
| Number        | Text       | The number the text starts with: `"7"` stores 7. Text that does not start with a number stores 0. |
| Number        | True/false | 1 for true, 0 for false.                                                |
| True/false    | Number     | False for 0, true for any other number.                                 |
| True/false    | Text       | False for empty text, true for any other text.                          |
| Text          | Number     | The number written out: 7 stores `"7"`.                                 |
| Text          | True/false | `"true"` or `"false"`.                                                  |

`concept:data-types` lists every conversion, those for types an app adds included. Where no conversion exists, the editor reports a problem.

Gets is applied last, after every other operator, so the whole value on its right is evaluated first: `total` gets 2 plus 3 sets `total` to 5. `concept:operators` has the order of all operators.

## Behavior

- Gets sets the variable each time the rule fires. The variable keeps the value from one frame to the next until a rule sets it again, and a rule lower on the page reads the new value on the same frame. `concept:rule-evaluation` has the details.
- **A value that is nothing.** If the value on the right is nothing, or is the `tile:tile.literal->nil:<nil>->nil` tile, the variable holds nothing from then on, until it is assigned a value. It does not go back to its starting value. `concept:nothing` has the details.
- **Gets returns the value it stores**, which another gets can use. Gets is applied from right to left, so `score` gets `bonus` gets 0 is read as `score` gets (`bonus` gets 0): it sets `bonus` to 0, then sets `score` to 0.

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
        "tile.var->xScore0000000001",
        "tile.op->assign",
        "tile.var->xBonus0000000001",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": [],
      "comment": "When the page is entered, sets both score and bonus to 0."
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
        "tile.sensor->sensor.timeout"
      ],
      "do": [
        "tile.var->ibWFtpaeKzpyyB6b",
        "tile.op->assign",
        "tile.var->ibWFtpaeKzpyyB6b",
        "tile.op->sub",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Once per second, sets countdown to countdown minus 1."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->ibWFtpaeKzpyyB6b",
      "varName": "countdown",
      "varType": "number:<number>",
      "uniqueId": "ibWFtpaeKzpyyB6b"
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

`tile:tile.op->add`
`tile:tile.op->sub`
`tile:tile.literal->nil:<nil>->nil`
`concept:variables`
`concept:data-types`
`concept:operators`
