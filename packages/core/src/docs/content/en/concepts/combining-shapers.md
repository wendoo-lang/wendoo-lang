# Combining Shapers

Shapers can be combined in one rule, and across a parent rule and its child rules, to get a
behavior no single shaper has. Each section below starts from something you want a rule to do,
and shows rules that do it, with exactly when each one fires and what its **DO** side receives.

At the end of the **WHEN** side, each shaper takes the output of the one before it, so the order
of the tiles matters. Where two orders of the same tiles behave differently, both are shown.
`concept:shapers` explains how shapers are read, what state they keep and what the DO side
receives, and each shaper's own page has its full details.

Everything on this page about entering a page holds in the same way when the brain starts.
Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`)
does not count as entering it.

## Do Something When a Condition Stops Being True

Put `tile:tile.shaper->invert` and then `tile:tile.shaper->once` at the end of the WHEN side.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->invert",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xReleases0000001",
        "tile.op->assign",
        "tile.var->xReleases0000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Each time pressed turns false, add 1 to releases."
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
      "tileId": "tile.var->xReleases0000001",
      "varName": "releases",
      "varType": "number:<number>",
      "uniqueId": "xReleases0000001"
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

The rule fires on each frame where `pressed` turns from true to false. It also fires on the
first frame after the page is entered if `pressed` is false then: `tile:tile.shaper->invert`
returns true on that frame, and `tile:tile.shaper->once` counts a true input on the first frame
as a change to true.

The DO side receives nothing, because `pressed` is false on every frame the rule fires. A DO
tile that needs the WHEN side's value is reported as a problem.

To fire only after the condition has been true, use two rules: a parent rule with
`tile:tile.shaper->latch`, and a child rule with `tile:tile.shaper->invert` then
`tile:tile.shaper->once`.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->latch"
      ],
      "do": [],
      "children": [
        {
          "version": 1,
          "when": [
            "tile.var->xPressed00000001",
            "tile.shaper->invert",
            "tile.shaper->once"
          ],
          "do": [
            "tile.var->xReleases0000001",
            "tile.op->assign",
            "tile.var->xReleases0000001",
            "tile.op->add",
            "tile.literal->number:<number>->1"
          ],
          "children": [],
          "comment": "Each time pressed turns false after that, add 1 to releases."
        }
      ],
      "comment": "From the first frame pressed is true, evaluate the child rule on every frame."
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
      "tileId": "tile.var->xReleases0000001",
      "varName": "releases",
      "varType": "number:<number>",
      "uniqueId": "xReleases0000001"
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

The parent rule fires on every frame from the first frame where `pressed` is true, so the child
rule is evaluated only from that frame on. On that first frame `pressed` is true, so
`tile:tile.shaper->invert` returns false and the child rule does not fire. After that, the child
rule fires on each frame where `pressed` turns from true to false. It never fires before
`pressed` has been true since the page was entered. The DO side receives nothing.

## Do Something Until a Condition Is First True

Put `tile:tile.shaper->latch` and then `tile:tile.shaper->invert` at the end of the WHEN side.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xStarted00000001",
        "tile.shaper->latch",
        "tile.shaper->invert"
      ],
      "do": [
        "tile.var->xWaited000000001",
        "tile.op->assign",
        "tile.var->xWaited000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Until started is true for the first time, add 1 to waited on every frame."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xStarted00000001",
      "varName": "started",
      "varType": "boolean:<boolean>",
      "uniqueId": "xStarted00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xWaited000000001",
      "varName": "waited",
      "varType": "number:<number>",
      "uniqueId": "xWaited000000001"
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

The rule fires on every frame from the first frame after the page is entered until the first
frame where `started` is true. From that frame on it does not fire again, whatever `started`
does, until the brain enters the page again from another page. The DO side receives nothing.

## Do Something Once, the First Time a Condition Is True

Put `tile:tile.shaper->latch` and then `tile:tile.shaper->once` at the end of the WHEN side.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xFound0000000001",
        "tile.shaper->latch",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xStars0000000001",
        "tile.op->assign",
        "tile.var->xStars0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "The first time found is true, add 1 to stars."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFound0000000001",
      "varName": "found",
      "varType": "boolean:<boolean>",
      "uniqueId": "xFound0000000001"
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
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "default"
    }
  ]
}
```

