# Operators

An operator is a tile that returns a new value from the values around it. Most operators stand
between two values and work with the value on their left and the value on their right, such as
`tile:tile.op->add` in `score` plus `10`. Two stand in front of one value and work with that
value alone: `tile:tile.op->not` and `tile:tile.op->neg`.

Each operator has its own page with its full details. This page covers what operators have in
common: the groups they belong to, the order in which they are applied when several stand in one
rule, parentheses, how a value of another type is converted for an operator, and what operators
do with **nothing**, which means there is no value at all.

## The Operators

| Group      | Tiles                                                                                                                                                                       | Returns                                                         | Where                    |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------ |
| Arithmetic | `tile:tile.op->add`, `tile:tile.op->sub`, `tile:tile.op->mul`, `tile:tile.op->div`, `tile:tile.op->mod`, `tile:tile.op->neg`                                                | A number. `tile:tile.op->add` also joins two text values into one. | Either side of a rule.   |
| Comparison | `tile:tile.op->eq`, `tile:tile.op->ne`, `tile:tile.op->lt`, `tile:tile.op->le`, `tile:tile.op->gt`, `tile:tile.op->ge`                                                      | A true/false value.                                             | The **WHEN** side only.  |
| Logic      | `tile:tile.op->and`, `tile:tile.op->or`, `tile:tile.op->not`                                                                                                                | A true/false value, or nothing.                                 | Either side of a rule.   |
| Assignment | `tile:tile.op->assign`                                                                                                                                                      | Sets a variable to a value.                                     | The **DO** side only.    |

A comparison placed on the DO side, or `tile:tile.op->assign` placed on the WHEN side, is reported
by the editor as a problem. To keep a comparison's result in a true/false variable, use the
comparison as a rule's WHEN side and set the variable on the DO side; `tile:tile.op->lt` shows
how.

## The Order in Which Operators Are Applied

When several operators stand in one rule, they are not simply applied from left to right. Each
operator belongs to a level, and the operators of a higher level are applied first. The table
lists the levels from the one applied first to the one applied last. The example in each row
shows an operator of that row applied before an operator of a later row; the last example shows
`tile:tile.op->assign` applied after `tile:tile.op->add`.

| Applied | Operators                                                                                                    | Example                              | Read as                                | Returns                    |
| ------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------ | -------------------------------------- | -------------------------- |
| 1st     | `tile:tile.op->not`, `tile:tile.op->neg`                                                                     | negative 2 plus 3                    | (negative 2) plus 3                    | `1`                        |
| 2nd     | `tile:tile.op->mul`, `tile:tile.op->div`, `tile:tile.op->mod`                                                | 2 plus 3 multiplied by 4             | 2 plus (3 multiplied by 4)             | `14`                       |
| 3rd     | `tile:tile.op->add`, `tile:tile.op->sub`                                                                     | 2 plus 2 less than 3                 | (2 plus 2) less than 3                 | `false`                    |
| 4th     | `tile:tile.op->lt`, `tile:tile.op->le`, `tile:tile.op->gt`, `tile:tile.op->ge`                               | 1 less than 2 equal to true          | (1 less than 2) equal to true          | `true`                     |
| 5th     | `tile:tile.op->eq`, `tile:tile.op->ne`                                                                       | false equal to false AND false       | (false equal to false) AND false       | `false`                    |
| 6th     | `tile:tile.op->and`                                                                                          | true OR false AND false              | true OR (false AND false)              | `true`                     |
| 7th     | `tile:tile.op->or`                                                                                           | `ready` gets false OR true           | `ready` gets (false OR true)           | `ready` is set to `true`   |
| 8th     | `tile:tile.op->assign`                                                                                       | `total` gets 2 plus 3                | `total` gets (2 plus 3)                | `total` is set to `5`      |

Operators of the same level are applied from left to right:

