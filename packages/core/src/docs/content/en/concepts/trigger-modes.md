# Rule Triggers: WHEN, ELSE and THEN

The label at the start of a rule sets when the rule is evaluated. **WHEN** is the usual setting. **ELSE** is for when the rule above did not fire, and **THEN** is for after the rule above has finished.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->gt",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "While count is over 3, sets state to 1."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": [],
      "comment": "On every other frame, sets state to 0."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->cnT8rYb2Ks41LmQv",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "cnT8rYb2Ks41LmQv"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTa7hJm4Wq62Rzpd",
      "varName": "state",
      "varType": "number:<number>",
      "uniqueId": "sTa7hJm4Wq62Rzpd"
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
      "tileId": "tile.literal->number:<number>->3",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "default"
    }
  ]
}
```

Select the label to change it. The first rule in a list, or in a group of child rules, is always WHEN.

## ELSE

An ELSE rule can have a condition of its own. In a series of them, only the first rule whose condition is true fires.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->gt",
        "tile.literal->number:<number>->6"
      ],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "When count is over 6, sets state to 2."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->gt",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "If not, and count is over 3, sets state to 1."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": [],
      "comment": "If neither rule above fired, sets state to 0."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->cnT8rYb2Ks41LmQv",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "cnT8rYb2Ks41LmQv"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTa7hJm4Wq62Rzpd",
      "varName": "state",
      "varType": "number:<number>",
      "uniqueId": "sTa7hJm4Wq62Rzpd"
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
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->6",
      "valueType": "number:<number>",
      "value": 6,
      "valueLabel": "6",
      "displayFormat": "default"
    }
  ]
}
```

While the rule above is still busy with an action that takes time, it counts as fired, so ELSE does not interrupt it.

## THEN

A THEN rule waits until the rule above has finished its action and its child rules.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": [],
      "comment": "When the page is entered, sets state to 0."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->lt",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Once the rule above has finished, sets state to 1, but only if count is under 3."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "Once that rule has finished, sets state to 2. If that rule did not fire, neither does this one."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->cnT8rYb2Ks41LmQv",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "cnT8rYb2Ks41LmQv"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTa7hJm4Wq62Rzpd",
      "varName": "state",
      "varType": "number:<number>",
      "uniqueId": "sTa7hJm4Wq62Rzpd"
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

- The condition of a THEN rule is checked once, at the moment the rule above finishes. It does not wait for the condition to become true.
- When one THEN rule does not fire, the THEN rules after it are skipped too.

## See Also

`concept:sequencing`
`concept:rule-evaluation`
