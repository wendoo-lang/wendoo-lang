# How Rules Work

A brain is a list of rules. **WHEN** holds a condition, and **DO** holds an action. When the condition is true, the rule fires: its action is carried out.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xCounter00000001",
        "tile.op->assign",
        "tile.var->xCounter00000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On every frame, adds 1 to counter."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xCounter00000001",
        "tile.op->ge",
        "tile.literal->number:<number>->100"
      ],
      "do": [
        "tile.var->xCounter00000001",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": [],
      "comment": "On the frame counter reaches 100, sets it back to 0."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCounter00000001",
      "varName": "counter",
      "varType": "number:<number>",
      "uniqueId": "xCounter00000001"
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
      "tileId": "tile.literal->number:<number>->100",
      "valueType": "number:<number>",
      "value": 100,
      "valueLabel": "100",
      "displayFormat": "default"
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

## Frames

The brain evaluates its rules many times a second. Each time is called a **frame**. On every frame, it goes through all the rules of the active page from top to bottom, and any number of them can fire.

A rule sees what the rules above it did on the same frame. In the example, the second rule sets `counter` back to 0 on the very frame it reaches 100.

## The WHEN Side

- An empty WHEN side is always true, so the rule fires on every frame.
- The number 0 and empty text count as false. So does **nothing**, which means there is no value at all. Almost everything else counts as true.

## Child Rules

A rule indented under another is its **child rule**. It is evaluated only when its parent fires.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xScore0000000001",
        "tile.op->ge",
        "tile.literal->number:<number>->10"
      ],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [
        {
          "version": 1,
          "when": [
            "tile.var->xLives0000000001",
            "tile.op->lt",
            "tile.literal->number:<number>->3"
          ],
          "do": [
            "tile.var->xLives0000000001",
            "tile.op->assign",
            "tile.literal->number:<number>->3"
          ],
          "children": [],
          "comment": "Evaluated only on frames the rule above fires: when lives is under 3, sets it to 3."
        }
      ],
      "comment": "When score is 10 or more, sets level to 2."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xScore0000000001",
      "varName": "score",
      "varType": "number:<number>",
      "uniqueId": "xScore0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLevel0000000001",
      "varName": "level",
      "varType": "number:<number>",
      "uniqueId": "xLevel0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLives0000000001",
      "varName": "lives",
      "varType": "number:<number>",
      "uniqueId": "xLives0000000001"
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

To indent a rule, select its number, then the right arrow.

## Actions That Take Time

Most actions finish at once. Some take a while, such as playing a sound and waiting for it to end. Usually the rule is not evaluated again until its action and its child rules have finished. The other rules carry on in the meantime.

## See Also

`concept:trigger-modes`
`concept:sequencing`
`concept:pages`
`concept:variables`

```assistant
- Each think evaluates the rules of the active page once, top to bottom, and every rule is evaluated, not only the rules until one fires; any number may fire. A rule lower on the page reads the values the rules above it set on the same think.
- Not evaluated on every think: a rule still busy (its action takes more than a think, unless the action's own note says the rule does not hold, or a child rule it started has not finished); a child rule; and the rules below a rule that goes to another page or restarts the page, on that think.
- A child rule is evaluated only when its parent fires, after the parent's DO has finished: on the same think when the action takes no time, top to bottom, before the rule below the parent; once the action has finished when it takes time. Sibling child rules do not wait for each other. The parent is not evaluated again until all its child rules have finished.
- A WHEN side whose value is not a Boolean counts as true when it is a number other than 0, a string other than the empty one, or any other value except an empty list and a value standing for an object that no longer exists. Nothing counts as false. A WHEN side that is a single sensor returning a value only when it finds something fires whenever it finds something, even a 0.
- A child rule with an empty WHEN side fires every time its parent fires. A rule with an empty DO side fires without doing anything, and its child rules are evaluated.
- DO receives the value of the WHEN side. A child rule with an empty WHEN side receives the value of its parent's WHEN side.
- Only the rules of the active page are evaluated. The first page is active when the brain starts; go to page makes another page active from the next think.
```
