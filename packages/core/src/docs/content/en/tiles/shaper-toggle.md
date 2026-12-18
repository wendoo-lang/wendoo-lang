```brain noframe when
{
  "tileId": "tile.shaper->toggle",
  "catalog": []
}
```

# Toggle

Turns on when a condition turns true and off the next time it does, like a light switch.

---

Place `tile:tile.shaper->toggle` at the end of the **WHEN** side. It watches everything before it as one condition. Each time that condition turns true, it switches between on and off, and the rule fires on every check while it is on.

- **It starts off.** If the condition is already true on the first check, that counts as turning true, so it switches on.
- **It switches on a change, not while the condition holds.** A condition that stays true switches it once. It has to go false and turn true again to switch again.
- **Arriving at the page from another page switches it off.** Restarting the page with `tile:tile.actuator->restart-page` leaves it as it was.
- **Each `tile:tile.shaper->toggle` is separate.** Two of them, in two rules or in one, each keep their own switch.
- **It only sees the condition when its rule is checked.** In a child rule, it sees nothing while the parent rule does not fire.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xClapped00000001",
        "tile.shaper->toggle"
      ],
      "do": [
        "tile.var->xLights000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "A clap turns the lights on."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->xLights000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->false"
      ],
      "children": [],
      "comment": "The next clap turns them off."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xClapped00000001",
      "varName": "clapped",
      "varType": "boolean:<boolean>",
      "uniqueId": "xClapped00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLights000000001",
      "varName": "lights",
      "varType": "boolean:<boolean>",
      "uniqueId": "xLights000000001"
    }
  ]
}
```

## See Also

`tile:tile.shaper->once`
`concept:trigger-modes`

```assistant
- Acts on the change: each think the condition before it turns from false to true flips it between on and off; a condition held true flips it once. While it is on, the rule fires on every think.
- It starts off. A condition already true on the first think after the page is entered counts as turning true and switches it on.
- Entering the page from another page switches it off; restart page keeps it as it is.
- After a sensor that reads something only when it finds it, each time the sensor starts finding it flips it. once before it adds nothing.
- Each placed toggle keeps its own state. It sees the condition only on thinks its WHEN side is read: in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed. A change in between is missed.
- To rehearse it, stage the condition true, false, true, false and expect the rule to fire on the first two thinks only.
```
