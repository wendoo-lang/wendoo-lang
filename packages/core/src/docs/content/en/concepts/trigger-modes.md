# Rule Triggers: WHEN, ELSE and THEN

The label at the start of a rule's WHEN side sets when the rule is evaluated: **WHEN**,
**ELSE**, or **THEN**. Select the label to change it to the next setting.

- **WHEN** is the default. The rule is evaluated every time the brain reaches it.
- With **ELSE**, the rule is evaluated only on the frames where the rule above it did not
  fire.
- With **THEN**, the rule is evaluated only after the rule above it has finished
  everything it started.

Whichever setting the label shows, the tiles on the WHEN side work as usual. The label
decides whether the rule is evaluated; the WHEN tiles decide whether it fires when it is
evaluated. A rule with no WHEN tiles fires every time it is evaluated.

## The First Rule Is Always WHEN

ELSE and THEN both refer to the rule directly above at the same level, so a rule with
nothing above it cannot use them. The first rule in a list is always WHEN, and its label
cannot be changed. Indenting starts a new level, and the first rule at that level is
always WHEN too.

## ELSE

An ELSE rule is evaluated on the frames where the rule above it did not fire. An ELSE
rule with an empty WHEN side fires on every one of those frames:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->gt",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Fires on the frames the count is over three."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": [],
      "comment": "Fires on every frame the rule above did not fire."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->cnT8rYb2Ks41LmQv",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "cnT8rYb2Ks41LmQv"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTa7hJm4Wq62Rzpd",
      "varName": "state",
      "varType": "number:<number>",
      "uniqueId": "sTa7hJm4Wq62Rzpd"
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
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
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

With tiles on its WHEN side, an ELSE rule fires on those frames only when its own
condition is also true ("else, if ..."):

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->gt",
        "tile.literal->number:<number>->6"
      ],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": []
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->gt",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": []
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": []
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->cnT8rYb2Ks41LmQv",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "cnT8rYb2Ks41LmQv"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTa7hJm4Wq62Rzpd",
      "varName": "state",
      "varType": "number:<number>",
      "uniqueId": "sTa7hJm4Wq62Rzpd"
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
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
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
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->6",
      "valueType": "number:<number>",
      "value": 6,
      "valueLabel": "6",
      "displayFormat": "default"
    }
  ]
}
```

In a series of ELSE rules under one WHEN rule, read from top to bottom, each ELSE rule is
evaluated only when no rule above it in the series has fired on this frame. So at most
one rule in the series fires, counting the WHEN rule at the top, and it is the first one
whose condition is true. A last ELSE rule with an empty WHEN side fires whenever no rule
above it in the series fired.

For choices a series of ELSE rules cannot express, use nested rules instead. A rule's
child rules form a new level with their own WHEN, ELSE and THEN.

### While the Rule Above Is Still Running an Action

An action can take time, such as scrolling a message, playing a sound, or moving
somewhere. A rule that started one has fired, and it counts as fired until that action
finishes. So the ELSE rules below it do not fire while the action runs, and cannot
interrupt it. Once the rule above evaluates its condition again, the ELSE rules below it
are evaluated as usual.

## THEN

A rule's DO side holds one action, so doing two things one after the other takes two
rules. Set the second rule to THEN and it waits for the first:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": []
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Waits for the rule above to finish, then runs."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "Waits for the rule above it in the same way."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->cnT8rYb2Ks41LmQv",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "cnT8rYb2Ks41LmQv"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTa7hJm4Wq62Rzpd",
      "varName": "state",
      "varType": "number:<number>",
      "uniqueId": "sTa7hJm4Wq62Rzpd"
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
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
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
    }
  ]
}
```

When the page starts, the first rule fires, and each THEN rule below it waits for the
rule above it to finish. An action that takes time, such as a scrolling message or a
playing sound, delays the rest of the sequence until it is done.

"Finished" covers more than the DO side. A rule is finished when everything that one
firing started has finished: its own action, its child rules, their child rules, and any
THEN rules still waiting inside them. Only then is the THEN rule below it evaluated.

If the rule above never fires, the THEN rule below it is never evaluated, and nothing is
saved for later.

## A Skipped Step Skips the Rest

A THEN rule follows the rule directly above it, so a run of THEN rules is a single
sequence. If one rule in the sequence does not fire, every THEN rule below it is skipped
too.

This matters most when a THEN rule has a condition of its own:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": []
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->lt",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Does not fire when the count is not under three as the rule above finishes."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "Skipped too, because the rule above it did not fire."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->cnT8rYb2Ks41LmQv",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "cnT8rYb2Ks41LmQv"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTa7hJm4Wq62Rzpd",
      "varName": "state",
      "varType": "number:<number>",
      "uniqueId": "sTa7hJm4Wq62Rzpd"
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
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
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

If the middle rule's condition is false, the last rule is skipped too. A THEN rule cannot
skip past the rule above it to follow the first rule instead. To run the last rule either
way, remove the condition, reorder the rules, or take the rule with the condition out of
the sequence and make it a child rule of the rule it belongs to.

## A THEN Condition Is Evaluated Once

The tiles on a THEN rule's WHEN side are evaluated once, on the frame the rule above it
finishes. If the condition is false on that frame, the THEN rule does not fire for that
finish, and it does not wait for the condition to become true.

Read "THEN when shaken, beep" as "when the scroll finishes, if it is being shaken at that
moment, beep", not as "when the scroll finishes, wait until it is shaken".

No setting of the label makes a THEN rule wait for its own condition. To wait, use a
variable as a flag: have the THEN rule set the flag, and write a separate WHEN rule whose
condition is the flag being set together with the thing you are waiting for. Have that
rule clear the flag when it fires, so the wait ends.

## ELSE After a THEN

An ELSE rule below a THEN rule is evaluated on the frames where the THEN rule did not
fire, and a THEN rule that is still waiting has not fired. So the ELSE rule can act while
the THEN rule waits:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": []
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": []
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [
        "tile.var->cnT8rYb2Ks41LmQv",
        "tile.op->lt",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->sTa7hJm4Wq62Rzpd",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "Runs on the frames the THEN above is still waiting."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->cnT8rYb2Ks41LmQv",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "cnT8rYb2Ks41LmQv"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTa7hJm4Wq62Rzpd",
      "varName": "state",
      "varType": "number:<number>",
      "uniqueId": "sTa7hJm4Wq62Rzpd"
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
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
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

The ELSE rule fires on any frame where the THEN rule above it did not fire and its own
condition is true, including all the frames while the first rule's action is still
running. On the frame the THEN rule fires, the ELSE rule does not fire.

## How Long a Sequence Can Be

Each waiting THEN rule uses a small amount of the device's memory for as long as it
waits, so a very long sequence of THEN rules can run a small device out of memory. When
that happens, the brain stops with an error instead of hanging silently, so a sequence
that is too long for its device shows up as an error and not as a rule that is never
evaluated. Typical sequences are far below the limit; the limit depends on the device.
