```brain noframe when
{
  "tileId": "tile.sensor->sensor.timeout",
  "catalog": []
}
```

# Timer

Returns true for a single frame each time a set number of seconds has passed.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.timeout",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xCount0000000001",
        "tile.op->assign",
        "tile.var->xCount0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Every 2 seconds, adds 1 to count."
    }
  ],
  "catalog": [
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
      "tileId": "tile.literal->number:<number>->2[time_seconds]",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "time_seconds"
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

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Number` | The time between two results of true, in seconds. Optional, defaults to `1`. |

## Good to Know

- The timer waits first: its first true comes after the duration has passed, not at once.
- It starts over when the page is entered.
- It counts only while its rule is evaluated on every frame. In a child rule whose parent stops firing, it starts over.

## See Also

`tile:tile.sensor->on-page-entered`
`tile:tile.shaper->cooldown`
`concept:pages`
