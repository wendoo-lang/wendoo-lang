```brain noframe
{ "tile": "${tileId}" }
```

# Create a Text Tile

Opens a dialog for a text value, then creates a text tile holding that text and places it where you were adding a tile.

---

## Steps

1. In the tile picker, choose `tile:tile.lit.factory->string`.
2. In the dialog that opens, type the text in the **Value** box. Leaving it empty creates a tile holding empty text, `""`.
3. Choose **Create**. The tile is placed where you were adding a tile. **Cancel** closes the dialog without creating a tile.

## What the Tile Holds

The tile holds the text you typed, and its value never changes while the brain runs. Its value cannot be changed after it is created: to use other text, select the tile in the rule and create a new text tile, which takes its place.

`concept:literals` has the details.

## See Also

`concept:literals`
`concept:data-types`