The rule fires on a single frame: the first frame where `found` is true, which is the first frame
after the page is entered if `found` is already true then. It does not fire again until the brain
enters the page again from another page, however often `found` becomes false and true again. The
DO side receives the value of `found`, true.

`tile:tile.shaper->once` alone fires each time `found` turns from false to true.

## Do Something Once per Long Press

Put `tile:tile.shaper->sustained` and then `tile:tile.shaper->once` at the end of the WHEN side.
The other order never fires.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->sustained",
        "tile.literal->number:<number>->2[time_seconds]",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xCharges00000001",
        "tile.op->assign",
        "tile.var->xCharges00000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Each time pressed stays true for 2 seconds, add 1 to charges."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->once",
        "tile.shaper->sustained",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xCharges00000001",
        "tile.op->assign",
        "tile.var->xCharges00000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Never fires: once is true on single frames only."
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
      "tileId": "tile.var->xCharges00000001",
      "varName": "charges",
      "varType": "number:<number>",
      "uniqueId": "xCharges00000001"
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

The first rule fires on a single frame each time `pressed` stays true for 2 seconds or more
without a break, 2 seconds after it became true. A press shorter than 2 seconds does nothing. The
DO side receives the value of `pressed`, true.

The second rule never fires, unless the duration is 0 or less. `tile:tile.shaper->once` is true on
single frames only, and `tile:tile.shaper->sustained` returns true only once its input has stayed
true for the duration.

## Do Something When a Condition Has Been False for a While

Put `tile:tile.shaper->invert` and then `tile:tile.shaper->sustained` at the end of the WHEN
side. The other order does something different.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xMoving000000001",
        "tile.shaper->invert",
        "tile.shaper->sustained",
        "tile.literal->number:<number>->3[time_seconds]"
      ],
      "do": [
        "tile.var->xBored0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When moving has been false for 3 seconds, set bored to true."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xMoving000000001",
        "tile.shaper->sustained",
        "tile.literal->number:<number>->3[time_seconds]",
        "tile.shaper->invert"
      ],
      "do": [
        "tile.var->xTired0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->false"
      ],
      "children": [],
      "comment": "Unless moving has been true for 3 seconds, set tired to false."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xMoving000000001",
      "varName": "moving",
      "varType": "boolean:<boolean>",
      "uniqueId": "xMoving000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xBored0000000001",
      "varName": "bored",
      "varType": "boolean:<boolean>",
      "uniqueId": "xBored0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xTired0000000001",
      "varName": "tired",
      "varType": "boolean:<boolean>",
      "uniqueId": "xTired0000000001"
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

The first rule fires on every frame on which `moving` has been false without a break for 3
seconds or more, counting from the first frame after the page is entered if `moving` is false
then. It stops on the first frame where `moving` is true. The DO side receives nothing.

The second rule fires on every frame except those on which `moving` has been true without a
break for 3 seconds or more. That is, it fires on every frame where `moving` is false, and during
the first 3 seconds of each time `moving` is true. The DO side receives the value of `moving`,
true, on the frames where `moving` is true, and nothing on the frames where it is false.

## Keep Doing Something for a While After

