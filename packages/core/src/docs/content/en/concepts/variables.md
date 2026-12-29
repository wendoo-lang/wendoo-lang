# Variables

A variable is a named value that a brain keeps from one frame to the next. Rules read a
variable's value, and assign it a new one. Each variable has a data type, chosen when it is
created, which sets the kind of value it holds: a number, a true/false value, text, or a type an
app adds. `concept:data-types` describes the types.

## Creating a Variable

1. In the tile picker, choose the tile that creates a variable of the type you want:
   `tile:tile.var.factory->number` for a number, `tile:tile.var.factory->boolean` for a
   true/false value, or `tile:tile.var.factory->string` for text. An app can add tiles that
   create variables of its own types.
2. In the dialog that opens, type the variable's name in the **Name** box and choose **Create**.
   A name is required. Spaces at the start and end of the name are removed. **Cancel** closes the
   dialog without creating a variable.
3. The new variable's tile is placed where you were adding a tile. From then on, the tile picker
   offers it by its name, on either side of any rule of the brain.

If the brain already has a variable with the same name and the same data type, that variable is
placed instead of a new one. If the brain already has a variable with that name and a different
data type, the name is not accepted: the dialog says so, and **Create** cannot be chosen until you
type another name. Letter case counts when names are compared, so `Score` and `score` are
different names.

To rename a variable, select one of its tiles in a rule, open its menu with the **...** button above
the tile picker, and choose **Rename...**. Right-clicking the tile, pressing Shift+F10 or the Menu
key on it, or pressing and holding it on a touch screen opens the same menu. The variable is renamed
everywhere it is placed. A name another variable of the brain already has, of any data type, is not
accepted: the dialog says so, and **Rename** cannot be chosen until you type another name.

## Starting Value

When the brain starts, each variable holds the starting value of its data type:

| Data type      | Starting value     |
| -------------- | ------------------ |
| Number         | `0`                |
| True/false     | `false`            |
| Text           | `""` (empty text)  |

A rule can read a variable on the very first frame, before any rule has assigned it, and reads
its starting value. A variable of a type an app adds, when the type has no starting value,
starts out holding **nothing**, which means there is no value at all, until a rule assigns
it a value. `concept:nothing` has the details.

## Reading a Variable

Place a variable's tile wherever a value of its type can go, on either side of a rule. The tile
returns the value the variable holds at that moment, including a value a rule above assigned on
the same frame.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->nKFAPcyu3FGt4WXl",
        "tile.op->ge",
        "tile.literal->number:<number>->42"
      ],
      "do": [
        "tile.var->xWon000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When score is 42 or more, sets won to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->nKFAPcyu3FGt4WXl",
      "varName": "score",
      "varType": "number:<number>",
      "uniqueId": "nKFAPcyu3FGt4WXl"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xWon000000000001",
      "varName": "won",
      "varType": "boolean:<boolean>",
      "uniqueId": "xWon000000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->42",
      "valueType": "number:<number>",
      "value": 42,
      "valueLabel": "42",
      "displayFormat": "default"
    }
  ]
}
```

A true/false variable can be the whole WHEN side: the rule fires on the frames where it holds
true.

## Assigning a Variable

To assign a variable a new value, place its tile on the **DO** side, then `tile:tile.op->assign`,
then the value. The variable holds that value from then on, until a rule assigns it another one.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->0M0QfSMfXmKR1IFT",
        "tile.op->assign",
        "tile.var->0M0QfSMfXmKR1IFT",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On every frame, adds 1 to count."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->0M0QfSMfXmKR1IFT",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "0M0QfSMfXmKR1IFT"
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

A value of another type is converted to the variable's type where it can be: text such as `"7"`
assigned to a number variable stores the number 7. `concept:data-types` lists the conversions.
Assigning **nothing** makes the variable hold nothing until it is assigned a value; it does not
go back to its starting value.

## How Long a Value Lasts

A variable keeps its value:

- from one frame to the next;
- when the brain goes to another page, and when it restarts a page: every page of the brain reads
  and assigns the same variables;
- when the brain changes while it runs: when you save an edited brain, or when the code of one of its
  tiles changes. The brain starts again from its first page, and its variables keep their values;
- until a rule assigns it a new value.

After such a change, a variable starts at its starting value when it is new, when it has a new name,
or when its value does not fit its data type any more. Deleting a variable and creating one with the
same name and data type keeps the value.

Each time a new brain starts, such as the brain of a new character, every variable starts at its
starting value. To set a variable
back to a value of your own when a page is entered, assign it in a rule with
`tile:tile.sensor->on-page-entered`.

## One Copy per Brain

A variable belongs to one brain, and other brains cannot read or assign it. When the same brain
runs for several characters or objects at once, each one runs its own copy of the brain, with its
own copy of every variable: a rule assigning a variable changes it only for the one running that
copy.

## A Value That No Longer Exists

A variable can hold a value that stands for something in the app's world, such as an object. Once
that object no longer exists, for example because it has been removed from the world, the
variable's value is treated as **nothing**, which means there is no value at all: a WHEN side made of it does not
fire, reading one of its fields returns nothing, and a tile that has it as a parameter does not act.
