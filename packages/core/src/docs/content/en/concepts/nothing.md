# When There Is No Value

Some operations produce no value. Divide a number by zero, or read a variable that has
not been assigned a value yet, and the result is **nothing**. The
`tile:tile.literal->nil:<nil>->nil` tile stands for it.

Nothing is not `0`, `false`, or the empty text `""`. Those are values, and a brain uses
them like any other. Nothing is no value at all.

## Where Nothing Comes From

- **Dividing by zero.** `tile:tile.op->div` produces nothing when the number on its right
  is `0`, and so does `tile:tile.op->mod`.
- **Math with nothing in it.** Adding, subtracting, multiplying or dividing with nothing
  produces nothing, and so does joining text to nothing.
- **A variable that has not been assigned a value yet**, when its data type has no default
  value. A number, true/false or text variable always starts at its default value
  instead; `concept:variables` has the details.
- **A variable assigned nothing.** It holds nothing from then on, until it is assigned a
  value. It does not go back to its default value.
- **Reading a field of nothing.** Some values have fields. A field of nothing is
  nothing.

## A Value That Is Nothing Does Not Cause an Error

Reading a field of nothing produces nothing, and writing to a field of nothing has no
effect. Neither one stops the brain or causes an error: the rule continues, and the
result of that step is nothing.

A WHEN side whose result is nothing does not fire. `tile:tile.op->and` and
`tile:tile.op->or` count a value that is **nothing**, which means there is no value at all, as
false. When that value decides the result, they return nothing, which a WHEN side counts as
false.

## Nothing as a Parameter Value

Many tiles take an optional parameter, a value placed right after the tile.
`tile:tile.sensor->sensor.timeout` takes how long to wait, and
`tile:tile.actuator->switch-page` takes the page to go to.

A parameter that is left out and a parameter whose value is nothing are handled
differently:

- If the parameter is left out, the tile runs and uses the parameter's default. The
  timer with no time placed after it fires every 1 second.
- If the parameter has a value but that value is nothing, the tile does not run. A DO
  tile does not act, and a WHEN tile does not fire.

If a tile has more than one parameter, any one of them being nothing is enough to keep
it from running. Placing the nil tile itself as the parameter counts the same as leaving
the parameter out. A value placed after one of the tile's named parameter tiles is
treated the same way. A named parameter tile with no value after it has no value to
test: the tile runs and decides for itself what that parameter tile means on its own.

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
      "comment": "Waits 10 divided by `speed` seconds, then adds `1` to `count`."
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

While `speed` is `0`, ten divided by `speed` is nothing, so the timer does not run and
`count` does not change. As soon as `speed` is any other number, the timer runs again.

## 0, false and Empty Text Are Values

`0`, `false` and `""` are never nothing, so they never keep a tile from running. A tile
whose parameter is `0` runs, using `0`. Only a parameter whose value is nothing stops it.

## Checking for Nothing

Comparing nothing with a number, a true/false value or a text value returns false, whichever
comparison you use -- `tile:tile.op->ne` included, and even when both sides are nothing.
`tile:tile.op->not` returns true for nothing: when `ready` is nothing, not `ready` is true,
while `ready` equal to `false` is false. To test whether a number, a true/false value or a
text value is nothing, compare it with nil:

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
      "comment": "While `tries` is `0`, `ratio` gets nothing."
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
      "comment": "When `ratio` is nothing, sets it to 0 instead."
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
