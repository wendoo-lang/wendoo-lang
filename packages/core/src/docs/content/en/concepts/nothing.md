# When There Is No Value

Sometimes there is no value to work with, such as the result of dividing by zero. That is called **nothing**, and the `tile:tile.literal->nil:<nil>->nil` tile stands for it. It does not cause an error, and the brain carries on.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->rtB8nK2vQs57Hc40",
        "tile.op->assign",
        "tile.var->htM3wJ9xLp62Df85",
        "tile.op->div",
        "tile.var->trG7cZ4yNb18Kw93"
      ],
      "children": [],
      "comment": "Sets ratio to hits divided by tries. While tries is 0, that has no value."
    },
    {
      "version": 1,
      "when": [
        "tile.var->rtB8nK2vQs57Hc40",
        "tile.op->eq",
        "tile.literal->nil:<nil>->nil"
      ],
      "do": [
        "tile.var->rtB8nK2vQs57Hc40",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": [],
      "comment": "When ratio has no value, sets it to 0 instead."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->rtB8nK2vQs57Hc40",
      "varName": "ratio",
      "varType": "number:<number>",
      "uniqueId": "rtB8nK2vQs57Hc40"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->htM3wJ9xLp62Df85",
      "varName": "hits",
      "varType": "number:<number>",
      "uniqueId": "htM3wJ9xLp62Df85"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->trG7cZ4yNb18Kw93",
      "varName": "tries",
      "varType": "number:<number>",
      "uniqueId": "trG7cZ4yNb18Kw93"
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

Nothing is not the same as `0`, `false` or empty text. Those are values like any other.

## What Happens to a Rule

- A **WHEN** side whose result is **nothing** does not fire.
- Arithmetic on a value that is **nothing** returns **nothing**.
- A tile does not run when the value of one of its parameters is **nothing**.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.timeout",
        "tile.literal->number:<number>->10",
        "tile.op->div",
        "tile.var->spD4kQ7mWx29Tn58"
      ],
      "do": [
        "tile.var->ctR6hV3pLy84Jm17",
        "tile.op->assign",
        "tile.var->ctR6hV3pLy84Jm17",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Waits 10 divided by speed seconds, then adds 1 to count."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->spD4kQ7mWx29Tn58",
      "varName": "speed",
      "varType": "number:<number>",
      "uniqueId": "spD4kQ7mWx29Tn58"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->ctR6hV3pLy84Jm17",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "ctR6hV3pLy84Jm17"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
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
    }
  ]
}
```

While `speed` is 0, the division has no result, so the timer does not run. Once `speed` is another number, it runs again.

## Checking for Nothing

Use `tile:tile.op->eq` with the `tile:tile.literal->nil:<nil>->nil` tile, as in the first example. To check that there is a value, use `tile:tile.op->ne` instead.

Comparing a value that is nothing with anything else, such as a number, always returns false.

## See Also

`concept:variables`
`concept:operators`
`tile:tile.op->div`
