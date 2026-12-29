# How Rules Work

A brain is a list of rules. Each rule has two sides:

- the **WHEN** side holds a condition, such as a sensor or a comparison;
- the **DO** side holds an action, such as setting a variable or going to another page.

To add a tile, select the **+** button of a side and choose a tile in the tile picker. To change a
tile already in the rule, select it: the bar above the tile picker deletes it, or sets whether the
next tile goes before it, in its place or after it.

While the brain runs, it evaluates its rules again and again. Each time a rule is evaluated,
its WHEN side is evaluated first. If the condition is true, the rule fires: its DO side carries
out the action. If the condition is false, the rule does not fire, and its DO side is not
carried out on that evaluation.

## Frames

The brain evaluates its rules in frames. On each frame, it evaluates the rules of the active page
once, in order from top to bottom. The app that runs the brain decides how often a frame happens.

Every rule is evaluated on every frame, not only the rules until one fires. On one frame, any
number of rules can fire. A rule lower on the page is evaluated after the rules above it, so it
reads the values they set on the same frame:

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

Both rules are evaluated on every frame. On the frame the first rule raises `counter` to 100, the
second rule reads 100 on that same frame and sets `counter` back to 0.

Some rules are not evaluated on every frame:

- a rule that is still busy with an action it started (see "Actions That Take Time" below);
- a child rule, which is evaluated only when its parent rule fires;
- an ELSE rule, which is evaluated only on the frames where the rule above it did not fire;
- a THEN rule, which is evaluated only once the rule above it has finished everything it started;
- the rules below a rule that goes to another page or restarts the page, on the frame it does so.

## The WHEN Side

The WHEN side is a condition: the rule fires when it is true. Most conditions are true/false
values, such as a comparison or a sensor that returns true or false. A WHEN side whose value is
of another type counts as true or false this way:

- A number counts as true, except the number 0, which counts as false.
- Text counts as true, except empty text, which counts as false.
- **Nothing**, which means there is no value at all, counts as false. `concept:nothing` has the
  details.
- A value of any other type counts as true, except an empty list, and a value that stands for
  something in the app's world, such as an object, once that object no longer exists.

When the WHEN side is a single sensor that returns a value only when it finds something, the
rule fires whenever the sensor finds something, even when the value it finds is 0.

### An Empty WHEN Side

A rule with no tiles on its WHEN side fires every time it is evaluated. At the top level of a
page, that is every frame, except while the rule is busy. As a child rule, it is every time its
parent rule fires.

## The DO Side

When a rule fires, its DO side carries out its action. A rule whose DO side is empty fires
without doing anything, which is still useful for the child rules under it.

### Actions That Take Time

Most actions finish on the frame they start. An app can add actions that take more than one frame
to finish. A rule that starts such an action is busy until the action has finished, and until every
child rule it started has finished. While it is busy, the rule is not evaluated, so it cannot fire
again or start its action a second time. Once it is no longer busy, it is evaluated on the next
frame as usual.

### What the DO Side Receives

The DO side receives the value of the WHEN side. Some DO tiles use that value; a tile's own page
states when it does. A child rule with an empty WHEN side receives the value of its parent rule's
WHEN side. When the WHEN side ends with a shaper, what the DO side receives is described in
`concept:shapers`.

## Child Rules

A rule indented under another rule is its child rule, and the rule above it is its parent rule.
To indent a rule, select its number, then the right arrow in the bar that opens. The same bar moves
the rule up, down and back out, and deletes it.

A child rule is evaluated only on the frames where its parent rule fires, and only after the
parent's DO side has finished its action:

- When the parent's action takes no time, its child rules are evaluated on the same frame, in
  order from top to bottom, before the rule below the parent.
- When the parent's action takes time, its child rules are evaluated once that action has
  finished.

Each child rule has its own WHEN side and fires only when its own condition is true. A child rule
can have child rules of its own. The child rules of one parent do not wait for each other: if one
starts an action that takes time, the next one is evaluated without waiting for it. The parent
rule is not evaluated again until all of its child rules have finished.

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

`concept:sequencing` shows how to use child rules to do several things in order.

## WHEN, ELSE and THEN

The label at the start of a rule's WHEN side sets when the rule is evaluated. A **WHEN** rule,
the default, is evaluated as described on this page. An **ELSE** rule is evaluated only on the
frames where the rule above it did not fire. A **THEN** rule is evaluated only after the rule
above it has finished everything it started. `concept:trigger-modes` has the details.

## Pages

A brain's rules are arranged on pages, and only the rules of the active page are evaluated. When
the brain starts, the first page is active. `tile:tile.actuator->switch-page` makes another page
active from the next frame. `concept:pages` has the details.

## Values

The values a rule works with are numbers, true/false values, text, and the types an app adds:
`concept:data-types` describes them. A rule gets them from sensors, from
`concept:variables`, which keep a value from one frame to the next, and from
`concept:literals`, which are fixed values placed in the rule. `concept:shapers` change a
condition or a value over time, for example so that a rule fires once instead of on every frame.

## See Also

`concept:operators`

```assistant
- Each think evaluates the rules of the active page once, top to bottom, and every rule is evaluated, not only the rules until one fires; any number may fire. A rule lower on the page reads the values the rules above it set on the same think.
- Not evaluated on every think: a rule still busy (its action takes more than a think, or a child rule it started has not finished); a child rule; and the rules below a rule that goes to another page or restarts the page, on that think.
- A child rule is evaluated only when its parent fires, after the parent's DO has finished: on the same think when the action takes no time, top to bottom, before the rule below the parent; once the action has finished when it takes time. Sibling child rules do not wait for each other. The parent is not evaluated again until all its child rules have finished.
- A WHEN side whose value is not a Boolean counts as true when it is a number other than 0, a string other than the empty one, or any other value except an empty list and a value standing for an object that no longer exists. Nothing counts as false. A WHEN side that is a single sensor returning a value only when it finds something fires whenever it finds something, even a 0.
- A child rule with an empty WHEN side fires every time its parent fires. A rule with an empty DO side fires without doing anything, and its child rules are evaluated.
- DO receives the value of the WHEN side. A child rule with an empty WHEN side receives the value of its parent's WHEN side.
- Only the rules of the active page are evaluated. The first page is active when the brain starts; go to page makes another page active from the next think.
```
