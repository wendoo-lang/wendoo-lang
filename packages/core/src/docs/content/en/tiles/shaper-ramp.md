```brain noframe when
{
  "tileId": "tile.shaper->ramp",
  "catalog": []
}
```

# Ramp

Returns a number that rises steadily from 0 to 1 while the value before it is true. When the value becomes false, the result goes straight back to 0.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xFade00000000001",
        "tile.op->assign",
        "tile.var->xPressed00000001",
        "tile.shaper->ramp",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "children": [],
      "comment": "While pressed is true, fade rises from 0 to 1 over 2 seconds."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xPressed00000001",
      "varName": "pressed",
      "varType": "boolean:<boolean>",
      "uniqueId": "xPressed00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFade00000000001",
      "varName": "fade",
      "varType": "number:<number>",
      "uniqueId": "xFade00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->2[time_seconds]",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Number` | How long the rise takes, in seconds. Optional, defaults to `1`. |

## Good to Know

- Once it reaches 1, it stays there while the value stays true.
- To rise to another number, such as a brightness of 9, add `tile:tile.shaper->mapped` after it.

## See Also

`tile:tile.shaper->mapped`
`tile:tile.shaper->smoothed`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Returns a level: 0 on a think the value before it is false; while it is true, the share of the duration gone by since the think it turned true, exactly 1 from the end of the duration on. With 0 or less it returns 1 on every true think.
- It reads the truthiness of the value before it, or the presence of a sensor that reads something only when it finds it (a found 0 counts as true, nothing as false). It is run on every read, so it returns a number even when the value is nothing.
- It runs on the clock, not on a count of thinks: a gap between reads counts whole. On a DO side it is read only on thinks its rule fires, so a fall and rise between two firings is missed and the climb goes on.
- A value true on the first think after a reset starts the climb there. Entering the page from another page resets it; restart page keeps it. Each placed ramp keeps its own.
```