- 10 minus 4 minus 3 is read as (10 minus 4) minus 3, and returns `3`.
- 8 divided by 2 multiplied by 2 is read as (8 divided by 2) multiplied by 2, and returns `8`.
- `"Level "` plus 1 plus 2 is read as (`"Level "` plus 1) plus 2, and returns `"Level 12"`.

`tile:tile.op->assign` is the one exception: it is applied from right to left. `score` gets
`bonus` gets 0 is read as `score` gets (`bonus` gets 0): it sets `bonus` to 0, then sets `score`
to the value it stored, 0.

### Operators in Front of a Value

`tile:tile.op->not` and `tile:tile.op->neg` apply to the one value directly after them, before
any other operator. This matters when `tile:tile.op->not` is placed in front of a comparison:
NOT `score` less than 3 is read as (NOT `score`) less than 3, not as NOT (`score` less than 3).
When `score` is 5, NOT `score` returns false, false counts as 0 for the comparison, and 0 is less
than 3, so the whole condition is true. To reverse a comparison, put it in parentheses after
`tile:tile.op->not`, as in NOT ( `score` less than 3 ), or use the opposite comparison, `score`
greater than or equal to 3.

In the same way, negative 2 plus 3 returns 1. Negative ( 2 plus 3 ) returns -5.

### Fields and Shapers Come First

A field read from a value, and a shaper placed directly after a value, apply to that one value
before any operator does. In `speed` greater than `limit` `tile:tile.shaper->smoothed`, the
shaper applies to `limit` alone. `concept:shapers` has the details.

## Parentheses