Put `tile:tile.shaper->linger` last, after the shapers that decide when the rule starts firing.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->sustained",
        "tile.literal->number:<number>->1[time_seconds]",
        "tile.shaper->linger",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xGlowing00000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "From 1 second into a press until 2 seconds after it ends, set glowing to true."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xJumping00000001",
        "tile.shaper->nth",
        "tile.literal->number:<number>->3",
        "tile.shaper->linger",
        "tile.literal->number:<number>->1[time_seconds]"
      ],
      "do": [
        "tile.var->xCheering0000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "On every third jump and for 1 second after it, set cheering to true."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->changed",
        "tile.parameter->by",
        "tile.literal->number:<number>->10",
        "tile.shaper->linger",
        "tile.literal->number:<number>->1[time_seconds]"
      ],
      "do": [
        "tile.var->xAlert0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "Each time noise moves by 10, and for 1 second after, set alert to true."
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
      "tileId": "tile.var->xGlowing00000001",
      "varName": "glowing",
      "varType": "boolean:<boolean>",
      "uniqueId": "xGlowing00000001"
    },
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
      "tileId": "tile.var->xCheering0000001",
      "varName": "cheering",
      "varType": "boolean:<boolean>",
      "uniqueId": "xCheering0000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xNoise0000000001",
      "varName": "noise",
      "varType": "number:<number>",
      "uniqueId": "xNoise0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAlert0000000001",
      "varName": "alert",
      "varType": "boolean:<boolean>",
      "uniqueId": "xAlert0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1[time_seconds]",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "time_seconds"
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
      "tileId": "tile.literal->number:<number>->3",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "default"
    }
  ]
}
```

- The first rule fires from the frame where `pressed` has been true for 1 second without a
  break. After `pressed` becomes false, it keeps firing while less than 2 seconds have passed
  since the last frame where `pressed` was true. A press shorter than 1 second does nothing. The
  DO side receives the value of `pressed`, true, while `pressed` is true, and nothing on the
  frames `tile:tile.shaper->linger` adds.
- The second rule fires on the frame where `jumping` turns from false to true for the third time,
  the sixth time and so on, and on the frames less than 1 second after it. If the next of those
  changes comes less than 1 second later, the 1 second starts over from it. The DO side receives
  the value of `jumping` on the frames where `jumping` is true, and nothing on the others.
- The third rule fires on each frame where `tile:tile.shaper->changed` returns true, and on the
  frames less than 1 second after the most recent such frame. The DO side receives true on the
  frames where `tile:tile.shaper->changed` returns true, and nothing on the frames
  `tile:tile.shaper->linger` adds.

## Limit How Often a Rule Fires

`tile:tile.shaper->cooldown` limits how often a rule fires. With `tile:tile.shaper->once` before
it or after it, it does different things.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xFire00000000001",
        "tile.shaper->cooldown",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xShots0000000001",
        "tile.op->assign",
        "tile.var->xShots0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "While fire is true, add 1 to shots at most once every 2 seconds."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xFire00000000001",
        "tile.shaper->once",
        "tile.shaper->cooldown",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xShots0000000001",
        "tile.op->assign",
        "tile.var->xShots0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Each time fire turns true, unless this rule fired less than 2 seconds ago."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xFire00000000001",
        "tile.shaper->cooldown",
        "tile.literal->number:<number>->2[time_seconds]",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xShots0000000001",
        "tile.op->assign",
        "tile.var->xShots0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "When fire turns true, and every 2 seconds while it stays true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFire00000000001",
      "varName": "fire",
      "varType": "boolean:<boolean>",
      "uniqueId": "xFire00000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xShots0000000001",
      "varName": "shots",
      "varType": "number:<number>",
      "uniqueId": "xShots0000000001"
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

- With `tile:tile.shaper->cooldown` alone, the rule fires on a frame where `fire` is true, unless
  it fired less than 2 seconds before. While `fire` stays true, it fires on one frame, then on
  one frame each time 2 seconds have passed. A frame where `fire` is true during the wait is
  dropped, not saved for later.
- With `tile:tile.shaper->once` then `tile:tile.shaper->cooldown`, the rule fires only on a frame
  where `fire` turns from false to true, and only if at least 2 seconds have passed since it last
  fired. A change to true during the wait is dropped, and does not start the wait over. Keeping
  `fire` true does not make it fire again.
- With `tile:tile.shaper->cooldown` then `tile:tile.shaper->once`, while `fire` stays true the
  rule fires on the frame where `fire` turns true, and on one frame each time 2 seconds have
  passed, as `tile:tile.shaper->cooldown` alone does. That holds when the duration is longer than
  the time between two frames. When the duration is no longer than the time between two frames,
  `tile:tile.shaper->cooldown` returns true on every frame where `fire` is true, so the input of
  `tile:tile.shaper->once` never turns from false to true while `fire` stays true, and the rule
  fires only on the first frame each time `fire` turns true.

In all three, the DO side receives the value of `fire`, true. Use `tile:tile.shaper->once` then
`tile:tile.shaper->cooldown` to ignore a repeated change to true for a while. Use
`tile:tile.shaper->cooldown` to fire at a steady rate while the condition stays true.

## Every Other Time

`tile:tile.shaper->nth` with 2 fires on every second change to true: the 2nd, the 4th and so on.
`tile:tile.shaper->toggle` then `tile:tile.shaper->once` fires on the changes in between: the 1st,
the 3rd and so on.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xClapped00000001",
        "tile.shaper->nth",
        "tile.literal->number:<number>->2"
      ],
      "do": [
        "tile.var->xEvens0000000001",
        "tile.op->assign",
        "tile.var->xEvens0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On the 2nd, 4th, 6th clap and so on, add 1 to evens."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xClapped00000001",
        "tile.shaper->toggle",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xOdds00000000001",
        "tile.op->assign",
        "tile.var->xOdds00000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On the 1st, 3rd, 5th clap and so on, add 1 to odds."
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
      "tileId": "tile.var->xEvens0000000001",
      "varName": "evens",
      "varType": "number:<number>",
      "uniqueId": "xEvens0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xOdds00000000001",
      "varName": "odds",
      "varType": "number:<number>",
      "uniqueId": "xOdds00000000001"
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
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "default"
    }
  ]
}
```

