# Sequencing Rules

To do one thing after another, give each step its own rule. Then make each step wait for the one before, either by setting it to **THEN** or by making it a child rule.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "When the page is entered, sets step to 1."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "Once the rule above has finished, sets step to 2."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->3"
      ],
      "children": [],
      "comment": "Once that rule has finished, sets step to 3."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTp4kR9vQm26Wz80",
      "varName": "step",
      "varType": "number:<number>",
      "uniqueId": "sTp4kR9vQm26Wz80"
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
      "tileId": "tile.literal->number:<number>->2",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "default"
    }
  ]
}
```

The same steps as child rules:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.var->sTp4kR9vQm26Wz80",
            "tile.op->assign",
            "tile.literal->number:<number>->2"
          ],
          "children": [
            {
              "version": 1,
              "when": [],
              "do": [
                "tile.var->sTp4kR9vQm26Wz80",
                "tile.op->assign",
                "tile.literal->number:<number>->3"
              ],
              "children": [],
              "comment": "Once its parent's action has finished, sets step to 3."
            }
          ],
          "comment": "Once its parent's action has finished, sets step to 2."
        }
      ],
      "comment": "When the page is entered, sets step to 1."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTp4kR9vQm26Wz80",
      "varName": "step",
      "varType": "number:<number>",
      "uniqueId": "sTp4kR9vQm26Wz80"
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
      "tileId": "tile.literal->number:<number>->2",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "default"
    }
  ]
}
```

Both do the same thing here. An action that takes time, such as playing a sound, holds up the next step until it is done.

## Which One to Use

Use **THEN** when:

- there are many steps, because the list stays flat and easy to read;
- a step has to wait for several things to finish.

Use **child rules** when:

- the steps belong to one event and should move together on the page;
- a later step uses something the first rule found;
- the first rule must not fire again until every step is done.

In both cases, a step that does not fire stops the steps after it.

## Waiting for Several Things

A child rule waits only for its parent's action. A THEN rule waits for everything the rule above it started, child rules included.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.var->sCr7bN3jHy51Xd94",
            "tile.op->assign",
            "tile.literal->number:<number>->0"
          ],
          "children": [],
          "comment": "Sets score to 0."
        },
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.var->lVs2mF8qTk63Pn17",
            "tile.op->assign",
            "tile.literal->number:<number>->3"
          ],
          "children": [],
          "comment": "Sets lives to 3. It does not wait for the rule above."
        }
      ],
      "comment": "When the page is entered, sets step to 1."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "Waits for all three rules above to finish, then sets step to 2."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTp4kR9vQm26Wz80",
      "varName": "step",
      "varType": "number:<number>",
      "uniqueId": "sTp4kR9vQm26Wz80"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sCr7bN3jHy51Xd94",
      "varName": "score",
      "varType": "number:<number>",
      "uniqueId": "sCr7bN3jHy51Xd94"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->lVs2mF8qTk63Pn17",
      "varName": "lives",
      "varType": "number:<number>",
      "uniqueId": "lVs2mF8qTk63Pn17"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0",
      "valueType": "number:<number>",
      "value": 0,
      "valueLabel": "0",
      "displayFormat": "default"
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
      "tileId": "tile.literal->number:<number>->2",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`concept:trigger-modes`
`concept:rule-evaluation`
