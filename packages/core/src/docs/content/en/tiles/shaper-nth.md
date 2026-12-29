```brain noframe when
{
  "tileId": "tile.shaper->nth",
  "catalog": []
}
```

# Nth

Returns true on every second time the condition before it becomes true, or every third, or any other number you choose.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xJumping00000001",
        "tile.shaper->nth",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->xStars0000000001",
        "tile.op->assign",
        "tile.var->xStars0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On every third jump, add 1 to stars."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xJumping00000001",
      "varName": "jumping",
      "varType": "boolean:<boolean>",
      "uniqueId": "xJumping00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xStars0000000001",
      "varName": "stars",
      "varType": "number:<number>",
      "uniqueId": "xStars0000000001"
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
| (anonymous) | `Number` | How many times the condition has to become true for the rule to fire once. Optional, defaults to `2`. |

## Good to Know

- A condition that stays true counts once. It has to become false and true again to count again.
- The count starts over each time the rule fires, and when the brain enters the page from another page.

## See Also

`tile:tile.shaper->count`
`tile:tile.shaper->once`
`concept:shapers`

```assistant
- Acts on the change: it counts thinks the condition before it turns from false to true, not thinks it is true. On the change that brings the count to n or more it is true for one think and the count goes back to 0; else it is false.
- With n at 1 or below every change to true fires. A fraction is not rounded: nth 2.5 fires on every third change.
- A condition already true on the first think after the page is entered counts 1.
- Entering the page from another page sets the count to 0; restart page keeps it.
- After a sensor that reads something only when it finds it, it counts the times the sensor starts finding it.
- once before or after nth adds nothing. Each placed nth keeps its own count.
- It sees the condition only on thinks its WHEN side is read: in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed. A change in between is missed.
```
