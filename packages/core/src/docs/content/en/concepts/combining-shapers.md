# Combining Shapers

Two or three shapers in a row can do what no single one does. Each takes the result of the one before it, so keep them in the order shown. `concept:shapers` introduces the shapers one by one.

## When a Condition Stops Being True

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

The rule also fires on the first frame of the page if `pressed` is false then.

## Only the First Time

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

However often `found` becomes true again, the rule does not fire a second time until the brain enters the page from another page.

## Once per Long Press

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

A shorter press does nothing. Without `tile:tile.shaper->once`, the rule would fire on every frame after the 2 seconds.

## When a Condition Has Been False for a While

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

The rule keeps firing until `moving` is true again.

## Ignore Quick Repeats

```brain
{
  "ruleJsons": [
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
      "comment": "Each time fire turns true, add 1 to shots, unless this rule fired less than 2 seconds ago."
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

Without `tile:tile.shaper->once`, the rule would also fire every 2 seconds while `fire` stays true.

## When a Fluctuating Number Stays Low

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
      "comment": "When light, smoothed over half a second, has stayed under 20 for 1 second, set dark to true."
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

`tile:tile.shaper->smoothed` evens out brief dips, and `tile:tile.shaper->sustained` waits until the number has stayed low.

## Rise to Any Number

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

`tile:tile.shaper->ramp` rises from 0 to 1, and `tile:tile.shaper->mapped` converts that to 0 to 9.

## Switch Pages Once per Press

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
          "comment": "The next time pressed turns true, go to the Run page."
        }
      ],
      "comment": "On the Walk page: do nothing until pressed is false."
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

Put the same rules on the Run page, with Walk as the page to go to. With `tile:tile.shaper->once` alone, the pages would keep switching while `pressed` stays true, because entering a page resets its shapers. The parent rule waits for the press to end first.

## See Also

`concept:shapers`
`concept:pages`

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
