# Data Types

Every value in a brain has a data type: the kind of value it is. Every variable has
a data type, chosen when the variable is created. Each parameter of a tile takes values of
certain types, and each tile that returns a value returns a value of a certain type.

Three data types are part of every app. An app can add more.

## Number

A number, such as `3`, `0.5` or `-2`. The editor calls this type **number**. A number variable
starts at `0`.

Arithmetic, such as `tile:tile.op->add`, works on numbers, and so do comparisons such as
`tile:tile.op->gt`.

## True/False

A true/false value is either `true` or `false`. The editor calls this type **boolean**. A
true/false variable starts at `false`.

Comparisons return a true/false value, and so do many sensors. `tile:tile.op->and`,
`tile:tile.op->or` and `tile:tile.op->not` combine and reverse true/false values.

## Text

Text is any sequence of letters, digits, spaces and other characters, such as `"hello"`. Text
with no characters in it is called empty text, written `""`. The editor calls this type
**text**. A text variable starts as empty text.

## Types an App Adds

An app can add data types for what is in its world, each with its own tiles. A variable of such
a type starts with the type's starting value, or, when the type has none, holds **nothing** until a rule assigns it a value. **Nothing** means there is no value at
all.

## Nothing

A value of any type can be nothing instead: for example, the result of dividing by zero, or a
variable of a type with no starting value that has not been assigned yet. `concept:nothing` has
the details.

## Converting Between Types

When a tile, an operator or a variable takes a value of one type and receives a value of another,
the value is converted to the type it needs, where a conversion exists:

| From       | To         | Result                                                                                     |
| ---------- | ---------- | ------------------------------------------------------------------------------------------ |
| Number     | True/false | `false` for 0, `true` for any other number.                                                |
| Number     | Text       | The number written out: `7` becomes `"7"`, and `0.5` becomes `"0.5"`.                       |
| True/false | Number     | `1` for true, `0` for false.                                                               |
| True/false | Text       | `"true"` or `"false"`.                                                                     |
| Text       | Number     | The number the text starts with: `"42"` becomes `42`. Text that does not start with a number becomes `0`. |
| Text       | True/false | `false` for empty text, `true` for any other text, including text made only of spaces.     |

An app can add conversions for the types it adds. An enum value (one of a fixed set of options) of a
type an app adds converts to text, and to a number when its options stand for numbers.

Conversions happen in these places:

- a value placed as a parameter of a tile, such as text placed after a tile that takes a number;
- a value assigned to a variable of another type: assigning `"7"` to a number variable stores
  `7`;
- a value in an operator: `"score "` `tile:tile.op->add` `7` joins the two into `"score 7"`,
  because the number is converted to text.

A value is converted only directly from its own type to the type that is needed, never through a
third type. A value that is **nothing** is not converted: it stays nothing.

Where no conversion exists, the editor reports a problem on the tile.

## See Also

`concept:operators`
