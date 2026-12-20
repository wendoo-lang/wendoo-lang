```brain noframe
{ "tile": "${tileId}" }
```

# Create a Boolean Variable

Opens a dialog for naming a new true/false variable, then creates the variable and places its tile where you were adding a tile.

---

## Steps

1. In the tile picker, choose `tile:tile.var.factory->boolean`.
2. In the dialog that opens, type the variable's name in the **Name** box. A name is required, and spaces at the start and end of it are removed.
3. Choose **Create**. The variable's tile is placed where you were adding a tile. **Cancel** closes the dialog without creating a variable.

From then on, the tile picker offers the new variable by its name, wherever a true/false value can go. If the brain already has a true/false variable with the same name, that variable is placed instead of a new one. If the brain already has a variable of another type with that name, the name is not accepted: the dialog says so, and **Create** cannot be chosen until you type another name.

## What the Variable Holds

A true/false variable holds `true` or `false`; the editor calls this type **boolean**. When the brain starts, it holds `false`, until a rule assigns it another value with `tile:tile.op->assign`. It keeps its value from one frame to the next, and when the brain goes to another page or restarts a page.

A true/false variable can be the whole **WHEN** side of a rule: the rule fires on the frames where it holds true.

`concept:variables` has the details on reading, assigning and renaming variables.

## See Also

`tile:tile.op->assign`
`concept:variables`
`concept:data-types`