The first rule fires on a single frame each time `clapped` turns from false to true for the
2nd, 4th, 6th time and so on. The second rule fires on a single frame each time `clapped` turns
from false to true for the 1st, 3rd, 5th time and so on. A `clapped` that is already true on the
first frame after the page is entered counts as the 1st. In both rules the DO side receives the
value of `clapped`, true.

To act on every other long press, put `tile:tile.shaper->sustained` and then
`tile:tile.shaper->nth`.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->sustained",
        "tile.literal->number:<number>->1[time_seconds]",
        "tile.shaper->nth",
        "tile.literal->number:<number>->2"
      ],
      "do": [
        "tile.var->xBoosts000000001",
        "tile.op->assign",
        "tile.var->xBoosts000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On every second press that lasts 1 second, add 1 to boosts."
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
      "tileId": "tile.var->xBoosts000000001",
      "varName": "boosts",
      "varType": "number:<number>",
      "uniqueId": "xBoosts000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1[time_seconds]",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "time_seconds"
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
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "default"
    }
  ]
}
```

The rule fires on a single frame on every second time `pressed` stays true for 1 second or more
without a break, 1 second after it became true. A press shorter than 1 second is not counted. The
DO side receives the value of `pressed`, true. The other order never fires; the last section of
this page has the reason.

## Count How Many Times Something Has Happened

`tile:tile.shaper->count` applies to the one value directly before it. To count a comparison, put
`tile:tile.cf->open-paren` and `tile:tile.cf->close-paren` around it first: without them,
`tile:tile.shaper->count` would apply to 50 alone.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.cf->open-paren",
        "tile.var->xNoise0000000001",
        "tile.op->gt",
        "tile.literal->number:<number>->50",
        "tile.cf->close-paren",
        "tile.shaper->count",
        "tile.op->eq",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->xAlarm0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "From the third time noise goes above 50 until the fourth."
    },
    {
      "version": 1,
      "when": [
        "tile.cf->open-paren",
        "tile.var->xNoise0000000001",
        "tile.op->gt",
        "tile.literal->number:<number>->50",
        "tile.cf->close-paren",
        "tile.shaper->count",
        "tile.op->eq",
        "tile.literal->number:<number>->3",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xAlarms000000001",
        "tile.op->assign",
        "tile.var->xAlarms000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Only on the third time noise goes above 50."
    },
    {
      "version": 1,
      "when": [
        "tile.cf->open-paren",
        "tile.var->xNoise0000000001",
        "tile.op->gt",
        "tile.literal->number:<number>->50",
        "tile.cf->close-paren",
        "tile.shaper->count",
        "tile.op->ge",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->xAlarm0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "From the third time noise goes above 50 on."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xNoise0000000001",
      "varName": "noise",
      "varType": "number:<number>",
      "uniqueId": "xNoise0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAlarm0000000001",
      "varName": "alarm",
      "varType": "boolean:<boolean>",
      "uniqueId": "xAlarm0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAlarms000000001",
      "varName": "alarms",
      "varType": "number:<number>",
      "uniqueId": "xAlarms000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->50",
      "valueType": "number:<number>",
      "value": 50,
      "valueLabel": "50",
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

`tile:tile.shaper->count` starts at 0 and goes up by 1 on each frame where the comparison `noise`
greater than 50 turns from false to true.

- The first rule fires on every frame from the third time `noise` goes above 50 until the fourth
  time, whether `noise` is above 50 or not in between.
- The second rule, with `tile:tile.shaper->once` after the comparison, fires on a single frame:
  the third time. It does not fire again until the brain enters the page again from another
  page.
- The third rule, with greater than or equal to, fires on every frame from the third time on,
  until the brain enters the page again from another page.

In all three, the DO side receives the value of the comparison, true.

## React to a Number That Fluctuates

A number from the world, such as a distance or a noise level, fluctuates. A plain comparison such
as `noise` greater than 60 flips between true and false again and again while the number hovers
around 60.
`tile:tile.shaper->threshold` turns true when the number reaches an upper threshold, and false
only once it falls to a lower one.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->threshold",
        "tile.parameter->above",
        "tile.literal->number:<number>->60",
        "tile.parameter->below",
        "tile.literal->number:<number>->40",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xAlarms000000001",
        "tile.op->assign",
        "tile.var->xAlarms000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Each time noise reaches 60, after it has been down to 40."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xNoise0000000001",
      "varName": "noise",
      "varType": "number:<number>",
      "uniqueId": "xNoise0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAlarms000000001",
      "varName": "alarms",
      "varType": "number:<number>",
      "uniqueId": "xAlarms000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->60",
      "valueType": "number:<number>",
      "value": 60,
      "valueLabel": "60",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->40",
      "valueType": "number:<number>",
      "value": 40,
      "valueLabel": "40",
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

The rule fires on a single frame each time `tile:tile.shaper->threshold` turns true: the first
time `noise` is 60 or more, and after that, the first time it is 60 or more after having been 40
or less. The DO side receives true.

To act on a number only once it has stayed past a value for a while, smooth it, compare it, and
put `tile:tile.shaper->sustained` at the end.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xLight0000000001",
        "tile.shaper->smoothed",
        "tile.literal->number:<number>->0.5[time_seconds]",
        "tile.op->lt",
        "tile.literal->number:<number>->20",
        "tile.shaper->sustained",
        "tile.literal->number:<number>->1[time_seconds]"
      ],
      "do": [
        "tile.var->xDark00000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When light, smoothed over 0.5 seconds, has stayed under 20 for 1 second."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLight0000000001",
      "varName": "light",
      "varType": "number:<number>",
      "uniqueId": "xLight0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xDark00000000001",
      "varName": "dark",
      "varType": "boolean:<boolean>",
      "uniqueId": "xDark00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.5[time_seconds]",
      "valueType": "number:<number>",
      "value": 0.5,
      "valueLabel": "0.5",
      "displayFormat": "time_seconds"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->20",
      "valueType": "number:<number>",
      "value": 20,
      "valueLabel": "20",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1[time_seconds]",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "time_seconds"
    }
  ]
}
```

