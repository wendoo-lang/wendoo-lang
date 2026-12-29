# Sequencing Rules

A rule's DO side holds one action, so doing two things one after the other takes two
rules, and the brain needs to know which one comes second. There are two ways to set
that order: make the second rule a child rule of the first by indenting it, or leave it
at the same level and set it to THEN. `concept:rule-evaluation` shows how to indent a rule,
and `concept:trigger-modes` how to set it to THEN.

Both wait, and neither is faster than the other. They differ in what they wait for, and
in how much of it. A child rule waits for its parent's own action to finish. A THEN rule
waits for everything the rule above it started to finish: that rule's action, all of its
child rules, and anything those started in turn.

## Three Ways to Write a Sequence

### Nested Rules

Nested rules put steps in order without THEN. Make the second step a child rule of the
first, the third a child rule of the second, and so on. Each rule is evaluated once the
rule above it has finished its action.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.var->sTp4kR9vQm26Wz80",
            "tile.op->assign",
            "tile.literal->number:<number>->2"
          ],
          "children": [
            {
              "version": 1,
              "when": [],
              "do": [
                "tile.var->sTp4kR9vQm26Wz80",
                "tile.op->assign",
                "tile.literal->number:<number>->3"
              ],
              "children": [],
              "comment": "The third step, waiting on the second."
            }
          ],
          "comment": "The second step, waiting on the first."
        }
      ],
      "comment": "When the page starts, the first step runs."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTp4kR9vQm26Wz80",
      "varName": "step",
      "varType": "number:<number>",
      "uniqueId": "sTp4kR9vQm26Wz80"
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

Each level of nesting is the next step in time. It also means that when one step does
not happen, none of the steps nested under it happen either: a child rule is evaluated
only when its parent fires, so if the middle rule has a condition that is false, the
last rule is not evaluated.

### A Sequence of THEN Rules

The same three steps, written without nesting:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "When the page starts, the first step runs."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "The second step, waiting on the first."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->3"
      ],
      "children": [],
      "comment": "The third step, waiting on the second."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTp4kR9vQm26Wz80",
      "varName": "step",
      "varType": "number:<number>",
      "uniqueId": "sTp4kR9vQm26Wz80"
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

The first rule fires, and each THEN rule below it waits for the rule above it. The rules
form a flat list, top to bottom, however many steps you add.

These two programs do the same thing. For a simple sequence, where each step follows a
single step, nested rules and THEN rules behave the same, and you can write whichever
reads more clearly.

### THEN Rules Inside a Parent Rule

You can also combine them. A parent rule decides whether the sequence happens at all,
and the steps are its child rules, written as a sequence of THEN rules:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->sCr7bN3jHy51Xd94",
        "tile.op->gt",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.var->sTp4kR9vQm26Wz80",
            "tile.op->assign",
            "tile.literal->number:<number>->2"
          ],
          "children": [],
          "comment": "The first rule at a level is always a WHEN."
        },
        {
          "version": 1,
          "trigger": "then",
          "when": [],
          "do": [
            "tile.var->sTp4kR9vQm26Wz80",
            "tile.op->assign",
            "tile.literal->number:<number>->3"
          ],
          "children": [],
          "comment": "The sequence continues with THEN."
        }
      ],
      "comment": "No child rule runs unless this condition is true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTp4kR9vQm26Wz80",
      "varName": "step",
      "varType": "number:<number>",
      "uniqueId": "sTp4kR9vQm26Wz80"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sCr7bN3jHy51Xd94",
      "varName": "score",
      "varType": "number:<number>",
      "uniqueId": "sCr7bN3jHy51Xd94"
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

If the parent rule's condition is false, none of its child rules are evaluated. If it is
true, they are evaluated in order. Indenting starts a new level, and the first rule at
any level is always WHEN, so the sequence inside the parent starts with a WHEN rule and
continues with THEN rules.

## Where the Two Differ

