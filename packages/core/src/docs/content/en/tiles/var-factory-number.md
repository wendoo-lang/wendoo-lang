```brain noframe
{ "tile": "${tileId}" }
```

# Create a Number Variable

Opens a dialog for naming a new number variable, then creates the variable and places its tile where you were adding a tile.

---

## Steps

1. In the tile picker, choose `tile:tile.var.factory->number`.
2. In the dialog that opens, type the variable's name in the **Name** box. A name is required, and spaces at the start and end of it are removed.
3. Choose **Create**. The variable's tile is placed where you were adding a tile. **Cancel** closes the dialog without creating a variable.

From then on, the tile picker offers the new variable by its name, wherever a number can go. If the brain already has a number variable with the same name, that variable is placed instead of a new one. If the brain already has a variable of another type with that name, the name is not accepted: the dialog says so, and **Create** cannot be chosen until you type another name.

## What the Variable Holds

A number variable holds a number, such as `3`, `0.5` or `-2`. When the brain starts, it holds `0`, until a rule assigns it another value with `tile:tile.op->assign`. It keeps its value from one frame to the next, and when the brain goes to another page or restarts a page.

`concept:variables` has the details on reading, assigning and renaming variables.

## See Also

`tile:tile.op->assign`
`concept:variables`
`concept:data-types`
