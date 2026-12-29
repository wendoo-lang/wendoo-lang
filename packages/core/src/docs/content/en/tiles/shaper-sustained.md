```brain noframe when
{
  "tileId": "tile.shaper->sustained",
  "catalog": []
}
```

# Sustained

Returns true once the condition before it has stayed true for a set time without a break. It stays true until the condition becomes false.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->sustained",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xCharged00000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "Once pressed has been true for 2 seconds, charged becomes true."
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
      "tileId": "tile.var->xCharged00000001",
      "varName": "charged",
      "varType": "boolean:<boolean>",
      "uniqueId": "xCharged00000001"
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
| (anonymous) | `Number` | How long the condition must stay true, in seconds. Optional, defaults to `1`. |

## Good to Know

- After the time has passed, the rule fires on every frame until the condition becomes false. Add `tile:tile.shaper->once` after it to fire a single time.
- When the condition becomes false, the time starts over.

## See Also

`tile:tile.shaper->linger`
`tile:tile.shaper->once`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Acts on a held level: true on a think the condition before it has been true without a break for the duration or more, else false. With 0 or less, true on every think the condition is.
- It runs on the clock, not on a count of thinks: time passes while its WHEN side goes unread (a child rule whose parent is quiet, an unarmed otherwise or then rule), and a break it does not read does not restart it.
- A condition true on the first think after the page is entered starts the time then. Entering the page from another page clears it; restart page keeps it. Each placed sustained keeps its own.
- After a sensor that reads something only when it finds it, it times how long the sensor keeps finding it.
- sustained then once fires once per long enough hold; once then sustained never fires unless the duration is 0 or less.
```
