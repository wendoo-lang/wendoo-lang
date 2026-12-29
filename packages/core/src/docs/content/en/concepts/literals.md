# Literals

A literal is a tile that holds one fixed value, placed directly in a rule: a number such as `10`,
a text value such as `"hello"`, `true`, `false`, or **nothing**, which means no value at all.
Its value never changes while the brain runs. Use a literal for a value you know when you write
the rule, and a variable for a value that changes while the brain runs (`concept:variables`).

## Number Tiles

To create a number tile:

1. In the tile picker, choose `tile:tile.lit.factory->number`.
2. In the dialog that opens, type the number in the **Value** box. It can be a whole number, a
   decimal such as `0.5`, or a negative number such as `-1`.
3. To show the number in a different way, choose **+ Display format** and pick a format from
   the **Format** list. Without it, the format is **Default**.
4. Choose **Create**. The new tile is placed where you were adding a tile.

A number tile's value cannot be changed after it is created. To use another number, select the tile
in the rule and create a new number tile, which takes its place.

### Display Formats

A display format changes how a number tile shows its value, not the value itself. A tile showing
`50%` holds the number `0.5`, and the rule uses `0.5`.

| Format          | What the tile shows                                                      | Example                         |
| --------------- | ------------------------------------------------------------------------ | ------------------------------- |
| Default         | The number as it is.                                                     | `0.5` shows as `0.5`            |
| Percent         | The number multiplied by 100, followed by `%`.                           | `0.125` shows as `12.5%`        |
| Percent (1 dp)  | The number multiplied by 100, with one decimal place, followed by `%`.   | `0.425` shows as `42.5%`        |
| Percent (2 dp)  | The number multiplied by 100, with two decimal places, followed by `%`.  | `0.425` shows as `42.50%`       |
| Integer         | The number rounded to a whole number.                                    | `3.7` shows as `4`              |
| 1 decimal       | The number rounded to one decimal place.                                 | `3.14159` shows as `3.1`        |
| 2 decimals      | The number rounded to two decimal places.                                | `3.14159` shows as `3.14`       |
| 3 decimals      | The number rounded to three decimal places.                              | `3.14159` shows as `3.142`      |
| Thousands       | The number with a comma between each group of three digits.              | `1000000` shows as `1,000,000`  |
| Time (s)        | The number as seconds, rounded to two decimal places, followed by `s`.   | `1.283` shows as `1.28s`        |
| Time (ms)       | The number of seconds multiplied by 1000, rounded to a whole number, followed by `ms`. | `0.25` shows as `250ms` |

The two time formats are for a number of seconds, such as the duration of
`tile:tile.sensor->sensor.timeout`. With either one, the value is still a number of seconds: a
tile showing `250ms` holds `0.25`.

To change the format of a number tile already in a rule, select the tile, open its menu with the
**...** button above the tile picker, and choose **Edit Format**. Pick a format from the **Format**
list, and choose **Apply**. This changes the tile in that one place; the same number elsewhere in
the brain keeps its own format. Right-clicking the tile, pressing Shift+F10 or the Menu key on it,
or pressing and holding it on a touch screen opens the same menu.

## Text Tiles

To create a text tile:

1. In the tile picker, choose `tile:tile.lit.factory->string`.
2. In the dialog that opens, type the text in the **Value** box. Leaving it empty creates a tile
   holding empty text.
3. Choose **Create**. The new tile is placed where you were adding a tile.

A text tile's value cannot be changed after it is created. To use other text, select the tile in the
rule and create a new text tile, which takes its place.

## True and False

`tile:tile.literal->boolean:<boolean>->true` and `tile:tile.literal->boolean:<boolean>->false`
are the two true/false values. They do not have to be created: the tile picker offers them wherever
a true/false value can go. Use them to assign a true/false variable, or to compare with a
true/false value.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xDistance0000001",
        "tile.op->lt",
        "tile.literal->number:<number>->1.5"
      ],
      "do": [
        "tile.var->xNear00000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When distance is under 1.5, sets near to true."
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
      "tileId": "tile.var->xNear00000000001",
      "varName": "near",
      "varType": "boolean:<boolean>",
      "uniqueId": "xNear00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1.5",
      "valueType": "number:<number>",
      "value": 1.5,
      "valueLabel": "1.5",
      "displayFormat": "default"
    }
  ]
}
```

## Nothing

`tile:tile.literal->nil:<nil>->nil` stands for **nothing**, which means there is no value at all.
It does not have to be created: the tile picker offers it wherever it can go. Compare a value with
it to test whether the value is nothing, or assign it to a variable to make the variable hold
nothing. Placed as a tile's parameter, it counts the same as leaving the parameter out.
`concept:nothing` has the details.