`tile:tile.cf->open-paren` and `tile:tile.cf->close-paren` group the tiles between them into one
value, which is evaluated before the operators outside the parentheses are applied. Inside the
parentheses, the order above applies again.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->xTotal0000000001",
        "tile.op->assign",
        "tile.cf->open-paren",
        "tile.var->xPrice0000000001",
        "tile.op->add",
        "tile.var->xTax000000000001",
        "tile.cf->close-paren",
        "tile.op->mul",
        "tile.var->xCount0000000001"
      ],
      "children": [],
      "comment": "When the page is entered, sets total to price plus tax, multiplied by count."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xTotal0000000001",
      "varName": "total",
      "varType": "number:<number>",
      "uniqueId": "xTotal0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xPrice0000000001",
      "varName": "price",
      "varType": "number:<number>",
      "uniqueId": "xPrice0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xTax000000000001",
      "varName": "tax",
      "varType": "number:<number>",
      "uniqueId": "xTax000000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCount0000000001",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "xCount0000000001"
    }
  ]
}
```

Without the parentheses, `count` would multiply `tax` alone, and `price` would be added to the
result. `tile:tile.cf->open-paren` has the details.

## Values of Another Type

Each operator works with values of certain data types: `tile:tile.op->sub` with two numbers,
for example, and `tile:tile.op->add` with two numbers or two text values. Each operator's page
lists them. When the two values are of types the operator does not work with as they are, a
value is converted, in this order:

1. The value on the right is converted to the type of the value on the left, if that conversion
   exists and the operator works with two values of that type.
2. Otherwise, the value on the left is converted to the type of the value on the right, under the
   same condition.
3. Otherwise, the editor reports a problem.

So the order of the two values can change the result:

- `"Score: "` plus 7 returns `"Score: 7"`: 7 is converted to text.
- 7 plus `"Score: "` returns 7: `"Score: "` is converted to a number, and text that does not
  start with a number becomes 0.
- `"07"` equal to 7 returns false: 7 is converted to `"7"`, which is not the same text as `"07"`.
- 7 equal to `"07"` returns true: `"07"` is converted to the number 7.

`tile:tile.op->and` and `tile:tile.op->or` convert each value that is not a true/false value
to true or false on its own. `tile:tile.op->not` and `tile:tile.op->neg` convert the one value
after them to the type they work with.

The conversions are the ones `concept:data-types` lists: for example, true becomes 1 and false
becomes 0 as a number, and the number 0 becomes false as a true/false value. A conversion that
happens shows no problem in the editor. Where no conversion makes the values fit, the editor
reports a problem, for example for true plus true, or for two text values with
`tile:tile.op->lt`.

## Numbers With a Fractional Part

A number with a fractional part, such as 0.1, is held to a limited precision, so arithmetic on
such numbers can return a number a tiny amount away from the exact result. 0.1 plus 0.2 can
return a number just above 0.3, and then 0.1 plus 0.2 equal to 0.3 returns false. To compare
such results, use `tile:tile.op->lt`, `tile:tile.op->le`, `tile:tile.op->gt` or
`tile:tile.op->ge` rather than `tile:tile.op->eq`.

## Operators and Nothing

A value can be **nothing**: a variable assigned nothing, for example, or the result of dividing by
zero. `concept:nothing` has the details. Each group of operators handles it this way:

- **Arithmetic** returns nothing when either value is nothing. `tile:tile.op->div` and
  `tile:tile.op->mod` also return nothing when the number on the right is 0. Any arithmetic whose
  result is not a number also returns nothing, which can happen only with numbers so large that
  they count as infinite: such a number multiplied by 0, for example.
- **Comparisons** return false when either value is nothing, `tile:tile.op->ne` included, and even
  when both values are nothing. To test whether a number, a true/false value or text is nothing,
  compare it with the `tile:tile.literal->nil:<nil>->nil` tile: `ratio` equal to nil is true
  exactly when `ratio` is nothing.
- **`tile:tile.op->and` and `tile:tile.op->or`** count a value that is nothing as false. When
  that value decides the result, they return nothing, which a WHEN side counts as false.
- **`tile:tile.op->not`** returns true for a value that is nothing.
- **`tile:tile.op->assign`** with a value that is nothing sets the variable to nothing: it does not
  keep its earlier value, and holds nothing from then on, until it is assigned a value.

A value that is nothing is not converted: it stays nothing. Placing the
`tile:tile.literal->nil:<nil>->nil` tile itself next to an arithmetic operator, as in 1 plus nil,
or next to `tile:tile.op->and` or `tile:tile.op->or`, is reported by the editor as a problem.

## See Also

`tile:tile.cf->open-paren`
`concept:data-types`
`concept:nothing`
`concept:rule-evaluation`
`concept:shapers`

```assistant
- Operators are applied in this order, first to last: NOT and negative; multiplied by, divided by, modulo; plus, minus; less than, less than or equal to, greater than, greater than or equal to; equal to, not equal to; AND; OR; gets. Operators of one level apply left to right, except gets, which applies right to left: score gets bonus gets 0 sets bonus to 0, then score to 0. Parentheses group the tiles between them into one value, evaluated first.
- NOT and negative apply to the one value directly after them: NOT score less than 3 is ( NOT score ) less than 3, which is true for every score. Write NOT ( score less than 3 ), or score greater than or equal to 3.
- A field read from a value, and a shaper placed directly after a value, apply to that value before any operator.
- A comparison goes on a WHEN side only, and gets on a DO side only. To keep a comparison's result in a Boolean variable, a rule with the comparison as its WHEN side sets the variable true, and an otherwise rule below it sets it false.
- With two values of types the operator does not take as they are, the value on the right is converted to the type of the value on the left; failing that, the left to the type of the right; failing that, it is a problem. So the order changes the result: "Score: " plus 7 is "Score: 7"; 7 plus "Score: " is 7, since a string that does not start with a number becomes 0; "07" equal to 7 is false; 7 equal to "07" is true.
- Arithmetic takes numbers, and plus also joins two strings. true plus true is a problem, and so are two strings with less than.
- Nothing: arithmetic returns nothing when either value is nothing, and divided by and modulo return nothing when the number on the right is 0. Every comparison with nothing is false, not equal to included, even when both are nothing; to test for nothing, compare with the nil tile: ratio equal to nil. AND and OR count nothing as false and return nothing when it decides the result. NOT of nothing is true. The nil tile itself beside arithmetic, AND or OR is a problem.
```