`tile:tile.shaper->smoothed` applies to `light`, and the comparison reads the smoothed number. The
rule fires on every frame on which the smoothed number has stayed under 20 for 1 second or more
without a break, until it is 20 or more. A dip of `light` too brief to bring the smoothed number
under 20 does not count. The DO side receives true.

To act each time a fluctuating number has moved by a set amount, without acting on brief
fluctuations, put `tile:tile.shaper->smoothed` before `tile:tile.shaper->changed`.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->smoothed",
        "tile.literal->number:<number>->0.5[time_seconds]",
        "tile.shaper->changed",
        "tile.parameter->by",
        "tile.literal->number:<number>->5"
      ],
      "do": [
        "tile.var->xSteps0000000001",
        "tile.op->assign",
        "tile.var->xSteps0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Each time the smoothed noise has moved by 5."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->changed",
        "tile.parameter->by",
        "tile.literal->number:<number>->5"
      ],
      "do": [
        "tile.var->xSteps0000000001",
        "tile.op->assign",
        "tile.var->xSteps0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Each time noise itself has moved by 5, fluctuations included."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xNoise0000000001",
      "varName": "noise",
      "varType": "number:<number>",
      "uniqueId": "xNoise0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xSteps0000000001",
      "varName": "steps",
      "varType": "number:<number>",
      "uniqueId": "xSteps0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.5[time_seconds]",
      "valueType": "number:<number>",
      "value": 0.5,
      "valueLabel": "0.5",
      "displayFormat": "time_seconds"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->5",
      "valueType": "number:<number>",
      "value": 5,
      "valueLabel": "5",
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

In both rules, `tile:tile.shaper->changed` keeps a reference number: at first, the number it
evaluates on the first frame after the page is entered, and after that, the number on the frame
where it last returned true.

- The first rule fires on a frame where the smoothed number is 5 or more away from the
  reference. A fluctuation that the smoothing keeps within 5 of the reference never fires it. A
  lasting change fires it once for each 5 that the smoothed number moves.
- The second rule fires on every frame where `noise` itself is 5 or more away from the reference,
  so a fluctuation of 5 or more fires it too.

In both rules, the DO side receives true.

## Rise Over a Range

`tile:tile.shaper->ramp` rises from 0 to 1. To rise over another range, put
`tile:tile.shaper->mapped` after it, or multiply its result.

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
        "tile.literal->number:<number>->2[time_seconds]",
        "tile.shaper->mapped",
        "tile.parameter->input-to",
        "tile.literal->number:<number>->1",
        "tile.parameter->as",
        "tile.literal->number:<number>->0",
        "tile.parameter->output-to",
        "tile.literal->number:<number>->9"
      ],
      "children": [],
      "comment": "While pressed is true, fade rises from 0 to 9 over 2 seconds."
    },
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.literal->number:<number>->9",
        "tile.op->mul",
        "tile.var->xPressed00000001",
        "tile.shaper->ramp",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "children": [],
      "comment": "The same rise from 0 to 9 over 2 seconds."
    },
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xSlow00000000001",
        "tile.op->assign",
        "tile.var->xPressed00000001",
        "tile.shaper->ramp",
        "tile.literal->number:<number>->2[time_seconds]",
        "tile.op->mul",
        "tile.literal->number:<number>->9"
      ],
      "children": [],
      "comment": "A rise from 0 to 1 over 18 seconds."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFade00000000001",
      "varName": "fade",
      "varType": "number:<number>",
      "uniqueId": "xFade00000000001"
    },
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
      "tileId": "tile.var->xLevel0000000001",
      "varName": "level",
      "varType": "number:<number>",
      "uniqueId": "xLevel0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xSlow00000000001",
      "varName": "slow",
      "varType": "number:<number>",
      "uniqueId": "xSlow00000000001"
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
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0",
      "valueType": "number:<number>",
      "value": 0,
      "valueLabel": "0",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->9",
      "valueType": "number:<number>",
      "value": 9,
      "valueLabel": "9",
      "displayFormat": "default"
    }
  ]
}
```

These rules have an empty WHEN side, so they fire on every frame, and each
`tile:tile.shaper->ramp` evaluates `pressed` on every frame.

- In the first rule, `tile:tile.shaper->mapped` comes after the duration of
  `tile:tile.shaper->ramp` and applies to its result. `fade` rises from 0 to 9 over 2 seconds
  from each frame where `pressed` turns true, and is 0 while `pressed` is false.
- In the second rule, `tile:tile.shaper->ramp` applies to `pressed`, and its result is multiplied
  by 9. `level` makes the same rise from 0 to 9 over 2 seconds.
- In the third rule, the multiplication comes after the duration, so it is part of the duration:
  the rise takes 2 multiplied by 9, 18 seconds, and still goes from 0 to 1.

## Which Value a Shaper Applies To

A shaper placed after the parameters of another shaper applies to that shaper's result, not to
the last parameter's value.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xDistance0000001",
        "tile.shaper->mapped",
        "tile.parameter->input-to",
        "tile.var->xLimit0000000001",
        "tile.shaper->smoothed",
        "tile.literal->number:<number>->1[time_seconds]",
        "tile.op->gt",
        "tile.literal->number:<number>->0.5"
      ],
      "do": [
        "tile.var->xFar000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "While distance, as a share of limit and smoothed over 1 second, is above 0.5."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xDistance0000001",
      "varName": "distance",
      "varType": "number:<number>",
      "uniqueId": "xDistance0000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLimit0000000001",
      "varName": "limit",
      "varType": "number:<number>",
      "uniqueId": "xLimit0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFar000000000001",
      "varName": "far",
      "varType": "boolean:<boolean>",
      "uniqueId": "xFar000000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1[time_seconds]",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "time_seconds"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.5",
      "valueType": "number:<number>",
      "value": 0.5,
      "valueLabel": "0.5",
      "displayFormat": "default"
    }
  ]
}
```