They differ as soon as one step starts more than one thing.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->1"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.var->sCr7bN3jHy51Xd94",
            "tile.op->assign",
            "tile.literal->number:<number>->0"
          ],
          "children": [],
          "comment": "Runs as part of the parent rule's firing."
        },
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.var->lVs2mF8qTk63Pn17",
            "tile.op->assign",
            "tile.literal->number:<number>->3"
          ],
          "children": [],
          "comment": "Also part of that firing, and it does not wait for the rule above."
        }
      ]
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.var->sTp4kR9vQm26Wz80",
        "tile.op->assign",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "Waits for the first rule and both of its child rules."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sTp4kR9vQm26Wz80",
      "varName": "step",
      "varType": "number:<number>",
      "uniqueId": "sTp4kR9vQm26Wz80"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->sCr7bN3jHy51Xd94",
      "varName": "score",
      "varType": "number:<number>",
      "uniqueId": "sCr7bN3jHy51Xd94"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->lVs2mF8qTk63Pn17",
      "varName": "lives",
      "varType": "number:<number>",
      "uniqueId": "lVs2mF8qTk63Pn17"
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

Rules 2 and 3 are both child rules of rule 1, and both run as part of rule 1's firing.
They do not wait for each other: rule 2 is evaluated, then rule 3, and if rule 2 starts
a slow action, rule 3 does not wait for it. Rule 4 is set to THEN, so it waits for all of
them: it is evaluated only after rule 1's action and both of its child rules are done.

That is the whole difference. A child rule waits for its parent's own action. A THEN
rule waits for everything the rule above it started. In a simple sequence those are the
same; once a step starts more than one thing, they are not. In both cases, if a step
fails, the steps still to come are dropped instead of running on half-finished work.

## What Nesting Is Good For

**The rules move together.** A parent rule and its child rules are one block on the
page. Move the parent and its child rules move with it, which is what you want when the
steps only make sense as part of that one firing.

**A child rule can use what its parent found.** When the parent rule finds something,
such as an object, a reading or a number, its child rules can use it. A THEN rule
cannot: it is told only that the rule above it finished, not what that rule found.

**Several conditions under one firing.** Nest several rules under a parent and give each
its own condition. All of them are evaluated when the parent fires, and some fire while
others do not. Several levels of nesting read as "if this, and inside it, if that".

**The parent does not fire again until its child rules are done.** A rule cannot fire
again while anything it started is still running, so nested rules always finish before
their parent fires again.

**The next step starts as soon as the action ends.** When the parent's action takes
time, a child rule is evaluated as soon as that action finishes; a THEN rule is
evaluated on the next frame. The delay of one frame is rarely noticeable.

## What THEN Is Good For

**The page stays flat.** Six nested steps are indented far to the right. Six THEN rules
are still a list you can read at a glance, and there is a limit to how deeply rules can
be nested.

**One condition can stop the rest of the sequence.** Put a condition on a THEN rule, and
when it is false, that rule and every rule below it in the sequence are skipped, without
any nesting. Use this on purpose, and keep it in mind when you add a condition to a rule
in the middle of a sequence.

**An ELSE rule can go beside it.** An ELSE rule below a THEN rule is evaluated on the
frames where the THEN rule did not fire, which includes every frame it is still waiting.
This makes a "meanwhile" branch, or a "did not happen" branch, right below the step it
belongs to. `concept:trigger-modes` has the details.

**Each step evaluates its own condition when it is reached.** A THEN rule with a
condition evaluates it on the frame the rule above it finishes, not when the sequence
started.

## Which One to Use

Decide where the sequence belongs.

If the steps are part of one firing, from start to finish, nest them. The block moves as
a unit, it counts as a single piece of work to anything waiting on it, and it cannot be
restarted halfway through.

If the steps follow on from something that has finished ("that is done, now do this"),
use THEN. The rule above is free to fire again, the page stays readable however long the
sequence gets, and you can put an ELSE rule beside any step.

Otherwise the choice is a matter of preference. Both handle a simple sequence equally
well, so use whichever reads more clearly to someone opening the page later.
