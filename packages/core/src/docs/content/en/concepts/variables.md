# Variables

A variable is a named value that a brain remembers. Rules can read it and change it, and it keeps its value until a rule sets a new one.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->0M0QfSMfXmKR1IFT",
        "tile.op->assign",
        "tile.var->0M0QfSMfXmKR1IFT",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On every frame, adds 1 to count."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->0M0QfSMfXmKR1IFT",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "0M0QfSMfXmKR1IFT"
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

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->nKFAPcyu3FGt4WXl",
        "tile.op->ge",
        "tile.literal->number:<number>->42"
      ],
      "do": [
        "tile.var->xWon000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When score is 42 or more, sets won to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->nKFAPcyu3FGt4WXl",
      "varName": "score",
      "varType": "number:<number>",
      "uniqueId": "nKFAPcyu3FGt4WXl"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xWon000000000001",
      "varName": "won",
      "varType": "boolean:<boolean>",
      "uniqueId": "xWon000000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->42",
      "valueType": "number:<number>",
      "value": 42,
      "valueLabel": "42",
      "displayFormat": "default"
    }
  ]
}
```

## Creating a Variable

In the tile picker, choose the tile for the kind of value you want, then type a name:

- `tile:tile.var.factory->number` for a number, which starts at `0`;
- `tile:tile.var.factory->boolean` for true or false, which starts at `false`;
- `tile:tile.var.factory->string` for text, which starts empty.

The variable then has its own tile, which you can place in any rule of the brain.

`concept:typing-tiles` shows a quicker way to create one.

## Using a Variable

To read a variable, place its tile wherever a value can go. To change it, place its tile on the **DO** side, then `tile:tile.op->assign`, then the new value.

## Good to Know

- Every page of the brain shares the same variables, and going to another page does not reset them. To reset one, set it in a rule with `tile:tile.sensor->on-page-entered`.
- Each brain has its own variables. When several characters run the same brain, each has its own copy.

## See Also

`tile:tile.op->assign`
`concept:data-types`
`concept:pages`