`tile:tile.shaper->smoothed` comes after the value of `tile:tile.parameter->input-to`, so it
applies to the result of `tile:tile.shaper->mapped`, never to `limit`. The rule fires while the
smoothed result is above 0.5. The DO side receives true.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->threshold",
        "tile.parameter->above",
        "tile.literal->number:<number>->60",
        "tile.shaper->smoothed",
        "tile.literal->number:<number>->1[time_seconds]"
      ],
      "do": [
        "tile.var->xAlarm0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "While noise is at 60 or more, and for up to 1 second after."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xNoise0000000001",
      "varName": "noise",
      "varType": "number:<number>",
      "uniqueId": "xNoise0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAlarm0000000001",
      "varName": "alarm",
      "varType": "boolean:<boolean>",
      "uniqueId": "xAlarm0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->60",
      "valueType": "number:<number>",
      "value": 60,
      "valueLabel": "60",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1[time_seconds]",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "time_seconds"
    }
  ]
}
```

`tile:tile.shaper->smoothed` applies to the true or false that `tile:tile.shaper->threshold`
returns, converted to 1 for true and 0 for false, so its output moves between 0 and 1. At the end
of the WHEN side, the rule fires while that number is not 0. So after
`tile:tile.shaper->threshold` turns false, the rule keeps firing for up to 1 second, until the
smoothed number reaches 0. The DO side receives the smoothed number.

## Switch Pages Once per Press

A plain `tile:tile.shaper->once` does not switch pages once per press. Take two pages, Walk and
Run, where the Walk page has this rule and the Run page has the same rule with Walk as the page to
go to:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->switch-page",
        "tile.page->rnPg3Xc8Qv51Jd27"
      ],
      "children": [],
      "comment": "On the Walk page: when pressed turns true, go to the Run page."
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
      "version": 2,
      "kind": "page",
      "tileId": "tile.page->rnPg3Xc8Qv51Jd27",
      "pageId": "rnPg3Xc8Qv51Jd27",
      "label": "Run"
    }
  ]
}
```

