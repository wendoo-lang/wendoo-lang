```brain noframe when
{
  "tileId": "tile.shaper->toggle",
  "catalog": []
}
```

# Toggle

Switches between false and true each time the condition before it turns from false to true.

---

Place `tile:tile.shaper->toggle` at the end of the **WHEN** side. Everything before it on the WHEN side is the condition it evaluates.

## Input

The condition before it, treated as true or false. A value that is not a true/false value counts the way any WHEN side counts it: the number 0 counts as false, empty text counts as false, and so does **nothing**, which means there is no value at all. When the condition is a single sensor that returns a value only when it finds something, the condition is true whenever the sensor finds something, even a 0.

## Output

True or false.

- It starts false.
- Each frame where the condition is true and was false on the frame before switches it: from false to true, or from true to false.
- A condition that stays true switches it once. The condition has to become false and turn true again to switch it again.

While the output is true, the rule fires on every frame.

## Parameters

None.

## Behavior

- A condition that is already true on the first frame after the brain starts or the page is entered counts as a change to true, so the output becomes true.
- Entering the page from another page resets it to false. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) leaves it as it is.
- Each `tile:tile.shaper->toggle` tile keeps its own state, even two in the same rule.
- It evaluates the condition only on frames where its WHEN side is evaluated. In a child rule, that is only when the parent rule fires. In an ELSE or THEN rule, it is only when that rule is evaluated. A change to true and back that happens between two evaluations does not switch it.
- The **DO** side receives the value of the condition on frames where the condition is true, and nothing on frames where it is false.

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
`concept:shapers`
`concept:combining-shapers`

```assistant
- Acts on the change: each think the condition before it turns from false to true flips it between on and off; a condition held true flips it once. While it is on, the rule fires on every think.
- It starts off. A condition already true on the first think after the page is entered counts as turning true and switches it on.
- Entering the page from another page switches it off; restart page keeps it as it is.
- After a sensor that reads something only when it finds it, each time the sensor starts finding it flips it. once before it adds nothing.
- Each placed toggle keeps its own state. It sees the condition only on thinks its WHEN side is read: in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed. A change in between is missed.
- To rehearse it, stage the condition true, false, true, false and expect the rule to fire on the first two thinks only.
```
