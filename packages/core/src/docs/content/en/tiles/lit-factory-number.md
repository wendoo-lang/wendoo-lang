```brain noframe
{ "tile": "${tileId}" }
```

# Create a Number Tile

Opens a dialog for a number, then creates a number tile holding that number and places it where you were adding a tile.

---

## Steps

1. In the tile picker, choose `tile:tile.lit.factory->number`.
2. In the dialog that opens, type the number in the **Value** box. It can be a whole number, a decimal such as `0.5`, or a negative number such as `-1`. **Create** cannot be chosen until the box holds a number.
3. To show the number in a different way, choose **+ Display format** and pick a format from the **Format** list. Without it, the format is **Default**, which shows the number as it is.
4. Choose **Create**. The tile is placed where you were adding a tile. **Cancel** closes the dialog without creating a tile.

## What the Tile Holds

The tile holds the number you typed, and its value never changes while the brain runs. Its value cannot be changed after it is created: to use another number, select the tile in the rule and create a new number tile, which takes its place.

A display format changes how the tile shows its number, not the number the rule uses: with the **Percent** format, a tile holding `0.5` shows `50%`. `concept:literals` lists every format and how to change the format of a tile already in a rule.

## See Also

`concept:literals`
`concept:data-types`