While `pressed` stays true, the brain switches pages on every frame. A page switch takes effect on
the next frame. Entering a page resets the `tile:tile.shaper->once` of its rules, and on the first
frame there `pressed` is still true, which `tile:tile.shaper->once` counts as a change to true.
So the rule on the new page fires at once and switches back.

To switch once per press, use two rules on each page: a parent rule with
`tile:tile.shaper->invert` then `tile:tile.shaper->latch`, and a child rule with
`tile:tile.shaper->once`. The Run page has the same rules with Walk as the page to go to.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->invert",
        "tile.shaper->latch"
      ],
      "do": [],
      "children": [
        {
          "version": 1,
          "when": [
            "tile.var->xPressed00000001",
            "tile.shaper->once"
          ],
          "do": [
            "tile.actuator->switch-page",
            "tile.page->rnPg3Xc8Qv51Jd27"
          ],
          "children": [],
          "comment": "When pressed turns true after that, go to the Run page."
        }
      ],
      "comment": "On the Walk page: from the first frame pressed is false, evaluate the child rule on every frame."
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
      "version": 2,
      "kind": "page",
      "tileId": "tile.page->rnPg3Xc8Qv51Jd27",
      "pageId": "rnPg3Xc8Qv51Jd27",
      "label": "Run"
    }
  ]
}
```

The parent rule fires from the first frame after the page is entered where `pressed` is false,
and on every frame after that. The child rule is evaluated only from that frame on, so on its
first evaluation `pressed` is false, and it fires on the next frame where `pressed` turns from
false to true. On the newly entered page, `pressed` is still true from the press that switched
pages, so the parent rule does not fire until a frame where `pressed` is false. The next press
switches back. The brain switches pages once each time `pressed` turns from false to true.

## Combinations That Add Nothing or Never Fire

- `tile:tile.shaper->once` before or after `tile:tile.shaper->nth`: the rule fires on the same
  frames as with `tile:tile.shaper->nth` alone.
- `tile:tile.shaper->invert` twice: the rule fires on the same frames as with neither. A DO tile
  that needs the WHEN side's value is still reported as a problem, as with any
  `tile:tile.shaper->invert`.
- `tile:tile.shaper->once` then `tile:tile.shaper->sustained`, and `tile:tile.shaper->nth` then
  `tile:tile.shaper->sustained`, with a duration above 0: the rule never fires.
  `tile:tile.shaper->once` and `tile:tile.shaper->nth` return true on single frames only, and
  `tile:tile.shaper->sustained` returns true only once its input has stayed true for the
  duration.

```assistant
X is a condition, v, a, c and k numbers, d and e durations in seconds above 0; a hold is a run of thinks on which X is true. Each line gives the order that works.
- Fire once when X stops being true: X invert once, which also fires on a page's first think if X is false then. To fire only after X has been true: a parent rule X latch with a child rule X invert once.
- Fire until X is first true: X latch invert. Fire once, the first time X is true after the page is entered: X latch once.
- Fire while X has been false for d: X invert sustained d. X sustained d invert fires on every think except those at least d into a hold.
- Keep firing for e after: put linger e last, as in X sustained d linger e, X nth n linger e, v changed by a linger e.
- Rate: X cooldown d fires once every d while X stays true. X once cooldown d fires on a rise unless it fired within d. X cooldown d once fires as cooldown alone when d is longer than the time between thinks, and once per hold when it is not.
- Every other rise: X nth 2. The 1st, 3rd and so on: X toggle once. Every other hold lasting d: X sustained d nth 2; X nth 2 sustained d never fires.
- Counting: ( X ) count == 3 is true on every think from the third rise until the fourth; put once after it to fire on one think.
- A number that fluctuates: v threshold above a below c in place of a comparison. Once v has stayed past a value: v smoothed d < k sustained e. v smoothed d changed by a fires once per a of smoothed movement, where v changed by a alone fires on every fluctuation of a or more.
- v threshold above a smoothed d smooths the Boolean as 1 or 0, so the rule keeps firing for up to d after threshold turns false.
- Switching pages: with a rule X once that switches pages on each of two pages, the pages swap on every think while X stays true, because entering a page resets its once. To switch once per rise, on each page a parent rule X invert latch with a child rule X once that switches.
- These add nothing: once before or after nth, once before latch or toggle, invert twice.
```
