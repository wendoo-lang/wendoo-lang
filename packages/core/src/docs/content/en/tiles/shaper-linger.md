```brain noframe when
{
  "tileId": "tile.shaper->linger",
  "catalog": []
}
```

# Linger

Returns true while the condition before it is true, and for a set time after it becomes false.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xBumped000000001",
        "tile.shaper->linger",
        "tile.literal->number:<number>->3[time_seconds]"
      ],
      "do": [
        "tile.var->xDizzy0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "While bumped is true, and for 3 seconds after, dizzy is true."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->xDizzy0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->false"
      ],
      "children": [],
      "comment": "Then dizzy goes back to false."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xBumped000000001",
      "varName": "bumped",
      "varType": "boolean:<boolean>",
      "uniqueId": "xBumped000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xDizzy0000000001",
      "varName": "dizzy",
      "varType": "boolean:<boolean>",
      "uniqueId": "xDizzy0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3[time_seconds]",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Number` | How long the result stays true after the condition becomes false, in seconds. Optional, defaults to `1`. |

## Good to Know

- If the condition becomes true again during the extra time, the time starts over.
- During the extra time, the **DO** side receives no value from the condition.

## See Also

`tile:tile.shaper->sustained`
`tile:tile.shaper->cooldown`
`concept:shapers`

```assistant
- Stretches a level: true on a think the condition before it is true, and on a false think while less than the duration has passed since the last true think, else false.
- It runs on the clock, not on a count of thinks: time passes while its WHEN side goes unread (a child rule whose parent is quiet, an unarmed otherwise or then rule), and the next read counts it all at once.
- A false first think after the page is entered returns false. Entering the page from another page forgets the last true think; restart page keeps it. Each placed linger keeps its own. With 0 or less it is true only on thinks the condition is true.
- DO reads nothing on the thinks linger adds after the condition falls.
- After a sensor that reads something only when it finds it, it keeps firing for the duration after the sensor loses it.
```
